import { join } from 'node:path';
import { parse } from 'yaml';
import { observedReadTextAsync } from '../utils/dependency-inputs';
import { fileExists, iterateParentDirs } from '../utils/fs';
import { getInstalledYarnMajor, getPinnedYarnMajor } from './package-manager-adapter';

const DEFAULT_YARN_REGISTRY = 'https://registry.yarnpkg.com';

interface Credential {
  value: string;
  registry: string;
}

interface RegistrySettings {
  registry?: string;
  token?: Credential;
  ident?: Credential;
  alwaysAuth?: boolean;
}

function settingsMap(value: unknown, setting: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || Object.hasOwn(value, 'onConflict')) {
    throw new Error('Unsupported Yarn registry configuration in ' + setting);
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, setting: string): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string') throw new Error('Invalid Yarn setting ' + setting);
  return value;
}

function expandEnvironment(value: string, setting: string): string {
  const stack: Array<{ prefix: string; replacement?: string; active: boolean }> = [];
  const markers = /\\([\\$}])|\$\{([a-zA-Z_]\w*)(:-|-|(?=\}))|\$\{|\}/g;
  const invalid = 'Invalid environment variable expansion in Yarn setting ' + setting;
  let output = '';
  let cursor = 0;
  let active = true;
  for (const match of value.matchAll(markers)) {
    const [marker, escaped, name, operator] = match;
    output += value.slice(cursor, match.index);
    cursor = match.index + marker.length;
    if (escaped) {
      output += escaped;
    } else if (name) {
      const env: string | undefined = active ? process.env[name] : undefined;
      const replacement: string | undefined = operator === ':-' && env === '' ? undefined : env;
      if (active && replacement === undefined && !operator) {
        throw new Error('Missing environment variable ' + name + ' in Yarn setting ' + setting);
      }
      stack.push({ prefix: output, replacement, active });
      output = '';
      active = active && replacement === undefined;
    } else if (marker === '${') {
      throw new Error(invalid);
    } else {
      const frame = stack.pop();
      if (frame) {
        output = frame.prefix + (frame.replacement ?? output);
        active = frame.active;
      } else {
        output += marker;
      }
    }
  }
  if (stack.length > 0) throw new Error(invalid);
  return output + value.slice(cursor);
}

function registryAddress(value: string): string {
  try {
    const url = new URL(value);
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url.href.replace(/\/+$/, '');
    }
  } catch {
    // The invalid setting may contain credentials.
  }
  throw new Error('Invalid Yarn npmRegistryServer or npmRegistries address');
}

function mergeSettings(
  previous: RegistrySettings,
  fields: Record<string, unknown>,
  fallbackRegistry: string,
): RegistrySettings {
  const server = stringValue(fields.npmRegistryServer, 'npmRegistryServer');
  const registry =
    server === undefined
      ? previous.registry
      : server === null
        ? undefined
        : registryAddress(expandEnvironment(server, 'npmRegistryServer'));
  const bindTo = registry ?? fallbackRegistry;
  const credential = (value: unknown, inherited: Credential | undefined, setting: string) => {
    const parsed = stringValue(value, setting);
    // A registry override can change routing without changing credential ownership.
    if (parsed === undefined) return inherited;
    return parsed ? { value: parsed, registry: bindTo } : undefined;
  };
  const alwaysAuth = fields.npmAlwaysAuth;
  if (alwaysAuth !== undefined && typeof alwaysAuth !== 'boolean') {
    throw new Error('Invalid Yarn setting npmAlwaysAuth');
  }
  return {
    registry,
    token: credential(fields.npmAuthToken, previous.token, 'npmAuthToken'),
    ident: credential(fields.npmAuthIdent, previous.ident, 'npmAuthIdent'),
    alwaysAuth: alwaysAuth ?? previous.alwaysAuth,
  };
}

function credentialValue(credential: Credential | undefined, registry: string, setting: string) {
  if (credential?.registry === registry) {
    return expandEnvironment(credential.value, setting);
  }
  return undefined;
}

function authorizationFor(settings: RegistrySettings | undefined, registry: string) {
  const token = credentialValue(settings?.token, registry, 'npmAuthToken');
  if (token) {
    if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('Invalid Yarn npmAuthToken');
    return 'Bearer ' + token;
  }
  const ident = credentialValue(settings?.ident, registry, 'npmAuthIdent');
  if (ident) {
    const encoded = ident.includes(':') ? Buffer.from(ident).toString('base64') : ident;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('Invalid Yarn npmAuthIdent');
    return 'Basic ' + encoded;
  }
  return undefined;
}

function readHttpWhitelist(value: unknown): string[] {
  if (value === undefined) return [];
  const entries: unknown = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(entries)) throw new Error('Invalid Yarn setting unsafeHttpWhitelist');
  return entries
    .map((entry) => {
      if (typeof entry !== 'string') throw new Error('Invalid Yarn setting unsafeHttpWhitelist');
      return expandEnvironment(entry, 'unsafeHttpWhitelist').trim();
    })
    .filter(Boolean);
}

function assertHttpAllowed(hostname: string, whitelist: string[]): void {
  // Interpret only the supported hostname patterns before granting HTTP access.
  if (whitelist.some((host) => !/^(?:\*|(?:\*\.)?[-\w.]+|\[[\da-f:.]+\])$/i.test(host))) {
    throw new Error('Unsupported hostname pattern in Yarn unsafeHttpWhitelist');
  }
  const allowed = whitelist.some(
    (host) =>
      host === hostname ||
      host === '*' ||
      (host.startsWith('*.') && hostname.length >= host.length && hostname.endsWith(host.slice(1))),
  );
  if (!allowed) {
    throw new Error('Yarn registry uses HTTP without matching unsafeHttpWhitelist: ' + hostname);
  }
}

