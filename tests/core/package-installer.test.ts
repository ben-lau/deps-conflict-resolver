import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PackageInstaller, createPackageInstaller } from '../../src/core/package-installer';
import { clearPackageJsonCache, fileExists } from '../../src/utils/fs';
import { lstatSync, promises as fs, readFileSync } from 'node:fs';
import { spawn } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ResolvedOptions } from '../../src/types';
import type { InstallableAlias } from '../../src/core/package-installer';
import type {
  PackageManagerAdapter,
  PackageManagerRunResult,
} from '../../src/core/package-manager-adapter';

// Mock 依赖
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    lstatSync: vi.fn(),
    readFileSync: vi.fn(),
  };
});

vi.mock('../../src/utils/fs', async () => {
  // 保留 utils/fs 的真实实现（含 readPackageJsonCached 缓存等）
  // 只覆盖 fileExists 便于测试不同文件存在性分支
  const actual = await vi.importActual<typeof import('../../src/utils/fs')>('../../src/utils/fs');
  return {
    ...actual,
    fileExists: vi.fn(),
  };
});

vi.mock('child_process', () => ({
  spawn: vi.fn(),
}));

const nativeFs = await vi.importActual<typeof import('node:fs')>('node:fs');
const { existsSync: realExistsSync, readFileSync: realReadFileSync } = nativeFs;
const occupiedSlot = nativeFs.lstatSync('.');

