import { join } from 'path';
import { createLogger } from '../utils/logger';
import { fileExists, iterateParentDirs, readPackageJsonCached } from '../utils/fs';
import { DEFAULT_NPM_REGISTRY, LOCK_FILE_MAP } from '../constants';
import type { PackageManagerType, PackageManagerDetectionResult } from '../types/index';
import { npmrcFiles, readNpmrcSettings } from './npmrc-settings';
import { loadYarnRegistrySettings } from './yarnrc-settings';

const logger = createLogger('environment-detector');

/**
 * 环境检测器
 * 负责检测项目使用的包管理器和 registry
 */
export class EnvironmentDetector {
  private detectionResult: PackageManagerDetectionResult | null = null;
  private yarnSettings?: ReturnType<typeof loadYarnRegistrySettings>;

  constructor(
    private readonly projectRoot: string,
    private readonly offline = false,
  ) {}

  /**
   * 获取指定包管理器的 registry
   */
  async getRegistryForPackageManager(packageManager: PackageManagerType): Promise<string> {
    return this.detectRegistry(packageManager);
  }

  getYarnRegistrySettings(): ReturnType<typeof loadYarnRegistrySettings> {
    return (this.yarnSettings ??= loadYarnRegistrySettings(this.projectRoot, this.offline));
  }

  /**
   * 获取完整的检测结果
   */
  getDetectionResult(): PackageManagerDetectionResult {
    return this.detect();
  }

  /**
   * 检测项目使用的包管理器
   *
   * 检测优先级：
   * 1. package.json 中的 packageManager 字段（如 "pnpm@8.0.0"）- 向上遍历查找
   * 2. lock 文件存在 - 向上遍历查找（支持 monorepo）
   * 3. 默认为 npm
   */
  private detect(): PackageManagerDetectionResult {
    if (this.detectionResult) {
      return this.detectionResult;
    }

    for (const currentDir of iterateParentDirs(this.projectRoot)) {
      const pkgJsonPath = join(currentDir, 'package.json');
      if (fileExists(pkgJsonPath)) {
        const pkgJson = readPackageJsonCached(currentDir);
        // eslint(type): 显式标注避免 no-unsafe 报错
        const pmField: string | undefined = pkgJson?.packageManager;
        if (pmField) {
          const pm = this.parsePackageManagerField(pmField);
          if (pm) {
            logger.debug(`Detected package manager from package.json: ${pm} (at ${currentDir})`);
            this.detectionResult = {
              packageManager: pm,
              detectedFrom: 'packageJson',
              rootDir: currentDir,
            };
            return this.detectionResult;
          }
        }
      }

      for (const [lockFile, pm] of Object.entries(LOCK_FILE_MAP)) {
        if (fileExists(join(currentDir, lockFile))) {
          logger.debug(
            `Detected package manager from lock file: ${pm} (${lockFile} at ${currentDir})`,
          );
          this.detectionResult = {
            packageManager: pm,
            detectedFrom: 'lockfile',
            rootDir: currentDir,
          };
          return this.detectionResult;
        }
      }
    }

    logger.debug('No lock file found, defaulting to npm');
    this.detectionResult = {
      packageManager: 'npm',
      detectedFrom: 'default',
    };
    return this.detectionResult;
  }

  /**
   * 解析 package.json 中的 packageManager 字段
   * 格式如：pnpm@8.0.0, yarn@3.2.0, npm@9.0.0
   */
  private parsePackageManagerField(value: string): PackageManagerType | null {
    const match = value.match(/^(npm|yarn|pnpm)(@|$)/);
    if (match) {
      return match[1] as PackageManagerType;
    }
    return null;
  }

  /**
   * 检测项目使用的 registry
   *
   * 检测优先级：
   * 包管理器环境变量、项目配置、用户配置、默认 registry
   */
  private async detectRegistry(packageManager: PackageManagerType): Promise<string> {
    const defaultRegistry = DEFAULT_NPM_REGISTRY;
    if (packageManager === 'yarn') {
      try {
        const yarn = await this.getYarnRegistrySettings();
        if (yarn) return yarn.defaultRegistry;
      } catch {
        // Local-only preparation can continue. The metadata client sees the
        // same configuration error if it needs to fetch a version.
        return defaultRegistry;
      }
    }

    const fromEnvironment = [
      packageManager === 'yarn' ? process.env.YARN_NPM_REGISTRY_SERVER : undefined,
      process.env.npm_config_registry,
      process.env.NPM_CONFIG_REGISTRY,
    ]
      .find((value) => value?.trim())
      ?.trim();
    if (fromEnvironment) return fromEnvironment;

    for (const file of npmrcFiles(this.projectRoot, packageManager)) {
      const registry = (await readNpmrcSettings(file)).get('registry');
      if (registry) {
        logger.debug(`Detected registry from ${file}`);
        return registry;
      }
    }

    logger.debug(`Using default registry: ${defaultRegistry}`);
    return defaultRegistry;
  }
}

/**
 * 创建环境检测器实例
 */
export function createEnvironmentDetector(
  projectRoot: string,
  offline = false,
): EnvironmentDetector {
  return new EnvironmentDetector(projectRoot, offline);
}
