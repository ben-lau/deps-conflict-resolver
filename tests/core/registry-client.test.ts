import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NpmRegistryClient } from '../../src/core/registry-client';
import * as packageManager from '../../src/core/package-manager-adapter';
import { DEFAULT_NPM_REGISTRY, DEFAULT_NPM_REGISTRY_TIMEOUT_MS } from '../../src/constants';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('NpmRegistryClient', () => {
  let client: NpmRegistryClient;
  function fetchAllVersions(name: string, registry = DEFAULT_NPM_REGISTRY) {
    return client.fetchAllVersions(name, registry);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    for (const name of [
      'YARN_RC_FILENAME',
      'YARN_NPM_REGISTRY_SERVER',
      'YARN_NPM_AUTH_TOKEN',
      'YARN_NPM_AUTH_IDENT',
      'YARN_NPM_ALWAYS_AUTH',
      'YARN_UNSAFE_HTTP_WHITELIST',
    ]) {
      vi.stubEnv(name, undefined);
    }
    client = new NpmRegistryClient();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('routes scoped metadata and sends tokens only to the configured host and path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-scoped-registry-'));
    try {
      for (const setting of [
        'npm_config_userconfig',
        'NPM_CONFIG_USERCONFIG',
        'npm_config_globalconfig',
        'NPM_CONFIG_GLOBALCONFIG',
      ]) {
        vi.stubEnv(setting, join(root, 'isolated.npmrc'));
      }
      vi.stubEnv('DCR_TEST_REGISTRY_TOKEN', 'fixture-token');
      writeFileSync(
        join(root, '.npmrc'),
        [
          '@private:REGISTRY="https://registry.test/Team/" ; scoped mirror',
          '@sibling:registry=https://registry.test/teams/',
          '//REGISTRY.TEST/Team/:_authToken=${DCR_TEST_REGISTRY_TOKEN} # credential',
          '_authToken=unscoped-token',
        ].join('\n'),
      );
      mockFetch.mockImplementation(async (url: string) => {
        const version = url.endsWith('/1.0.0') ? '1.0.0' : undefined;
        return new Response(
          JSON.stringify({ name: '@private/runtime', versions: { '1.0.0': {} }, version }),
        );
      });
      const project = new NpmRegistryClient(undefined, {
        projectRoot: root,
        packageManager: 'npm',
      });
      await project.fetchAllVersions('@private/runtime', DEFAULT_NPM_REGISTRY);
      await project.fetchPackageManifest('@private/runtime', '1.0.0', DEFAULT_NPM_REGISTRY);
      await project.fetchAllVersions('@sibling/runtime', DEFAULT_NPM_REGISTRY);
      await project.fetchAllVersions('runtime', DEFAULT_NPM_REGISTRY);
      const override = new NpmRegistryClient(undefined, {
        projectRoot: root,
        packageManager: 'npm',
        registryOverride: 'https://override.test/npm/',
      });
      await override.fetchAllVersions('@private/runtime', 'https://override.test/npm/');
      const requests = mockFetch.mock.calls;
      expect(requests.map(([url]) => url)).toEqual([
        'https://registry.test/Team/@private%2Fruntime',
        'https://registry.test/Team/@private%2Fruntime/1.0.0',
        'https://registry.test/teams/@sibling%2Fruntime',
        'https://registry.npmjs.org/runtime',
        'https://override.test/npm/@private%2Fruntime',
      ]);
      const headers = requests.map(([, options]) => new Headers(options.headers));
      expect(
        headers
          .slice(0, 2)
          .every((header) => header.get('Authorization') === 'Bearer fixture-token'),
      ).toBe(true);
      expect(requests.slice(0, 2).every(([, options]) => options.redirect === 'error')).toBe(true);
      expect(headers.slice(2).some((header) => header.has('Authorization'))).toBe(false);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('uses modern Yarn scope registries and authenticates only the selected endpoint', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-yarn-scoped-registry-'));
    try {
      vi.stubEnv('HOME', root);
      vi.stubEnv('DCR_YARN_REGISTRY_TOKEN', 'scope-token');
      writeFileSync(join(root, 'package.json'), '{"packageManager":"yarn@4.5.1"}');
      writeFileSync(join(root, '.npmrc'), '@team:registry=https://ignored.test\n');
      writeFileSync(
        join(root, '.yarnrc.yml'),
        [
          'npmRegistryServer: https://registry.test/global/',
          'npmAuthToken: global-token',
          'npmAlwaysAuth: true',
          'npmScopes:',
          '  team:',
          '    npmRegistryServer: https://registry.test/team/',
          '    npmAuthToken: ${DCR_YARN_REGISTRY_TOKEN:-fallback}',
          '  private:',
          '    npmRegistryServer: https://registry.test/private/',
          '  sibling:',
          '    npmRegistryServer: https://registry.test/team-sibling/',
          'npmRegistries:',
          '  "https://registry.test/private/":',
          '    npmAuthIdent: "user:fixture"',
          '  "//registry.test/private":',
          '    npmAuthToken: lower-priority-token',
        ].join('\n'),
      );
      mockFetch.mockImplementation(async (url: string) =>
        Response.json(
          url.endsWith('/1.0.0')
            ? { name: '@team/runtime', version: '1.0.0' }
            : { versions: { '1.0.0': {} } },
        ),
      );
      const options = { projectRoot: root, packageManager: 'yarn' as const };
      const yarn = new NpmRegistryClient(undefined, options);
      await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      await yarn.fetchPackageManifest('@team/runtime', '1.0.0', DEFAULT_NPM_REGISTRY);
      await yarn.fetchAllVersions('@private/runtime', DEFAULT_NPM_REGISTRY);
      await yarn.fetchAllVersions('@sibling/runtime', DEFAULT_NPM_REGISTRY);
      await yarn.fetchAllVersions('runtime', DEFAULT_NPM_REGISTRY);
      const matches = new NpmRegistryClient(undefined, {
        ...options,
        registryOverride: 'https://registry.test/team',
      });
      await matches.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      const differs = new NpmRegistryClient(undefined, {
        ...options,
        registryOverride: 'https://registry.test/team-sibling/',
      });
      await differs.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);

      expect(
        mockFetch.mock.calls.map(([url, request]) => [
          url,
          new Headers(request.headers).get('Authorization'),
          request.redirect,
        ]),
      ).toEqual([
        ['https://registry.test/team/@team%2Fruntime', 'Bearer scope-token', 'error'],
        ['https://registry.test/team/@team%2Fruntime/1.0.0', 'Bearer scope-token', 'error'],
        [
          'https://registry.test/private/@private%2Fruntime',
          'Basic ' + Buffer.from('user:fixture').toString('base64'),
          'error',
        ],
        ['https://registry.test/team-sibling/@sibling%2Fruntime', null, undefined],
        ['https://registry.test/global/runtime', 'Bearer global-token', 'error'],
        ['https://registry.test/team/@team%2Fruntime', 'Bearer scope-token', 'error'],
        ['https://registry.test/team-sibling/@team%2Fruntime', null, undefined],
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('does not carry inherited Yarn credentials to a different registry path', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-yarn-rc-hierarchy-'));
    try {
      vi.stubEnv('HOME', root);
      vi.stubEnv('YARN_RC_FILENAME', '.registry.yml');
      const child = join(root, 'workspace');
      mkdirSync(child);
      writeFileSync(join(root, 'package.json'), '{"packageManager":"yarn@4.5.1"}');
      writeFileSync(
        join(root, '.registry.yml'),
        [
          'npmScopes:',
          '  team:',
          '    npmRegistryServer: https://registry.test/team/',
          '    npmAuthToken: parent-token',
        ].join('\n'),
      );
      writeFileSync(
        join(child, '.registry.yml'),
        [
          'npmScopes:',
          '  team:',
          '    npmRegistryServer: https://registry.test/team-new/',
          'npmRegistries:',
          '  "//registry.test/team-new":',
          '    npmAuthToken: target-token',
        ].join('\n'),
      );
      mockFetch.mockResolvedValue(Response.json({ versions: { '1.0.0': {} } }));
      const yarn = new NpmRegistryClient(undefined, { projectRoot: child, packageManager: 'yarn' });
      await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://registry.test/team-new/@team%2Fruntime',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer target-token' }),
          redirect: 'error',
        }),
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('keeps Yarn credentials for the implicit default bound to that registry', async () => {
    const home = mkdtempSync(join(tmpdir(), 'deps-yarn-default-auth-'));
    try {
      vi.stubEnv('HOME', home);
      const projectRoot = join(home, 'project');
      mkdirSync(projectRoot);
      writeFileSync(
        join(home, '.yarnrc.yml'),
        'npmAlwaysAuth: true\nnpmAuthToken: fixture-global\nnpmScopes:\n  team:\n    npmAuthToken: fixture-team\n',
      );
      writeFileSync(
        join(projectRoot, '.yarnrc.yml'),
        'npmRegistryServer: https://registry.test/other/\n',
      );
      mockFetch.mockImplementation(async () => Response.json({ versions: { '1.0.0': {} } }));
      const yarn = new NpmRegistryClient(undefined, { projectRoot, packageManager: 'yarn' });
      await yarn.fetchAllVersions('runtime', DEFAULT_NPM_REGISTRY);
      await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      expect(
        mockFetch.mock.calls.map(([url, options]) => [
          url,
          new Headers(options.headers).get('Authorization'),
        ]),
      ).toEqual([
        ['https://registry.test/other/runtime', null],
        ['https://registry.test/other/@team%2Fruntime', null],
      ]);
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  });

  it('requires the modern Yarn HTTP whitelist before querying an HTTP registry', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-yarn-transport-'));
    try {
      vi.stubEnv('HOME', root);
      const file = join(root, '.yarnrc.yml');
      const config =
        'npmScopes:\n  team:\n    npmRegistryServer: http://127.0.0.1:8931/team/\n    npmAuthToken: fixture-token\n';
      mockFetch.mockImplementation(async () => Response.json({ versions: { '1.0.0': {} } }));
      const options = { projectRoot: root, packageManager: 'yarn' as const };
      for (const whitelist of [
        '',
        'unsafeHttpWhitelist: [different.test]\n',
        "unsafeHttpWhitelist: ['*', '!127.0.0.1']\n",
      ]) {
        writeFileSync(file, config + whitelist);
        const blocked = new NpmRegistryClient(undefined, options);
        await expect(
          blocked.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY),
        ).rejects.toThrow('unsafeHttpWhitelist');
      }
      expect(mockFetch).not.toHaveBeenCalled();

      writeFileSync(file, config + 'unsafeHttpWhitelist: [127.0.0.1]\n');
      const allowed = new NpmRegistryClient(undefined, options);
      await allowed.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      expect(mockFetch).toHaveBeenCalledWith(
        'http://127.0.0.1:8931/team/@team%2Fruntime',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer fixture-token' }),
          redirect: 'error',
        }),
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('finds a user Yarn config for a project identified by a modern lockfile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-yarn-lockfile-'));
    try {
      const home = join(root, 'home');
      const projectRoot = join(root, 'project');
      mkdirSync(home);
      mkdirSync(projectRoot);
      vi.stubEnv('HOME', home);
      writeFileSync(join(projectRoot, 'yarn.lock'), '__metadata:\n  version: 8\n');
      writeFileSync(
        join(home, '.yarnrc.yml'),
        'npmScopes:\n  team:\n    npmRegistryServer: https://registry.test/team/\n    npmAuthToken: fixture-token\n',
      );
      mockFetch.mockResolvedValue(Response.json({ versions: { '1.0.0': {} } }));
      const yarn = new NpmRegistryClient(undefined, { projectRoot, packageManager: 'yarn' });
      await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://registry.test/team/@team%2Fruntime',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer fixture-token' }),
        }),
      );
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it.each([true, false])(
    'expands nested Yarn token fallbacks (use primary: %s)',
    async (primary) => {
      const root = mkdtempSync(join(tmpdir(), 'deps-yarn-token-fallback-'));
      try {
        vi.stubEnv('HOME', root);
        vi.stubEnv('DCR_YARN_PRIMARY_TOKEN', primary ? 'primary-token' : '');
        vi.stubEnv('DCR_YARN_FALLBACK_TOKEN', primary ? undefined : 'fallback-token');
        writeFileSync(
          join(root, '.yarnrc.yml'),
          'npmScopes:\n  team:\n    npmRegistryServer: https://registry.test/team/\n    npmAuthToken: ${DCR_YARN_PRIMARY_TOKEN:-${DCR_YARN_FALLBACK_TOKEN}}\n',
        );
        mockFetch.mockResolvedValue(Response.json({ versions: { '1.0.0': {} } }));
        const yarn = new NpmRegistryClient(undefined, {
          projectRoot: root,
          packageManager: 'yarn',
        });
        await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
        expect(mockFetch).toHaveBeenCalledWith(
          'https://registry.test/team/@team%2Fruntime',
          expect.objectContaining({
            headers: expect.objectContaining({
              Authorization: primary ? 'Bearer primary-token' : 'Bearer fallback-token',
            }),
          }),
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
  );

  it.each([
    { pinned: undefined, installed: 1, source: 'classic' },
    { pinned: undefined, installed: 4, source: 'modern' },
    { pinned: undefined, installed: undefined, source: 'classic' },
    { pinned: 'yarn@1.22.22', installed: 4, source: 'classic' },
    { pinned: 'yarn@4.5.1', installed: 1, source: 'modern' },
  ])(
    'selects $source routing for a Classic lockfile (pin: $pinned, installed: $installed)',
    async ({ pinned, installed, source }) => {
      const root = mkdtempSync(join(tmpdir(), 'deps-yarn-classic-rc-'));
      try {
        vi.stubEnv('HOME', root);
        const probe = vi
          .spyOn(packageManager, 'getInstalledYarnMajor')
          .mockResolvedValue(installed);
        for (const setting of [
          'npm_config_userconfig',
          'NPM_CONFIG_USERCONFIG',
          'npm_config_globalconfig',
          'NPM_CONFIG_GLOBALCONFIG',
        ]) {
          vi.stubEnv(setting, join(root, 'isolated.npmrc'));
        }
        writeFileSync(join(root, 'package.json'), JSON.stringify({ packageManager: pinned }));
        writeFileSync(join(root, 'yarn.lock'), '# yarn lockfile v1\n');
        writeFileSync(
          join(root, '.yarnrc.yml'),
          'npmScopes:\n  team:\n    npmRegistryServer: https://modern.test\n    npmAuthToken: modern-token\n',
        );
        writeFileSync(
          join(root, '.npmrc'),
          '@team:registry=https://classic.test\n//classic.test/:_authToken=classic-token\n',
        );
        mockFetch.mockResolvedValue(Response.json({ versions: { '1.0.0': {} } }));
        const yarn = new NpmRegistryClient(undefined, {
          projectRoot: root,
          packageManager: 'yarn',
        });
        await yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY);
        expect(mockFetch).toHaveBeenCalledWith(
          `https://${source}.test/@team%2Fruntime`,
          expect.objectContaining({
            headers: expect.objectContaining({ Authorization: `Bearer ${source}-token` }),
            redirect: 'error',
          }),
        );
        expect(probe).toHaveBeenCalledTimes(pinned ? 0 : 1);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
  );

  it('rejects a missing Yarn scope credential without querying another registry', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deps-yarn-missing-token-'));
    try {
      vi.stubEnv('HOME', root);
      vi.stubEnv('DCR_YARN_REQUIRED_TOKEN', undefined);
      writeFileSync(
        join(root, '.yarnrc.yml'),
        [
          'npmScopes:',
          '  team:',
          '    npmRegistryServer: https://registry.test/team/',
          '    npmAuthToken: ${DCR_YARN_REQUIRED_TOKEN}',
        ].join('\n'),
      );
      const yarn = new NpmRegistryClient(undefined, { projectRoot: root, packageManager: 'yarn' });
      await expect(yarn.fetchAllVersions('@team/runtime', DEFAULT_NPM_REGISTRY)).rejects.toThrow(
        'Missing environment variable DCR_YARN_REQUIRED_TOKEN',
      );
      expect(mockFetch).not.toHaveBeenCalled();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  describe('fetchAllVersions', () => {
    it('should fetch and return all versions of a package', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          name: 'lodash',
          versions: {
            '4.17.20': {},
            '4.17.21': {},
          },
          'dist-tags': { latest: '4.17.21' },
        }),
      };

      mockFetch.mockResolvedValue(mockResponse);

      const versionsPromise = fetchAllVersions('lodash');
      await vi.runAllTimersAsync();
      const versions = await versionsPromise;

      expect(versions).toEqual(['4.17.20', '4.17.21']);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://registry.npmjs.org/lodash',
        expect.objectContaining({
          headers: { Accept: 'application/vnd.npm.install-v1+json' },
        }),
      );
    });

    it('should use custom registry when provided', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          name: 'lodash',
          versions: { '1.0.0': {} },
          'dist-tags': { latest: '1.0.0' },
        }),
      };

      mockFetch.mockResolvedValue(mockResponse);

      const versionsPromise = fetchAllVersions('lodash', 'https://custom.registry.com');
      await vi.runAllTimersAsync();
      await versionsPromise;

      expect(mockFetch).toHaveBeenCalledWith(
        'https://custom.registry.com/lodash',
        expect.anything(),
      );
    });

    it('should handle scoped packages with URL encoding', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          name: '@vue/reactivity',
          versions: { '3.0.0': {} },
          'dist-tags': { latest: '3.0.0' },
        }),
      };

      mockFetch.mockResolvedValue(mockResponse);

      const versionsPromise = fetchAllVersions('@vue/reactivity');
      await vi.runAllTimersAsync();
      await versionsPromise;

      // 作用域包应该被正确编码
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('@vue%2Freactivity'),
        expect.anything(),
      );
    });

    it('reports a missing package', async () => {
      const mockResponse = {
        ok: false,
        status: 404,
        statusText: 'Not Found',
      };

      mockFetch.mockResolvedValue(mockResponse);

      await expect(fetchAllVersions('nonexistent-package')).rejects.toThrow('HTTP 404');
    });

    it('reports an HTTP error', async () => {
      const mockResponse = {
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      };

      mockFetch.mockResolvedValue(mockResponse);

      await expect(fetchAllVersions('some-package')).rejects.toThrow('HTTP 500');
    });

    it('preserves the network error', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));

      await expect(fetchAllVersions('some-package')).rejects.toThrow('Network error');
    });

    it('should cache results for subsequent calls', async () => {
      const mockResponse = {
        ok: true,
        json: vi.fn().mockResolvedValue({
          name: 'cached-pkg',
          versions: { '1.0.0': {} },
          'dist-tags': { latest: '1.0.0' },
        }),
      };

      mockFetch.mockResolvedValue(mockResponse);

      // 第一次调用
      const versionsPromise1 = fetchAllVersions('cached-pkg');
      await vi.runAllTimersAsync();
      await versionsPromise1;

      // 第二次调用应该使用缓存
      const versionsPromise2 = fetchAllVersions('cached-pkg');
      await vi.runAllTimersAsync();
      const versions2 = await versionsPromise2;

      expect(versions2).toEqual(['1.0.0']);
      // fetch 只应该被调用一次
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should handle abort error specifically', async () => {
      const abortError = new Error('Aborted');
      abortError.name = 'AbortError';
      mockFetch.mockRejectedValue(abortError);

      await expect(fetchAllVersions('aborted-package')).rejects.toThrow('Aborted');
    });

    it('should abort a stalled response body and preserve the body error reason', async () => {
      const bodyAbortError = new Error('response body stalled');
      bodyAbortError.name = 'AbortError';
      let bodyAborted = false;
      let rejectBody!: (reason?: unknown) => void;

      mockFetch.mockImplementation(async (_url, init) => {
        const signal = init?.signal as AbortSignal;
        return {
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              rejectBody = reject;
              signal.addEventListener(
                'abort',
                () => {
                  bodyAborted = true;
                  reject(bodyAbortError);
                },
                { once: true },
              );
            }),
        };
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const failure = expect(fetchAllVersions('stalled-body')).rejects.toThrow(
        'response body stalled',
      );
      await vi.advanceTimersByTimeAsync(DEFAULT_NPM_REGISTRY_TIMEOUT_MS);

      try {
        expect(bodyAborted).toBe(true);
      } finally {
        // Keep the test bounded if the timeout regression is still present.
        rejectBody(bodyAbortError);
      }

      await failure;
      expect(errorSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('Timeout fetching package info'),
        bodyAbortError,
      );
    });
  });
});
