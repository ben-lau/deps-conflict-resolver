import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { InstalledProviderWatch } from '../../../src/plugins/vite/installed-provider-watch';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, realpathSync: vi.fn(fs.realpathSync) };
});

it('uses observed physical directories and checks links and unknown slots', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deps-vite-provider-observations-')));
  const direct = join(root, 'node_modules/direct');
  const alias = join(root, 'node_modules/alias');
  const target = join(root, 'store/provider');
  const unknown = join(root, 'node_modules/not-installed');
  const watcher = new InstalledProviderWatch({ usePolling: true });
  try {
    mkdirSync(direct, { recursive: true });
    mkdirSync(target, { recursive: true });
    symlinkSync(target, alias, 'junction');
    const files = [direct, alias, target, unknown].map((slot) => join(slot, 'package.json'));
    const observations = new Map([
      [direct, direct],
      [alias, target],
    ]);
    const probe = vi.mocked(realpathSync);
    probe.mockClear();
    expect(watcher.update(files, observations)).toBeDefined();
    expect(probe).not.toHaveBeenCalledWith(direct);
    expect(probe).not.toHaveBeenCalledWith(target);
    expect(probe).toHaveBeenCalledWith(alias);
    expect(probe).toHaveBeenCalledWith(unknown);

    // A slot that used to be a link stays under observation if it becomes a directory.
    rmSync(alias);
    mkdirSync(alias);
    observations.set(alias, alias);
    probe.mockClear();
    watcher.update(files, observations);
    expect(probe).toHaveBeenCalledWith(alias);

    probe.mockClear();
    watcher.update(files);
    expect(probe).toHaveBeenCalledWith(direct);
  } finally {
    watcher.close();
    rmSync(root, { recursive: true, force: true });
  }
});
