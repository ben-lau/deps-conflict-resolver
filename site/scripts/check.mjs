import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'site/.vitepress/dist');
const read = (path) => readFileSync(join(root, path), 'utf8');
const { homepage, version, repository } = JSON.parse(read('package.json'));
const base = new URL(homepage);
const repo = repository.url.replace(/^git\+/, '').replace(/\.git$/, '') + '/';
const sources = new Set();
const codes = [...read('src/types/diagnostic.types.ts').matchAll(/'([A-Z][A-Z_]+)'/g)].map(
  (m) => m[1],
);
assert(codes.length > 0);
const pages = new Map();
const links = [];
for (const pathname of readdirSync(dist, { recursive: true })) {
  if (!pathname.endsWith('.html') || pathname === '404.html') continue;
  const file = join(dist, pathname);
  const path = relative(dist, file).replaceAll('\\', '/');
  const canonical = new URL(path.replace(/(^|\/)index\.html$/, '$1'), base);
  const { window } = new JSDOM(readFileSync(file, 'utf8'), { url: canonical.href });
  const { document } = window;
  assert.equal(document.documentElement.lang, path.startsWith('en/') ? 'en-US' : 'zh-CN', path);
  assert.equal(document.querySelector('link[rel="canonical"]')?.href, canonical.href, path);
  assert.equal(document.querySelectorAll('main h1').length, 1, path);
  assert(!document.body.innerHTML.includes('@include:'), 'Missing Markdown include in ' + path);
  if (path.endsWith('diagnostics.html')) {
    for (const code of codes) assert(document.getElementById(code), path + ' is missing ' + code);
  }
  if (path.endsWith('releases.html')) {
    assert.equal(document.querySelector('.releases b')?.textContent, 'v' + version, path);
  }
  const ids = new Set([...document.querySelectorAll('[id]')].map((el) => el.id));
  pages.set(path, ids);
  for (const el of document.querySelectorAll('a[href],link[href],script[src],img[src]')) {
    const target = new URL(el.getAttribute('href') ?? el.getAttribute('src'), canonical);
    if (target.origin === base.origin) links.push({ path, target });
    if (target.href.startsWith(repo)) {
      const source = /^(?:tree|blob|edit)\/main\/([^?#]+)/.exec(target.href.slice(repo.length));
      if (source) sources.add(decodeURIComponent(source[1]));
    }
  }
  window.close();
}
assert(pages.has('index.html') && pages.has('en/index.html'));
for (const source of sources) {
  assert(existsSync(join(root, source)), 'Missing linked repository path ' + source);
}
for (const name of pages.keys()) {
  assert(
    pages.has(name.startsWith('en/') ? name.slice(3) : 'en/' + name),
    'Missing translation for ' + name,
  );
}
for (const { path, target } of links) {
  assert(
    target.pathname.startsWith(base.pathname),
    'Link outside Pages base on ' + path + ': ' + target.href,
  );
  const name =
    decodeURIComponent(target.pathname.slice(base.pathname.length)) +
    (target.pathname.endsWith('/') ? 'index.html' : '');
  assert(existsSync(join(dist, name)), path + ' links to missing file ' + name);
  if (target.hash) {
    const id = decodeURIComponent(target.hash.slice(1));
    assert(pages.get(name)?.has(id), path + ' links to missing anchor ' + name + '#' + id);
  }
}
// Exercise the generated bundle in a DOM so a broken transitive import, event
// handler or unmount fails the same CI job as a broken documentation link.
async function checkShipping() {
  const { window } = new JSDOM('<main></main>');
  const container = window.document.querySelector('main');
  globalThis.window = window;
  globalThis.document = window.document;
  try {
    const { mountShipping } = await import('../.vitepress/generated/legacy.mjs');
    let quote;
    const form = mountShipping(container, {
      quantity: 2,
      labels: {
        standard: 'Standard',
        express: 'Express',
        packaging: 'Packaging',
        less: 'Less',
        more: 'More',
      },
      onQuote: (fee) => {
        quote = fee;
      },
    });
    assert.match(form.widgetVersion, /^2\./);
    assert.equal(form.formVersion, form.widgetVersion);
    assert.equal(quote, 10);
    form.setQuantity(3);
    await nextTurn();
    assert.equal(quote, 12);
    container.querySelector('.service button:last-child').click();
    container.querySelector('.packaging button:last-child').click();
    await nextTurn();
    assert.equal(quote, 27);
    form.unmount();
    assert.equal(container.childElementCount, 0);
  } finally {
    window.close();
    delete globalThis.window;
    delete globalThis.document;
  }
}
await checkShipping();
console.log('Verified the Vue 2 / Element UI shipping form, callbacks and cleanup.');
console.log(
  `Checked ${pages.size} localized pages, ${links.length} internal references, ${sources.size} repository paths and ${codes.length} diagnostic codes.`,
);