export async function loadYarnRegistrySettings(projectRoot: string, offline: boolean) {
  const directories = [...iterateParentDirs(projectRoot)];
  const pinned = getPinnedYarnMajor(projectRoot);
  if (pinned === 1) return undefined;

  const configuredFilename = process.env.YARN_RC_FILENAME;
  const filename = configuredFilename?.length ? configuredFilename : '.yarnrc.yml';
  const files = directories.map((dir) => join(dir, filename)).filter(fileExists);
  const hasProjectSettings = files.length > 0;
  const home = process.env.HOME ?? process.env.USERPROFILE;
  if (home) {
    const file = join(home, filename);
    if (!files.includes(file) && fileExists(file)) files.push(file);
  }
  if (pinned === undefined) {
    const lockfile = directories.map((dir) => join(dir, 'yarn.lock')).find(fileExists);
    if (!lockfile && !hasProjectSettings) return undefined;
    if (lockfile && !/^__metadata:[ \t]*\r?$/m.test(await observedReadTextAsync(lockfile))) {
      // Berry can migrate a Classic lockfile. When both formats are present,
      // use the locally installed Yarn as the installation adapter would.
      const major =
        !offline && files.length > 0 ? await getInstalledYarnMajor(projectRoot) : undefined;
      if ((major ?? 1) < 2) return undefined;
    }
  }

  let global: RegistrySettings = {};
  const scopes = new Map<string, RegistrySettings>();
  const registries = new Map<string, RegistrySettings>();
  let allowedHttpHosts: string[] = [];
  // Apply home and ancestor settings before the project's nearest settings.
  for (let index = files.length - 1; index >= 0; index--) {
    const file = files[index]!;
    let contents: unknown;
    try {
      contents = parse(await observedReadTextAsync(file));
    } catch {
      throw new Error('Unable to read Yarn registry settings from ' + file);
    }
    const fields = settingsMap(contents, filename);
    global = mergeSettings(global, fields, DEFAULT_YARN_REGISTRY);
    allowedHttpHosts.push(...readHttpWhitelist(fields.unsafeHttpWhitelist));
    if (fields.npmScopes === null) scopes.clear();
    if (fields.npmRegistries === null) registries.clear();
    for (const [name, scope] of Object.entries(settingsMap(fields.npmScopes, 'npmScopes'))) {
      if (scope === null) scopes.delete(name);
      else {
        scopes.set(
          name,
          mergeSettings(
            scopes.get(name) ?? {},
            settingsMap(scope, 'npmScopes'),
            global.registry ?? DEFAULT_YARN_REGISTRY,
          ),
        );
      }
    }
    for (const [address, config] of Object.entries(
      settingsMap(fields.npmRegistries, 'npmRegistries'),
    )) {
      const key = address.startsWith('//') ? address.replace(/\/+$/, '') : registryAddress(address);
      if (config === null) registries.delete(key);
      else {
        registries.set(
          key,
          mergeSettings(registries.get(key) ?? {}, settingsMap(config, 'npmRegistries'), key),
        );
      }
    }
  }

  const {
    YARN_NPM_REGISTRY_SERVER,
    YARN_NPM_AUTH_TOKEN,
    YARN_NPM_AUTH_IDENT,
    YARN_NPM_ALWAYS_AUTH,
    YARN_UNSAFE_HTTP_WHITELIST,
  } = process.env;
  global = mergeSettings(
    global,
    {
      npmRegistryServer: YARN_NPM_REGISTRY_SERVER,
      npmAuthToken: YARN_NPM_AUTH_TOKEN,
      npmAuthIdent: YARN_NPM_AUTH_IDENT,
      npmAlwaysAuth:
        YARN_NPM_ALWAYS_AUTH === undefined ? undefined : /^(true|1)$/i.test(YARN_NPM_ALWAYS_AUTH),
    },
    DEFAULT_YARN_REGISTRY,
  );
  if (YARN_UNSAFE_HTTP_WHITELIST !== undefined) {
    allowedHttpHosts = readHttpWhitelist(YARN_UNSAFE_HTTP_WHITELIST);
  }
  const defaultRegistry = global.registry ?? DEFAULT_YARN_REGISTRY;
  return {
    defaultRegistry,
    endpoint(scope: string | undefined, override?: string) {
      const scoped = scope ? scopes.get(scope) : undefined;
      const scopeRegistry = scoped?.registry ?? defaultRegistry;
      const registry = override === undefined ? scopeRegistry : registryAddress(override);
      const { protocol, hostname } = new URL(registry);
      if (protocol === 'http:') assertHttpAllowed(hostname, allowedHttpHosts);
      const withoutProtocol = registry.replace(/^https?:/, '');
      const authRegistry = registries.has(registry) ? registry : withoutProtocol;
      const matchingRegistry = registries.get(authRegistry);
      const settings = matchingRegistry ?? (registry === defaultRegistry ? global : undefined);
      const scopedAuthorization =
        registry === scopeRegistry ? authorizationFor(scoped, registry) : undefined;
      const authorization =
        scopedAuthorization ??
        (scope || settings?.alwaysAuth
          ? authorizationFor(settings, matchingRegistry ? authRegistry : registry)
          : undefined);
      return { registry, authorization };
    },
  };
}
