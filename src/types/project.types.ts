/**
 * NPM 包信息（从注册表获取）
 */
export interface NpmPackageInfo {
  /**
   * 所有版本列表
   */
  versions: string[];

  /**
   * 版本对应的包信息
   */
  versionDetails: Record<string, PackageJson>;
}

/**
 * package.json 结构
 */
export interface PackageJson {
  name?: string;
  version?: string;
  type?: 'module' | 'commonjs';
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  optionalDependencies?: Record<string, string>;
  /**
   * Yarn/NPM workspaces 配置（monorepo）
   */
  workspaces?: string[] | { packages?: string[] };
  /**
   * Node.js packageManager 字段（如 "pnpm@8.0.0"）
   */
  packageManager?: string;
}

/**
 * 支持的包管理器类型
 */
export type PackageManagerType = 'npm' | 'yarn' | 'pnpm';

/**
 * 包管理器检测结果
 */
export interface PackageManagerDetectionResult {
  /**
   * 检测到的包管理器
   */
  packageManager: PackageManagerType;

  /**
   * 检测来源
   */
  detectedFrom: 'lockfile' | 'packageJson' | 'default';

  /**
   * 检测到包管理器配置的目录（monorepo 根目录）
   */
  rootDir?: string;
}
