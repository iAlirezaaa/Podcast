import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const info = JSON.parse(await readFile(path.join(dist, 'build-info.json'), 'utf8'));
const errors = [];
const htmlFiles = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (entry.name.endsWith('.html')) htmlFiles.push(full);
  }
}
await walk(dist);
const declaredRoutes = [...info.routes, ...(info.nonIndexRoutes || ['404.html'])];
const expectedFiles = declaredRoutes.map((route) => route.endsWith('.html') ? route : `${route}index.html`).sort();
assert.deepEqual(htmlFiles.map((file) => path.relative(dist, file)).sort(), expectedFiles, 'Build must contain exactly its declared indexed and nonindexed pages (no QA fixtures).');
for (const file of htmlFiles) {
  const html = await readFile(file, 'utf8');
  const relative = path.relative(dist, file);
  if (!html.includes('lang="fa" dir="rtl"')) errors.push(`${relative}: missing Persian RTL document`);
  if ((html.match(/<h1[\s>]/g) || []).length !== 1) errors.push(`${relative}: expected one h1`);
  if (!html.includes('<link rel="canonical" href="https://')) errors.push(`${relative}: missing canonical URL`);
  if (!html.includes('<meta name="description"')) errors.push(`${relative}: missing description`);
  const route = relative === 'index.html' ? '' : relative.replace(/index\.html$/, '');
  if ((info.nonIndexRoutes || ['404.html']).includes(route) && !/<meta name="robots" content="noindex,follow">/.test(html)) errors.push(`${relative}: nonindex page lacks noindex metadata`);
  for (const match of html.matchAll(/\b(?:href|src|poster)="([^"]+)"/g)) {
    const reference = match[1].replaceAll('&amp;', '&');
    if (/^(?:https?:|mailto:|tel:|#)/.test(reference)) continue;
    const pathname = decodeURIComponent(reference.split(/[?#]/)[0]);
    if (!pathname.startsWith(info.base)) { errors.push(`${relative}: URL escapes deployment base: ${pathname}`); continue; }
    let target = path.resolve(dist, pathname.slice(info.base.length));
    if (target !== dist && !target.startsWith(`${dist}/`)) { errors.push(`${relative}: path traversal`); continue; }
    try {
      if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
      await stat(target);
    } catch { errors.push(`${relative}: missing file ${reference}`); }
  }
  for (const match of html.matchAll(/<script type="application\/(?:ld\+json|json)"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(match[1]); } catch { errors.push(`${relative}: invalid embedded JSON`); }
  }
  if (/data-youtube=""|href="#"/.test(html)) errors.push(`${relative}: empty media or link target`);
}
for (const file of ['app.js', 'media.js', 'theme.js', 'content-model.js', 'editor.js']) execFileSync(process.execPath, ['--check', path.join(root, 'public/assets', file)]);
const css = await readFile(path.join(root, 'public/assets/style.css'), 'utf8');
assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, 'CSS braces must balance.');
const feed = await readFile(path.join(dist, 'feed.xml'), 'utf8');
assert.match(feed, /<rss version="2\.0"/);
assert.match(feed, /nemche-cover\.png/);
if (info.publishedEpisodes === 0) assert.equal((feed.match(/<item>/g) || []).length, 0, 'Unpublished topics must never enter RSS.');
const cover = await readFile(path.join(dist, 'assets/nemche-cover.png'));
const width = cover.readUInt32BE(16), height = cover.readUInt32BE(20);
assert(width === height && width >= 1400 && width <= 3000, 'Podcast artwork must be square, 1400–3000px.');
assert(cover[25] === 2 || cover[25] === 0, 'Podcast cover must have no alpha channel.');
const sitemap = await readFile(path.join(dist, 'sitemap.xml'), 'utf8');
assert.equal((sitemap.match(/<loc>/g) || []).length, info.routes.length);
assert(!sitemap.includes('404.html'));
assert(!sitemap.includes('/manage/'), 'Local content editor must not be indexed.');
const follow = await readFile(path.join(dist, 'follow/index.html'), 'utf8');
for (const label of ['Spotify', 'Apple Podcasts', 'Castbox', 'Pocket Casts', 'Overcast', 'Podcast Addict', 'AntennaPod', 'Amazon Music', 'YouTube Music']) assert(follow.includes(label), `Missing listening destination: ${label}`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`Checked ${htmlFiles.length} HTML pages, local links/assets, JSON, RSS, ${width}×${height} opaque artwork, sitemap, CSS structure and JavaScript syntax.`);