describe('PackageInstaller', () => {
  const mockOptions: ResolvedOptions = {
    dependencies: ['vue'],
    projectRoot: '/test/project',
    packageManager: 'npm',
    registry: 'https://registry.npmjs.org',
    autoInstall: true,
    debug: false,
    aliasPrefix: 'aliased-',
    excludeRedirects: {},
    includeRedirects: {},
  };

  let installer: PackageInstaller;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lstatSync).mockReset().mockImplementation(nativeFs.lstatSync);
    clearPackageJsonCache();
    installer = new PackageInstaller(mockOptions);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('installAliases', () => {
    it('does not publish a successful exit when no alias was installed', async () => {
      vi.mocked(fileExists).mockReturnValue(false);
      const install = vi
        .fn()
        .mockResolvedValue({ success: true, exitCode: 0, stdout: '', stderr: '', timedOut: false });
      const result = await new PackageInstaller(mockOptions, { install }).installAliases([
        {
          originalName: 'vue',
          aliasName: 'missing-alias',
          resolvedVersion: '2.7.0',
          selection: { kind: 'install', spec: 'missing-alias@npm:vue@2.7.0' },
          usedBy: ['legacy'],
          allDependents: ['legacy'],
        },
      ]);
      expect(result.success).toBe(false);
      expect(result.installed).toEqual([]);
      expect(result.failed).toEqual(['missing-alias']);
    });

    it.each(['vue', 'unrelated'])(
      'verifies a reused workspace alias with real name %s',
      async (name) => {
        const root = await fs.mkdtemp(join(tmpdir(), 'deps-workspace-install-'));
        const projectRoot = join(root, 'packages/app');
        const aliasPath = join(root, 'node_modules/vue2');
        try {
          await fs.mkdir(projectRoot, { recursive: true });
          await fs.mkdir(aliasPath, { recursive: true });
          await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify({ name: 'app' }));
          await fs.writeFile(
            join(aliasPath, 'package.json'),
            JSON.stringify({ name, version: '2.7.0' }),
          );
          vi.mocked(fileExists).mockImplementation((path) => realExistsSync(path));
          vi.mocked(readFileSync).mockImplementation((path) => nativeFs.readFileSync(path, 'utf8'));
          const result = await new PackageInstaller({ ...mockOptions, projectRoot }).installAliases(
            [
              {
                originalName: 'vue',
                aliasName: 'vue2',
                resolvedVersion: '2.7.0',
                selection: { kind: 'verified' },
                usedBy: ['legacy'],
                allDependents: ['legacy'],
              },
            ],
          );
          expect(result.success).toBe(name === 'vue');
          expect(result.reused).toEqual(name === 'vue' ? ['vue2'] : []);
          expect(spawn).not.toHaveBeenCalled();
        } finally {
          await fs.rm(root, { recursive: true, force: true });
        }
      },
    );

    it('should return success when no mappings provided', async () => {
      const result = await installer.installAliases([]);

      expect(result.success).toBe(true);
      expect(result.installed).toEqual([]);
      expect(result.failed).toEqual([]);
    });

    it('rejects a reused mapping whose installation disappeared', async () => {
      vi.mocked(fileExists).mockReturnValue(false);
      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'verified' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.installed).toEqual([]);
      expect(result.reused).toEqual([]);
    });

    it('should skip already installed aliases with correct version', async () => {
      vi.mocked(lstatSync).mockReturnValue(occupiedSlot);
      vi.mocked(fileExists).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        JSON.stringify({
          name: 'vue',
          version: '2.7.0',
        }),
      );

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(true);
      expect(result.installed).toEqual([]);
    });

    it('should report reused and newly installed aliases separately', async () => {
      let installed = false;
      vi.mocked(lstatSync).mockImplementation((path) =>
        path.toString().includes('aliased-vue2') ||
        (installed && path.toString().includes('aliased-vue3'))
          ? occupiedSlot
          : undefined,
      );
      vi.mocked(fileExists).mockReturnValue(true);
      vi.mocked(readFileSync).mockImplementation((path) =>
        JSON.stringify({
          name: 'vue',
          version: path.toString().includes('aliased-vue3') ? '2.7.1' : '2.7.0',
        }),
      );
      const install = vi.fn().mockImplementation(async () => {
        installed = true;
        return {
          success: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          timedOut: false,
        } satisfies PackageManagerRunResult;
      });
      const injectedInstaller = new PackageInstaller(mockOptions, { install });

      const result = await injectedInstaller.installAliases([
        {
          originalName: 'vue',
          aliasName: 'aliased-vue2',
          resolvedVersion: '2.7.0',
          usedBy: ['legacy-package'],
          allDependents: ['legacy-package'],
          selection: { kind: 'verified' },
        },
        {
          originalName: 'vue',
          aliasName: 'aliased-vue3',
          resolvedVersion: '2.7.1',
          usedBy: ['modern-package'],
          allDependents: ['modern-package'],
          selection: { kind: 'install', spec: 'aliased-vue3@npm:vue@2.7.1' },
        },
      ]);

      expect(result.success).toBe(true);
      expect(result.reused).toEqual(['aliased-vue2']);
      expect(result.installed).toEqual(['aliased-vue3']);
      expect(result.failed).toEqual([]);
    });

    it('should report an occupied alias without replacing it', async () => {
      const projectRoot = await fs.mkdtemp(
        join(tmpdir(), 'deps-conflict-resolver-alias-collision-'),
      );
      const aliasPath = join(projectRoot, 'node_modules', 'aliased-vue2');

      try {
        await fs.mkdir(aliasPath, { recursive: true });
        await fs.writeFile(
          join(aliasPath, 'package.json'),
          JSON.stringify({ name: 'different-package', version: '1.0.0' }),
          'utf8',
        );

        vi.mocked(fileExists).mockReturnValue(true);
        vi.mocked(readFileSync).mockReturnValue(
          JSON.stringify({
            name: 'different-package',
            version: '1.0.0',
          }),
        );

        const install = vi.fn().mockResolvedValue({
          success: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          timedOut: false,
        });
        const collisionInstaller = new PackageInstaller(
          { ...mockOptions, projectRoot },
          { install },
        );
        const mapping: InstallableAlias = {
          originalName: 'vue',
          aliasName: 'aliased-vue2',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue2@npm:vue@2.7.0' },
        };

        const result = await collisionInstaller.installAliases([mapping]);

        expect(result.success).toBe(false);
        expect(result.installed).toEqual([]);
        expect(result.failed).toContain('aliased-vue2');
        expect(result.errors).toContainEqual(expect.stringContaining('Alias collision'));
        expect(install).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
      } finally {
        await fs.rm(projectRoot, { recursive: true, force: true });
      }
    });

    it.each([
      { mutation: 'version', success: true },
      { mutation: 'package', success: true },
      { mutation: 'deleted', success: true },
      { mutation: 'version', success: false },
    ])(
      'revalidates reused aliases after install: $mutation, success=$success',
      async ({ mutation, success }) => {
        const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-reused-after-install-'));
        const aliasPath = join(projectRoot, 'node_modules/vue2');
        try {
          await fs.mkdir(aliasPath, { recursive: true });
          await fs.writeFile(
            join(aliasPath, 'package.json'),
            JSON.stringify({ name: 'vue', version: '2.6.14' }),
          );
          vi.mocked(fileExists).mockImplementation((path) => realExistsSync(path));
          vi.mocked(readFileSync).mockImplementation((path) => nativeFs.readFileSync(path, 'utf8'));
          const install = vi.fn(async () => {
            if (mutation === 'deleted') {
              await fs.rm(aliasPath, { recursive: true });
            } else {
              await fs.writeFile(
                join(aliasPath, 'package.json'),
                JSON.stringify({
                  name: mutation === 'package' ? 'unrelated' : 'vue',
                  version: '2.7.16',
                }),
              );
            }
            const renderer = join(projectRoot, 'node_modules/renderer1');
            await fs.mkdir(renderer, { recursive: true });
            await fs.writeFile(
              join(renderer, 'package.json'),
              JSON.stringify({ name: 'renderer', version: '1.0.0' }),
            );
            return {
              success,
              exitCode: success ? 0 : 1,
              stdout: '',
              stderr: success ? '' : 'install failed',
              timedOut: false,
            };
          });
          const result = await new PackageInstaller(
            { ...mockOptions, projectRoot },
            { install },
          ).installAliases([
            {
              originalName: 'vue',
              aliasName: 'vue2',
              resolvedVersion: '2.6.14',
              selection: { kind: 'verified' },
              usedBy: ['legacy'],
              allDependents: ['legacy'],
            },
            {
              originalName: 'renderer',
              aliasName: 'renderer1',
              resolvedVersion: '1.0.0',
              selection: { kind: 'install', spec: 'renderer1@npm:renderer@1.0.0' },
              usedBy: ['legacy'],
              allDependents: ['legacy'],
            },
          ]);
          expect(result.success).toBe(false);
          expect(result.reused).toEqual([]);
          expect(result.failed).toContain('vue2');
          expect(result.installed).toEqual(success ? ['renderer1'] : []);
        } finally {
          await fs.rm(projectRoot, { recursive: true, force: true });
        }
      },
    );

    it('should revalidate aliases after install to reject a race collision', async () => {
      const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-install-race-'));
      const aliasPath = join(projectRoot, 'node_modules', 'aliased-vue2');

      try {
        vi.mocked(fileExists).mockImplementation((path) => realExistsSync(path));
        vi.mocked(readFileSync).mockImplementation((path) => realReadFileSync(path, 'utf8'));

        const install = vi.fn(async () => {
          // Another process claims the alias between the preflight check and
          // the package manager's successful return.
          await fs.mkdir(aliasPath, { recursive: true });
          await fs.writeFile(
            join(aliasPath, 'package.json'),
            JSON.stringify({ name: 'different-package', version: '1.0.0' }),
            'utf8',
          );
          return {
            success: true,
            exitCode: 0,
            stdout: '',
            stderr: '',
            timedOut: false,
          } satisfies PackageManagerRunResult;
        });
        const collisionInstaller = new PackageInstaller(
          { ...mockOptions, projectRoot },
          { install },
        );

        const result = await collisionInstaller.installAliases([
          {
            originalName: 'vue',
            aliasName: 'aliased-vue2',
            resolvedVersion: '2.7.0',
            usedBy: ['some-package'],
            allDependents: ['some-package'],
            selection: { kind: 'install', spec: 'aliased-vue2@npm:vue@2.7.0' },
          },
        ]);

        expect(result.success).toBe(false);
        expect(result.installed).toEqual([]);
        expect(result.failed).toEqual(['aliased-vue2']);
        expect(result.errors).toContainEqual(expect.stringContaining('ALIAS_NAME_OCCUPIED'));
      } finally {
        await fs.rm(projectRoot, { recursive: true, force: true });
      }
    });

    it('should reject a reused alias when its directory contains a different package', async () => {
      const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-reused-alias-'));
      const aliasPath = join(projectRoot, 'node_modules', 'aliased-vue2');
      const packageJsonPath = join(aliasPath, 'package.json');

      try {
        await fs.mkdir(aliasPath, { recursive: true });
        await fs.writeFile(
          packageJsonPath,
          JSON.stringify({ name: 'different-package', version: '2.7.0' }),
          'utf8',
        );

        vi.mocked(fileExists).mockImplementation((path) => realExistsSync(path));
        vi.mocked(readFileSync).mockImplementation((path) => realReadFileSync(path, 'utf8'));

        const install = vi.fn();
        const collisionInstaller = new PackageInstaller(
          { ...mockOptions, projectRoot },
          { install },
        );
        const mapping: InstallableAlias = {
          originalName: 'vue',
          aliasName: 'aliased-vue2',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'verified' },
        };

        const result = await collisionInstaller.installAliases([mapping]);

        expect(result.success).toBe(false);
        expect(result.failed).toEqual(['aliased-vue2']);
        expect(result.errors).toContainEqual(expect.stringContaining('ALIAS_NAME_OCCUPIED'));
        expect(install).not.toHaveBeenCalled();
        expect(spawn).not.toHaveBeenCalled();
      } finally {
        await fs.rm(projectRoot, { recursive: true, force: true });
      }
    });

    it('should install when alias not exists', async () => {
      vi.mocked(lstatSync).mockReturnValueOnce(undefined).mockReturnValue(occupiedSlot);
      vi.mocked(fileExists).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(JSON.stringify({ name: 'vue', version: '2.7.0' }));

      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(true);
      expect(result.installed).toContain('aliased-vue');
      expect(vi.mocked(spawn)).toHaveBeenCalledWith(
        'npm',
        expect.arrayContaining(['install', '--legacy-peer-deps']),
        expect.any(Object),
      );
    });

    it('should use yarn for yarn package manager', async () => {
      const yarnInstaller = new PackageInstaller({
        ...mockOptions,
        packageManager: 'yarn',
      });

      vi.mocked(fileExists).mockReturnValue(false);
      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      await yarnInstaller.installAliases(mappings);

      expect(vi.mocked(spawn)).toHaveBeenCalledWith(
        'yarn',
        expect.arrayContaining(['add']),
        expect.any(Object),
      );
    });

    it('should use pnpm for pnpm package manager', async () => {
      const pnpmInstaller = new PackageInstaller({
        ...mockOptions,
        packageManager: 'pnpm',
      });

      vi.mocked(fileExists).mockReturnValue(false);
      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      await pnpmInstaller.installAliases(mappings);

      expect(vi.mocked(spawn)).toHaveBeenCalledWith(
        'pnpm',
        expect.arrayContaining(['add']),
        expect.any(Object),
      );
    });

    it('should handle install failure', async () => {
      vi.mocked(fileExists).mockReturnValue(false);

      const mockChild = createMockChildProcess(1, '', 'Install failed');
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.failed).toContain('aliased-vue');
    });

    it('should handle spawn error', async () => {
      vi.mocked(fileExists).mockReturnValue(false);

      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      // 触发 error 事件
      setTimeout(() => {
        mockChild.emit('error', new Error('Command not found'));
      }, 10);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.errors).toContain('Command not found');
    });

    it('should handle package name mismatch in verification', async () => {
      vi.mocked(lstatSync).mockReturnValue(occupiedSlot);
      vi.mocked(fileExists).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue(
        JSON.stringify({
          name: 'wrong-package', // 包名不匹配
          version: '2.7.0',
        }),
      );

      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      // 已占用的别名不能被原地替换
      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.failed).toContain('aliased-vue');
      expect(result.errors).toContainEqual(expect.stringContaining('Alias collision'));
      expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    });

    it('should handle package.json read error in verification', async () => {
      vi.mocked(lstatSync).mockReturnValue(occupiedSlot);
      vi.mocked(fileExists).mockImplementation((path) => {
        // node_modules/aliased-vue 存在但 package.json 不存在
        return !path.toString().includes('package.json');
      });

      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.failed).toContain('aliased-vue');
      expect(result.errors).toContainEqual(expect.stringContaining('Alias collision'));
      expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    });

    it('should handle JSON parse error in verification', async () => {
      vi.mocked(lstatSync).mockReturnValue(occupiedSlot);
      vi.mocked(fileExists).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue('invalid json');

      const mockChild = createMockChildProcess(0);
      vi.mocked(spawn).mockReturnValue(mockChild as never);

      const mappings: InstallableAlias[] = [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
        },
      ];

      const result = await installer.installAliases(mappings);

      expect(result.success).toBe(false);
      expect(result.failed).toContain('aliased-vue');
      expect(result.errors).toContainEqual(expect.stringContaining('Alias collision'));
      expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    });

    it('protects an alias slot whose occupancy cannot be determined', async () => {
      vi.mocked(lstatSync).mockImplementation(() => {
        throw Object.assign(new Error('Permission denied'), { code: 'EACCES' });
      });
      const install = vi.fn();
      const result = await new PackageInstaller(mockOptions, { install }).installAliases([
        {
          originalName: 'vue',
          aliasName: 'vue2',
          resolvedVersion: '2.7.0',
          selection: { kind: 'install', spec: 'vue2@npm:vue@2.7.0' },
          usedBy: ['legacy'],
          allDependents: ['legacy'],
        },
      ]);

      expect(install).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: false,
        failed: ['vue2'],
        errors: [expect.stringContaining('alias-path-inaccessible')],
      });
    });

    it('should route installation through the supplied package manager adapter', async () => {
      vi.mocked(fileExists).mockReturnValue(false);
      const runResult: PackageManagerRunResult = {
        success: false,
        exitCode: 1,
        stdout: 'partial output',
        stderr: 'Install failed',
        timedOut: false,
      };
      const install = vi.fn().mockResolvedValue(runResult);
      const packageManager: PackageManagerAdapter = {
        install,
      };
      const injectedInstaller = new PackageInstaller(mockOptions, packageManager);
      const mapping: InstallableAlias = {
        originalName: 'vue',
        aliasName: 'aliased-vue',
        resolvedVersion: '2.7.0',
        usedBy: ['some-package'],
        allDependents: ['some-package'],
        selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
      };

      const result = await injectedInstaller.installAliases([mapping]);

      expect(install).toHaveBeenCalledWith(['aliased-vue@npm:vue@2.7.0']);
      expect(spawn).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: false,
        installed: [],
        reused: [],
        failed: ['aliased-vue'],
        errors: ['Install failed\npartial output'],
      });
    });

    it.each([
      { timeoutMs: undefined, seconds: 120 },
      { timeoutMs: 3500, seconds: 3.5 },
    ])('reports the effective timeout of $seconds seconds', async ({ timeoutMs, seconds }) => {
      vi.mocked(fileExists).mockReturnValue(false);
      const packageManager: PackageManagerAdapter = {
        install: vi.fn().mockResolvedValue({
          success: false,
          exitCode: null,
          stdout: '',
          stderr: 'partial output before timeout',
          timedOut: true,
          timeoutMs,
        } satisfies PackageManagerRunResult),
      };
      const injectedInstaller = new PackageInstaller(mockOptions, packageManager);
      const mapping: InstallableAlias = {
        originalName: 'vue',
        aliasName: 'aliased-vue',
        resolvedVersion: '2.7.0',
        usedBy: ['some-package'],
        allDependents: ['some-package'],
        selection: { kind: 'install', spec: 'aliased-vue@npm:vue@2.7.0' },
      };

      const result = await injectedInstaller.installAliases([mapping]);

      expect(result.errors).toEqual(['Install timeout after ' + seconds + 's']);
    });
  });
});

