import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { createResolver } from '../../dist/index.js';
import { depsConflictResolverVitePlugin } from '../../dist/vite.js';

const generated = fileURLToPath(new URL('../.vitepress/generated/', import.meta.url));
const require = createRequire(import.meta.url);
const version = (name) => require(name + '/package.json').version;
const widget = 'shipping-kit';
const options = { dependencies: [widget], offline: true, strict: true };
const dependencies = {
  vue: version('vue'),
  vue2: 'npm:vue@' + version('vue2'),
  'element-plus': version('element-plus'),
  [widget]: '1.0.0',
  'label-print': '1.0.0',
};

const manifest = (path, name, fields) =>
  writeFile(
    join(path, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', private: true, ...fields }),
  );

async function setup(root) {
  const modules = join(root, 'node_modules');
  await manifest(root, 'order-desk', { dependencies });
  await mkdir(modules);
  for (const name of ['vue', 'vue2', 'element-plus']) {
    await symlink(
      dirname(require.resolve(name + '/package.json')),
      join(modules, name),
      'junction',
    );
  }
  const packages = {
    [widget]: { peerDependencies: { vue: '^2.7.0' }, dependencies: { 'rate-form': '1.0.0' } },
    'rate-form': {
      peerDependencies: { vue: '^2.7.0' },
      dependencies: { 'element-ui': version('element-ui') },
    },
    'label-print': {},
  };
  for (const [name, fields] of Object.entries(packages)) {
    const dir = join(modules, name);
    await mkdir(dir);
    await manifest(dir, name, fields);
    // Match Element UI's CommonJS imports so both layers use Vue 2's same entry point.
    if (name === 'label-print') await writeFile(join(dir, 'index.js'), "import 'vue';");
    else await cp(new URL(`./shipping/${name}.cjs`, import.meta.url), join(dir, 'index.js'));
  }
  // Use the real Element UI implementation with the demo's peer layout, not pnpm's
  // workspace-specific peer links. Only the control modules used by rate-form are bundled.
  const ui = dirname(require.resolve('element-ui/package.json'));
  const target = join(modules, 'element-ui');
  await mkdir(target);
  for (const file of ['package.json', 'lib']) {
    await cp(join(ui, file), join(target, file), { recursive: true });
  }
  await writeFile(join(root, 'app.js'), "import { ref } from 'vue'; export { ref };");
}

async function trace(root) {
  const includeRedirects = { vue: ['label-print'] };
  const modes = {
    native: { dependencies: [] },
    scoped: {},
    include: { includeRedirects },
    exclude: { includeRedirects, excludeRedirects: includeRedirects },
    override: { peerOverrides: { 'shipping-kit@1.x': { vue: '>=2' } } },
  };
  const importers = {
    app: 'app.js',
    'element-plus': 'node_modules/element-plus/es/components/button/src/use-button.mjs',
    [widget]: 'node_modules/shipping-kit/index.js',
    'rate-form': 'node_modules/rate-form/index.js',
    'element-ui': 'node_modules/element-ui/lib/utils/dom.js',
    'label-print': 'node_modules/label-print/index.js',
  };
  const rows = {};
  // Verify each displayed request against the file on disk, including both UI kits.
  const requests = new Map();
  for (const importer of Object.values(importers)) {
    const source = await readFile(join(root, importer), 'utf8');
    const request = source.match(
      /(?:import\s+(?:[^;'"]*?\s+from\s+)?['"]vue['"]|require\(['"]vue['"]\))/,
    );
    assert(request, 'Missing Vue import in ' + importer);
    requests.set(importer, request[0].startsWith('require') ? "require('vue')" : "import 'vue'");
  }
  for (const [mode, overrides] of Object.entries(modes)) {
    const resolver = await createResolver({ projectRoot: root, ...options, ...overrides });
    rows[mode] = Object.entries(importers).map(([name, importer]) => {
      const { reason, resolved } = resolver.explainResolution('vue', join(root, importer));
      return {
        name,
        importer,
        request: requests.get(importer),
        reason,
        resolved,
        version: version(resolved ?? 'vue'),
      };
    });
  }
  assert.deepEqual(
    rows.scoped.filter((row) => row.resolved).map((row) => row.name),
    [widget, 'rate-form', 'element-ui'],
  );
  assert.equal(rows.include.at(-1).reason, 'redirected');
  assert.equal(rows.exclude.at(-1).reason, 'excluded');
  assert(rows.override.every((row) => !row.resolved));
  await writeFile(join(generated, 'routes.json'), JSON.stringify(rows, null, 2));
}

async function sampleReport(root) {
  // Remove the alias only after building in this disposable directory.
  await rename(join(root, 'node_modules/vue2'), join(root, 'missing-alias'));
  const cli = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
  const output = execFileSync(
    process.execPath,
    [cli, 'doctor', widget, 'missing-widget', '--offline', '--json'],
    { cwd: root, encoding: 'utf8' },
  );
  const { schemaVersion, command, diagnostics } = JSON.parse(output);
  assert.equal(schemaVersion, 1);
  assert.equal(command, 'doctor');
  assert(diagnostics.some((item) => item.code === 'OFFLINE_ALIAS_MISSING'));
  const sample = {
    schemaVersion,
    command,
    diagnostics: diagnostics.map(({ code, severity, packageName }) => ({
      code,
      severity,
      packageName,
    })),
  };
  await writeFile(join(generated, 'report.json'), JSON.stringify(sample, null, 2));
}

async function bundleWidget(root) {
  const entry = join(root, 'entry.mjs');
  await writeFile(entry, `export { mountShipping } from '${widget}'`);
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [depsConflictResolverVitePlugin({ ...options, projectRoot: root })],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: generated,
      emptyOutDir: false,
      minify: false,
      lib: { entry, formats: ['es'], fileName: () => 'legacy.mjs' },
    },
  });
}

await mkdir(generated, { recursive: true });
const root = await mkdtemp(join(tmpdir(), 'dcr-docs-'));
try {
  await setup(root);
  await trace(root);
  await bundleWidget(root);
  await sampleReport(root);
} finally {
  await rm(root, { recursive: true, force: true });
}
