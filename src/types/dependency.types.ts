/**
 * 依赖信息
 */
export interface DependencyInfo {
  /**
   * 包名
   */
  name: string;

  /**
   * 版本号或版本范围
   */
  version: string;

  /**
   * 依赖路径（从根依赖到当前依赖的路径）
   */
  dependencyPath: string[];

  /**
   * 子依赖
   */
  dependencies: Record<string, string>;

  /**
   * Peer 依赖
   */
  peerDependencies: Record<string, string>;

  /**
   * Peer 依赖元信息
   */
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;

  /**
   * 是否为可选 peer 依赖
   */
  isOptionalPeer?: boolean;
}

/**
 * Peer 依赖冲突信息
 */
export interface PeerConflict {
  /**
   * 包名
   */
  packageName: string;

  /**
   * 主工程中的版本
   */
  mainProjectVersion: string | null;

  /**
   * peer 依赖要求的版本范围
   */
  requiredRange: string;

  /**
   * 请求此 peer 依赖的包路径列表
   */
  requestedBy: DependencyPath[];

  /**
   * 未满足的 peer 请求及其版本范围
   */
  conflictingRanges: DependencyPath[];

  /**
   * 是否存在未满足的入口 peer 约束，包括宿主未声明且无法确认消费方已获得兼容 provider 的情形
   */
  hasConflict: boolean;

  /**
   * 是否需要选择另一个版本（宿主已声明且安装该 peer，并存在冲突）。可复用兼容 alias。
   */
  needsAlias: boolean;
}

/**
 * 依赖路径
 */
export interface DependencyPath {
  /**
   * 依赖路径数组
   */
  path: string[];

  /** Physical package directory of the requester, when resolved from disk. */
  packagePath?: string;

  /**
   * 要求的版本范围
   */
  requiredRange: string;
}
