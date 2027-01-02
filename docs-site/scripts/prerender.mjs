// Build-time prerender (SSG) for the OneKit docs site.
//
// Why: the site is a client-rendered SPA, so a crawler / JS-off reader
// used to see only the "needs JavaScript" noscript fallback. After
// `vite build`, this script writes a real static HTML file per route
// (all 20 English routes, plus a Myanmar mirror under /mm/) containing
// the page's title/description/OG/canonical/hreflang meta and readable
// content HTML (headings, prose, lists, tables, code). It also emits
// sitemap.xml and robots.txt.
//
// How the SPA still boots: the prerendered article lives inside #app,
// and src/main.ts does host.replaceChildren() before mounting, so the
// live app replaces the static copy on boot — no duplication, and the
// router / language toggle / search / playgrounds are untouched.
// A /mm/... landing is normalised to the canonical route with the
// Myanmar language selected by the inline script in index.html before
// the app module runs (see there), so the router only ever sees the
// 20 canonical routes.
//
// Content source: the same .okjs data modules the app imports
// (src/content.okjs + src/content-mm.okjs and its dictionaries). Their
// <script lang="ts"> blocks are extracted, transpiled with the
// typescript devDependency, and imported in Node — one source of
// truth, no duplicated page data to drift.
//
// Usage: node scripts/prerender.mjs   (run by `npm run build`)
// Env:   SITE_URL overrides the canonical origin (default below).
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const SITE_URL = (process.env.SITE_URL ?? 'https://onekit-js-docs.vercel.app').replace(/\/+$/, '');

const CONTENT_FILES = ['content', 'content-mm-a', 'content-mm-b', 'content-mm'];