describe('createPackageInstaller', () => {
  it('should create PackageInstaller instance', () => {
    const options: ResolvedOptions = {
      dependencies: ['vue'],
      projectRoot: '/test/project',
      packageManager: 'npm',
      registry: 'https://registry.npmjs.org',
      autoInstall: true,
      debug: false,
      aliasPrefix: 'aliased-',
      excludeRedirects: {},
      includeRedirects: {},
    };

    const installer = createPackageInstaller(options);

    expect(installer).toBeInstanceOf(PackageInstaller);
  });
});

// Helper function to create mock child process
function createMockChildProcess(exitCode: number, stdout = '', stderr = '') {
  const events: Record<string, ((...args: unknown[]) => void)[]> = {};

  const mockChild = {
    stdout: {
      on: vi.fn((_event: string, callback: (data: Buffer) => void) => {
        if (stdout) {
          setTimeout(() => callback(Buffer.from(stdout)), 5);
        }
      }),
    },
    stderr: {
      on: vi.fn((_event: string, callback: (data: Buffer) => void) => {
        if (stderr) {
          setTimeout(() => callback(Buffer.from(stderr)), 5);
        }
      }),
    },
    on: vi.fn((event: string, callback: (...args: unknown[]) => void) => {
      events[event] ??= [];
      events[event].push(callback);

      if (event === 'close') {
        setTimeout(() => callback(exitCode), 20);
      }
    }),
    emit: (event: string, ...args: unknown[]) => {
      if (events[event]) {
        events[event].forEach((cb) => cb(...args));
      }
    },
    kill: vi.fn(),
    killed: false,
  };

  return mockChild;
}
