import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { canonicalPath, createFileSystemCache, getCachedRealPath } from '../../src/utils/fs';

const windows = process.platform === 'win32';

it('matches realpathSync and only caches verified identities across different lookup orders', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deps-identity-')));
  const path = (name: string) => join(root, name);
  const link = (name: string, target: string) => {
    // Junctions require absolute targets and work without Windows symlink privileges.
    symlinkSync(windows ? resolve(root, target) : target, path(name), 'junction');
  };

  try {
    mkdirSync(path('store/pkg'), { recursive: true });
    writeFileSync(path('store/pkg/index.js'), '');
    link('absolute', path('store/pkg'));
    link('chain', 'absolute');
    link('dangling', 'missing');
    link('loop-a', 'loop-b');
    link('loop-b', 'loop-a');

    const cases = ['store/pkg', 'absolute', 'chain', 'dangling', 'loop-a', 'missing'];
    if (!windows) {
      link('relative', 'store/pkg');
      link('store/peer', '../absolute');
      link('jump', 'store/pkg');
      link('climb', 'jump/../absolute');
      symlinkSync('store/pkg/index.js', path('file'), 'file');
      cases.push('relative', 'store/peer', 'climb', 'file');
    }

    const parents = cases.map(path);
    const children = parents.map((parent) => join(parent, 'index.js'));
    for (const order of [parents.concat(children), children.concat(parents)]) {
      const cache = createFileSystemCache();
      for (const input of order) {
        let expected: string | undefined;
        try {
          expected = realpathSync(input);
        } catch {
          // Missing, cyclic and non-traversable paths have only a lexical fallback.
          expected = undefined;
        }
        expect(canonicalPath(input, cache), input).toBe(expected ?? resolve(input));
        expect(getCachedRealPath(input, cache), input).toBe(expected);
        expect(canonicalPath(input, cache), input).toBe(expected ?? resolve(input));
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