/** Extract + transpile the <script> block of each content .okjs file. */
async function loadPages() {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onekit-docs-prerender-'));
  try {
    for (const name of CONTENT_FILES) {
      const source = await readFile(path.join(root, 'src', `${name}.okjs`), 'utf8');
      const open = source.indexOf('<script');
      const openEnd = source.indexOf('>', open);
      const close = source.lastIndexOf('</script>');
      if (open === -1 || openEnd === -1 || close === -1 || close < openEnd) {
        throw new Error(`prerender: no <script> block found in src/${name}.okjs`);
      }
      const script = source.slice(openEnd + 1, close);
      const { outputText, diagnostics } = ts.transpileModule(script, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: `${name}.ts`,
        reportDiagnostics: true,
      });
      const errors = (diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
      if (errors.length) {
        throw new Error(
          `prerender: transpiling src/${name}.okjs failed: ` +
            errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('; '),
        );
      }
      // Point relative .okjs imports at the transpiled siblings.
      const js = outputText.replace(/(\bfrom\s*['"]\.\/[\w-]+)\.okjs(['"])/g, '$1.mjs$2');
      await writeFile(path.join(tmp, `${name}.mjs`), js);
    }
    const en = await import(pathToFileURL(path.join(tmp, 'content.mjs')).href);
    const mm = await import(pathToFileURL(path.join(tmp, 'content-mm.mjs')).href);
    return { PAGES: en.PAGES, PAGES_MM: mm.PAGES_MM };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------ rendering */

const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Semantic, dependency-free mirror of App.okjs renderBlock(): same
// content, no copy buttons / live playground mounts (those need JS and
// appear when the SPA boots). Prose HTML is trusted site-authored
// markup from content.okjs, exactly as the app renders it via ok-html.
function renderBlock(block, lang) {
  switch (block.kind) {
    case 'h2':
      return `<h2 id="${escapeHtml(block.id)}">${escapeHtml(block.text)}</h2>`;
    case 'h3':
      return `<h3 id="${escapeHtml(block.id)}">${escapeHtml(block.text)}</h3>`;
    case 'p':
      return `<p>${block.html}</p>`;
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      return `<${tag}>${block.items.map((item) => `<li>${item}</li>`).join('')}</${tag}>`;
    }
    case 'code':
      return `<figure class="code-block"><figcaption style="border-bottom:1px solid #1e293b;padding:.5rem 1rem;font-family:ui-monospace,monospace;font-size:.75rem;color:#94a3b8">${escapeHtml(block.title ?? block.lang)}</figcaption><pre><code>${escapeHtml(block.code)}</code></pre></figure>`;
    case 'callout':
      return `<aside style="margin:1.5rem 0;border:1px solid #bfdbfe;border-radius:.75rem;padding:.75rem 1rem"><p style="margin:.25rem 0;font-weight:600">${escapeHtml(block.title)}</p><p style="margin:.25rem 0">${block.html}</p></aside>`;
    case 'table':
      return `<div class="table-wrap"><table><thead><tr>${block.head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${block.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`;
    case 'playground':
      return `<section style="margin:2rem 0;border:1px solid #e2e8f0;border-radius:1rem;padding:1rem"><h3 style="margin-top:0">${escapeHtml(block.title)}</h3><p>${block.blurb}</p><p><em>${lang === 'mm' ? 'တိုက်ရိုက် demo အတွက် JavaScript လိုအပ်သည်။' : 'The live demo needs JavaScript.'}</em></p></section>`;
    case 'cards':
      return `<div>${block.cards
        .map(
          (card) =>
            `<p><a href="${escapeHtml(localizePath(card.href, lang))}"><strong>${escapeHtml(card.title)}</strong></a><br />${card.html}</p>`,
        )
        .join('')}</div>`;
    default:
      throw new Error(`prerender: unknown block kind ${JSON.stringify(block.kind)}`);
  }
}

/** Canonical route for a language: EN keeps the route, MM gets /mm. */
function localizePath(pagePath, lang) {
  if (lang === 'en') return pagePath;
  return pagePath === '/' ? '/mm' : `/mm${pagePath}`;
}

function articleHtml(page, pages, lang) {
  const index = pages.findIndex((candidate) => candidate.path === page.path);
  const prev = pages[index - 1];
  const next = pages[index + 1];
  const nav = pages
    .map(
      (candidate) =>
        `<li><a href="${escapeHtml(localizePath(candidate.path, lang))}"${candidate.path === page.path ? ' aria-current="page"' : ''}>${escapeHtml(candidate.title)}</a></li>`,
    )
    .join('');
  const pager = [
    prev
      ? `<a href="${escapeHtml(localizePath(prev.path, lang))}">← ${escapeHtml(prev.title)}</a>`
      : '<span></span>',
    next
      ? `<a href="${escapeHtml(localizePath(next.path, lang))}">${escapeHtml(next.title)} →</a>`
      : '<span></span>',
  ].join(' ');
  const otherLang = lang === 'en' ? 'mm' : 'en';
  const otherLabel = lang === 'en' ? 'မြန်မာဘာသာဖြင့် ဖတ်ရန်' : 'Read in English';
  // Inline layout so the static copy is readable before/without the
  // Tailwind bundle; .doc prose styles come from the built CSS.
  return `<main data-prerender-lang="${lang}" style="max-width:48rem;margin:0 auto;padding:2rem 1rem 3rem">
<nav aria-label="OneKit JS documentation" style="margin-bottom:2rem"><p style="font-weight:700"><a href="${escapeHtml(localizePath('/', lang))}">OneKit JS</a> · <a href="${escapeHtml(localizePath(page.path, otherLang))}" hreflang="${otherLang === 'mm' ? 'my' : 'en'}">${otherLabel}</a></p><ul style="columns:2;list-style:none;padding:0;margin:0">${nav}</ul></nav>
<article class="doc">
<p style="font-size:.875rem;font-weight:700;text-transform:uppercase;letter-spacing:.05em">${escapeHtml(page.section)}</p>
<h1 style="font-size:2.25rem;line-height:1.15;margin:.5rem 0">${escapeHtml(page.title)}</h1>
<p style="font-size:1.125rem;line-height:1.75">${escapeHtml(page.description)}</p>
${page.blocks.map((block) => renderBlock(block, lang)).join('\n')}
</article>
<nav style="display:flex;justify-content:space-between;gap:1rem;margin-top:3.5rem;border-top:1px solid #e2e8f0;padding-top:1.5rem">${pager}</nav>
</main>`;
}

/* ----------------------------------------------------------------- meta */

function pageTitle(page, lang) {
  if (page.path === '/') return lang === 'mm' ? 'OneKit JS — စာရွက်စာတမ်းများ' : 'OneKit JS — Documentation';
  return `${page.title} · OneKit JS`;
}

function renderPage(template, page, pages, lang) {
  const title = pageTitle(page, lang);
  const canonical = `${SITE_URL}${localizePath(page.path, lang)}`;
  const enUrl = `${SITE_URL}${localizePath(page.path, 'en')}`;
  const mmUrl = `${SITE_URL}${localizePath(page.path, 'mm')}`;
  const head = [
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<link rel="alternate" hreflang="en" href="${escapeHtml(enUrl)}" />`,
    `<link rel="alternate" hreflang="my" href="${escapeHtml(mmUrl)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(enUrl)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${SITE_URL}/logo.png" />`,
    `<meta property="og:locale" content="${lang === 'mm' ? 'my_MM' : 'en_US'}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`,
    `<meta name="keywords" content="${escapeHtml(page.keywords)}" />`,
  ].join('\n    ');

  // Idempotent: strip meta/a static article left by a previous run so
  // re-running on an already-prerendered dist/ does not duplicate them.
  let html = template.replace(
    /^\s*<(?:link rel="(?:canonical|alternate)"|meta (?:property="og:(?:url|image|locale)"|name="(?:twitter:[^"]*|keywords)"))[^>]*>\n/gm,
    '',
  );
  const replace = (pattern, replacement, what) => {
    if (!pattern.test(html)) throw new Error(`prerender: dist/index.html has no ${what} to replace`);
    html = html.replace(pattern, replacement);
  };
  replace(/<html lang="[^"]*">/, `<html lang="${lang === 'mm' ? 'my' : 'en'}">`, '<html lang>');
  replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`, '<title>');
  replace(
    /<meta name="description" content="[^"]*" \/>/,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    'meta description',
  );
  replace(
    /<meta property="og:title" content="[^"]*" \/>/,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    'og:title',
  );
  replace(
    /<meta property="og:description" content="[^"]*" \/>/,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    'og:description',
  );
  replace(/<\/head>/, `    ${head}\n  </head>`, '</head>');
  replace(
    /<div id="app">[\s\S]*<\/div>(?=\s*<noscript>)/,
    `<div id="app">${articleHtml(page, pages, lang)}</div>`,
    '#app mount point',
  );
  return html;
}

/* ----------------------------------------------------------------- main */

const { PAGES, PAGES_MM } = await loadPages();
for (const [label, pages] of [['PAGES', PAGES], ['PAGES_MM', PAGES_MM]]) {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error(`prerender: ${label} is empty`);
  const paths = pages.map((page) => page.path);
  if (new Set(paths).size !== paths.length) throw new Error(`prerender: ${label} has duplicate paths`);
}
if (PAGES.map((p) => p.path).join() !== PAGES_MM.map((p) => p.path).join()) {
  throw new Error('prerender: PAGES and PAGES_MM routes differ');
}

const templatePath = path.join(dist, 'index.html');
if (!existsSync(templatePath)) {
  throw new Error('prerender: dist/index.html missing — run `vite build` first');
}
const template = await readFile(templatePath, 'utf8');

let totalBytes = 0;
const written = [];
for (const [lang, pages] of [['en', PAGES], ['mm', PAGES_MM]]) {
  for (const page of pages) {
    const html = renderPage(template, page, pages, lang);
    const route = localizePath(page.path, lang);
    const outFile =
      route === '/' ? templatePath : path.join(dist, route.slice(1), 'index.html');
    await mkdir(path.dirname(outFile), { recursive: true });
    await writeFile(outFile, html);
    totalBytes += Buffer.byteLength(html);
    written.push({ route, bytes: Buffer.byteLength(html) });
  }
}

const sitemapUrls = PAGES.flatMap((page) =>
  ['en', 'mm'].map((lang) => {
    const loc = `${SITE_URL}${localizePath(page.path, lang)}`;
    const en = `${SITE_URL}${localizePath(page.path, 'en')}`;
    const mm = `${SITE_URL}${localizePath(page.path, 'mm')}`;
    return `  <url><loc>${escapeHtml(loc)}</loc><xhtml:link rel="alternate" hreflang="en" href="${escapeHtml(en)}"/><xhtml:link rel="alternate" hreflang="my" href="${escapeHtml(mm)}"/><xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(en)}"/></url>`;
  }),
);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${sitemapUrls.join('\n')}\n</urlset>\n`;
await writeFile(path.join(dist, 'sitemap.xml'), sitemap);
await writeFile(
  path.join(dist, 'robots.txt'),
  `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`,
);

console.log(
  `prerender: ${written.length} static pages (${PAGES.length} EN + ${PAGES_MM.length} MM), ` +
    `${(totalBytes / 1024).toFixed(1)} KiB HTML total, sitemap.xml (${sitemapUrls.length} URLs) + robots.txt`,
);
for (const { route, bytes } of written) {
  console.log(`  ${route}  ${(bytes / 1024).toFixed(1)} KiB`);
}
