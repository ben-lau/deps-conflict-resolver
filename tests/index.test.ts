import { describe, it, expect } from 'vitest';
import { DepsConflictResolver, createResolver, createWorkspaceDetector } from '../src/index';

describe('index exports', () => {
  it('should export DepsConflictResolver class', () => {
    const resolver = new DepsConflictResolver({
      projectRoot: '/test/project',
      dependencies: ['vue'],
    });
    expect(resolver).toBeInstanceOf(DepsConflictResolver);
    expect(resolver.getAnalysisResult()).toBeNull();
  });

  it('should export createResolver that returns initialized resolver', async () => {
    const resolver = await createResolver({
      projectRoot: process.cwd(),
      dependencies: ['semver'],
    });
    expect(resolver).toBeInstanceOf(DepsConflictResolver);
    expect(resolver.getAnalysisResult()).not.toBeNull();
  });

  it('exposes synchronous methods on the public workspace detector', () => {
    const detector = createWorkspaceDetector(process.cwd());
    const workspace = detector.detect();
    expect(workspace.workspaceType).toEqual(expect.any(String));
    expect(detector.getWorkspaceRoot()).toBe(workspace.workspaceRoot);
    expect(detector.resolveCatalogVersion('runtime', 'catalog:')).toMatchObject({
      original: 'catalog:',
    });
    expect(detector.resolveVersionSpec('runtime', 'npm:engine@^2')).toBe('^2');
    expect(detector.findWorkspaceAliases('unconfigured-provider')).toEqual(expect.any(Array));
  });
});
