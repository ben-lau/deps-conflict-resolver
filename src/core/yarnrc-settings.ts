import { join } from 'node:path';
import { parse } from 'yaml';
import { observedReadTextAsync } from '../utils/dependency-inputs';
import { fileExists, iterateParentDirs, readPackageJsonCached } from '../utils/fs';

const DEFAULT_YARN_REGISTRY = 'https://registry.yarnpkg.com';

interface Credential {
  value: string;
  registry?: string;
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
  return value.replace(
    /\\(\$|\\)|\$\{([^}:-]+)(?:(:-|-)([^}]*))?\}/g,
    (
      _match,
      escaped: string | undefined,
      name: string | undefined,
      operator: string | undefined,
      fallback: string | undefined,
    ) => {
      if (escaped !== undefined) return escaped;
      const environment = process.env[name!];
      if (environment !== undefined && (environment !== '' || operator !== ':-')) {
        return environment;
      }
      if (fallback !== undefined) return fallback;
      throw new Error('Missing environment variable ' + name + ' in Yarn setting ' + setting);
    },
  );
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
  fallbackRegistry?: string,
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
    if (parsed === undefined) {
      // Once a credential has an endpoint, a nearer config can replace it
      // but changing the registry alone cannot send it to a different path.
      return inherited && { value: inherited.value, registry: inherited.registry ?? bindTo };
    }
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
  if (credential && (credential.registry === undefined || credential.registry === registry)) {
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

export async function loadYarnRegistrySettings(projectRoot: string) {
  const directories = [...iterateParentDirs(projectRoot)];
  let manager: string | undefined;
  for (const dir of directories) {
    manager = readPackageJsonCached(dir)?.packageManager;
    if (manager) break;
  }
  const major = /^yarn@(\d+)(?:\.|$)/.exec(manager ?? '')?.[1];
  if (major === '1') return undefined;

  const configuredFilename = process.env.YARN_RC_FILENAME;
  const filename = configuredFilename?.length ? configuredFilename : '.yarnrc.yml';
  const files = directories.map((dir) => join(dir, filename)).filter(fileExists);
  if (!major && files.length === 0) return undefined;
  const home = process.env.HOME ?? process.env.USERPROFILE;
  if (home) {
    const file = join(home, filename);
    if (!files.includes(file) && fileExists(file)) files.push(file);
  }

  let global: RegistrySettings = {};
  const scopes = new Map<string, RegistrySettings>();
  const registries = new Map<string, RegistrySettings>();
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
    global = mergeSettings(global, fields);
    if (fields.npmScopes === null) scopes.clear();
    if (fields.npmRegistries === null) registries.clear();
    for (const [name, scope] of Object.entries(settingsMap(fields.npmScopes, 'npmScopes'))) {
      if (scope === null) scopes.delete(name);
      else {
        scopes.set(
          name,
          mergeSettings(scopes.get(name) ?? {}, settingsMap(scope, 'npmScopes'), global.registry),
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
          mergeSettings(registries.get(key) ?? {}, settingsMap(config, 'npmRegistries')),
        );
      }
    }
  }

  const {
    YARN_NPM_REGISTRY_SERVER,
    YARN_NPM_AUTH_TOKEN,
    YARN_NPM_AUTH_IDENT,
    YARN_NPM_ALWAYS_AUTH,
  } = process.env;
  global = mergeSettings(global, {
    npmRegistryServer: YARN_NPM_REGISTRY_SERVER,
    npmAuthToken: YARN_NPM_AUTH_TOKEN,
    npmAuthIdent: YARN_NPM_AUTH_IDENT,
    npmAlwaysAuth:
      YARN_NPM_ALWAYS_AUTH === undefined ? undefined : /^(true|1)$/i.test(YARN_NPM_ALWAYS_AUTH),
  });
  const defaultRegistry = global.registry ?? DEFAULT_YARN_REGISTRY;
  return {
    defaultRegistry,
    endpoint(scope: string | undefined, override?: string) {
      const scoped = scope ? scopes.get(scope) : undefined;
      const scopeRegistry = scoped?.registry ?? defaultRegistry;
      const registry = override === undefined ? scopeRegistry : registryAddress(override);
      const matchingRegistry =
        registries.get(registry) ?? registries.get(registry.replace(/^https?:/, ''));
      const settings = matchingRegistry ?? (registry === defaultRegistry ? global : undefined);
      const scopedAuthorization =
        registry === scopeRegistry ? authorizationFor(scoped, registry) : undefined;
      const authorization =
        scopedAuthorization ??
        (scope || settings?.alwaysAuth ? authorizationFor(settings, registry) : undefined);
      return { registry, authorization };
    },
  };
}
