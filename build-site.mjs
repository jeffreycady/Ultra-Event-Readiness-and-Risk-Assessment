#!/usr/bin/env node
/**
 * Prepares the site for Cloudflare: copies the public files into dist/ and
 * writes dist/_headers and dist/_redirects. No packages needed.
 *
 *   node build-site.mjs
 *
 * Cloudflare runs this on every push to main, then deploys dist/ (wrangler.jsonc).
 * - Only the file types below are published. Docs and scripts stay off the site.
 * - Inline scripts are allowed by their hash, worked out here from the pages
 *   themselves, so editing a page never needs a change to the security policy.
 * - The build stops if a page points at a local file that isn't published.
 *   The site then stays on its last good version.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

// ---- Settings for this site ----
const WORKER = 'uera-jcady-org';
const COUNTER = 'https://uera.goatcounter.com';
const IMG = [];
const CONNECT = [];
const EXTRA_HEADERS = { '/partners/*': { 'Access-Control-Allow-Origin': '*' } }; // the www.jcady.org home page reads the partner list

// ---- What gets published ----
const TYPES = /\.(html|css|svg|png|jpe?g|webp|ico|txt|xml|pdf|woff2?)$/;
const ALSO = new Set(['theme.js', 'partners/partners.json']);
const SKIP_DIRS = new Set(['dist', 'docs', 'node_modules']);

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir || '.', { withFileTypes: true })) {
    const p = posix.join(dir, e.name);
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); }
    else if (TYPES.test(e.name) || ALSO.has(p)) files.push(p);
  }
})('');

rmSync('dist', { recursive: true, force: true });
for (const f of files) { mkdirSync(dirname(join('dist', f)), { recursive: true }); cpSync(f, join('dist', f)); }

// ---- Read the pages ----
const sha = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const inline = new Set(), handlers = new Set(), cdn = new Set(), apis = new Set(), missing = [];
const pages = files.filter((f) => f.endsWith('.html'));
for (const page of pages) {
  const html = readFileSync(page, 'utf8').replace(/\r\n?/g, '\n');
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/i.test(attrs) && body.trim()) inline.add(sha(body));
  }
  for (const [, code] of html.matchAll(/\son[a-z]+="([^"]*)"/g)) handlers.add(sha(code));
  for (const [url] of html.matchAll(/https:\/\/cdnjs\.cloudflare\.com\/[\w./-]+/g)) cdn.add(url);
  for (const [, url] of html.matchAll(/PARTNER_API\s*=\s*'(https:\/\/[a-z0-9.-]+)'/g)) apis.add(url);
  const local = [...html.matchAll(/\b(?:href|src)="([^"#?:$]+)(?:[#?][^"]*)?"/g), ...html.matchAll(/url\('([^':#]+)'\)/g)];
  for (const [, ref] of local) {
    if (ref.startsWith('//')) continue;
    const target = posix.normalize(ref.startsWith('/') ? ref.slice(1) || 'index.html' : posix.join(posix.dirname(page), ref));
    if (!existsSync(join('dist', target))) missing.push(`${page} -> ${ref}`);
  }
}
if (missing.length) { console.error('Not published, but linked:\n  ' + missing.join('\n  ')); process.exit(1); }

// ---- Security policy ----
const policy = [
  "default-src 'self'",
  ['script-src', "'self'", ...inline, ...(handlers.size ? ["'unsafe-hashes'", ...handlers] : []), ...cdn, 'https://gc.zgo.at'].join(' '),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  ['img-src', "'self'", 'data:', 'blob:', COUNTER, ...IMG].join(' '),
  ['connect-src', "'self'", COUNTER, ...CONNECT, ...apis].join(' '),
  ['worker-src', cdn.size ? "'self' blob:" : "'self'"].join(' '),
  "form-action 'self' https://formspree.io",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

// CSP_TEST=1 is for a test copy only: the policy reports without blocking, and
// each page lists what it would have blocked in a box at the bottom.
const test = process.env.CSP_TEST === '1';
if (test) {
  writeFileSync('dist/csp-test.js', `
const box = document.createElement('pre'); box.id = 'csp-test';
box.style.cssText = 'background:#fff;color:#000;padding:8px;white-space:pre-wrap'; box.textContent = 'CSP test: ';
addEventListener('DOMContentLoaded', () => document.body.append(box));
addEventListener('securitypolicyviolation', (e) => { box.textContent += '\\n' + e.effectiveDirective + ' ' + e.blockedURI + ' ' + e.sourceFile + ':' + e.lineNumber; });
`);
  for (const p of pages) writeFileSync(join('dist', p), readFileSync(p, 'utf8').replace(/<head>/i, '<head><script src="/csp-test.js"></script>'));
}

if (test) writeFileSync('dist/csp-test.js', readFileSync('dist/csp-test.js', 'utf8') + readFileSync('cloudflare-test.mjs', 'utf8'));
const headers = {
  ['Content-Security-Policy']: policy,
  'Strict-Transport-Security': 'max-age=15552000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const block = (path, h) => `${path}\n${Object.entries(h).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`;
const out = [
  block('/*', headers),
  ...Object.entries(EXTRA_HEADERS).map(([p, h]) => block(p, h)),
  block(`https://${WORKER}.:account.workers.dev/*`, { 'X-Robots-Tag': 'noindex' }),
].join('\n');
const long = out.split('\n').find((l) => l.length > 2000);
if (long) { console.error('A header line is over the 2,000 characters Cloudflare allows.'); process.exit(1); }
writeFileSync('dist/_headers', out);

// ---- Addresses: / and the short form of each page (/framework) ----
const clean = pages.filter((p) => p !== '404.html');
writeFileSync('dist/_redirects', [
  ...clean.filter((p) => posix.basename(p) === 'index.html').map((p) => `/${p.slice(0, -10)} /${p} 200`),
  ...clean.map((p) => `/${p.slice(0, -5)} /${p} 200`),
].join('\n') + '\n');

console.log(`dist/: ${files.length} files, ${inline.size} inline scripts${test ? ', CSP TEST COPY' : ''}`);
