import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { join } from 'path';
import {
  clearPackageJsonCache,
  fileExists,
  readPackageJsonCached,
  findProjectRoot,
} from '../../src/utils/fs';
import { existsSync, readFileSync, statSync, type Stats } from 'fs';

// Mock fs 模块
vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    ...actual,
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    statSync: vi.fn(),
  };
});

describe('fs utils', () => {
  beforeEach(() => {
    clearPackageJsonCache();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('clearPackageJsonCache', () => {
    it('should clear the cache', () => {
      // 先读取一次 package.json 让缓存有内容
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFileSync).mockReturnValue('{"name": "test"}');

      readPackageJsonCached('/test/project');

      // 清理缓存
      clearPackageJsonCache();

      // 再次读取应该会重新调用 readFileSync
      readPackageJsonCached('/test/project');

      expect(vi.mocked(readFileSync)).toHaveBeenCalledTimes(2);
    });
  });

  describe('fileExists', () => {
    it('should return true when file exists', () => {
      vi.mocked(existsSync).mockReturnValue(true);
      expect(fileExists('/some/path')).toBe(true);
    });

    it('should return false when file does not exist', () => {
      vi.mocked(existsSync).mockReturnValue(false);
      expect(fileExists('/some/path')).toBe(false);
    });
  });

  describe('readPackageJsonCached', () => {
    it('should read and parse package.json', () => {
      vi.mocked(readFileSync).mockReturnValue('{"name": "test-package", "version": "1.0.0"}');

      const result = readPackageJsonCached('/test/project');

      expect(result).toEqual({ name: 'test-package', version: '1.0.0' });
      expect(vi.mocked(readFileSync)).toHaveBeenCalledWith(
        join('/test/project', 'package.json'),
        'utf-8',
      );
    });

    it('should return cached result on second call', () => {
      vi.mocked(readFileSync).mockReturnValue('{"name": "cached"}');

      readPackageJsonCached('/cached/project');
      readPackageJsonCached('/cached/project');

      // 只应该调用一次
      expect(vi.mocked(readFileSync)).toHaveBeenCalledTimes(1);
    });

    it('should return null when file read fails', () => {
      vi.mocked(readFileSync).mockImplementation(() => {
        throw new Error('File not found');
      });

      const result = readPackageJsonCached('/nonexistent');

      expect(result).toBeNull();
    });

    it('should return null when JSON parse fails', () => {
      vi.mocked(readFileSync).mockReturnValue('invalid json');

      const result = readPackageJsonCached('/invalid');

      expect(result).toBeNull();
    });

    it('should cache null result', () => {
      vi.mocked(readFileSync).mockImplementation(() => {
        throw new Error('File not found');
      });

      readPackageJsonCached('/null-cached');
      readPackageJsonCached('/null-cached');

      // 即使返回 null 也应该缓存，只调用一次
      expect(vi.mocked(readFileSync)).toHaveBeenCalledTimes(1);
    });
  });

  describe('findProjectRoot', () => {
    beforeEach(() => {
      vi.mocked(statSync).mockReturnValue({ isDirectory: () => true } as Stats);
    });

    it('should find project root when package.json exists', () => {
      vi.mocked(existsSync).mockImplementation((path) => {
        return path === join('/project/src', 'package.json')
          ? false
          : path === join('/project', 'package.json')
            ? true
            : false;
      });

      const result = findProjectRoot('/project/src');

      expect(result).toBe('/project');
    });

    it('should return starting directory if package.json is there', () => {
      vi.mocked(existsSync).mockImplementation((path) => {
        return path === join('/project', 'package.json');
      });

      const result = findProjectRoot('/project');

      expect(result).toBe('/project');
    });

    it('should return null when no package.json found', () => {
      vi.mocked(existsSync).mockReturnValue(false);

      const result = findProjectRoot('/some/deep/path');

      expect(result).toBeNull();
    });
  });
});
