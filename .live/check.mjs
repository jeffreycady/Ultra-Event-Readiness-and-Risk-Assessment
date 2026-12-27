import { chromium } from 'playwright-core'; import { mkdirSync } from 'fs'; mkdirSync('shots', { recursive: true });
let bad = 0; const ok = (n, c) => { console.log(c ? '  ok  ' : 'FAIL  ', n); if (!c) bad++; };
const b = await chromium.launch({ channel: 'chrome' });
const open = async (url) => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, timezoneId: 'America/Phoenix', acceptDownloads: true }); await c.route(/goatcounter|gc\.zgo\.at/, r => r.abort()); const p = await c.newPage(); p.log = []; p.on('pageerror', e => p.log.push(e.message)); p.on('dialog', d => { p.log.push('dialog: ' + d.message()); d.dismiss(); }); p.on('console', m => m.type() === 'error' && !/ERR_FAILED|cloudflareinsights/.test(m.text()) && p.log.push(m.text())); p.reqs = []; p.on('request', r => p.reqs.push(r.url())); await p.goto(url); return p; };
const pick = async (p, q) => { await p.tap('#eventName'); await p.fill('#eventName', q); await p.waitForSelector('#raceResults li', { timeout: 15000 }); console.log('   ', q, '->', (await p.locator('#raceResults li').allInnerTexts()).length, 'shown;', (await p.innerText('#raceResults li >> nth=0')).replace(/\n/g, ' | ')); await p.tap('#raceResults li >> nth=0'); await p.waitForSelector('#raceCard'); };
const walk = async (p, k) => { const notes = []; for (let s = 0; s < 10; s++) { notes.push(...await p.locator('.race-note').allInnerTexts()); await p.evaluate(k => { for (;;) { const q = [...document.querySelectorAll('.question')].find(x => !x.querySelector('input:checked')); if (!q) break; q.querySelectorAll('input')[k].click(); } }, k); await p.tap('#nextBtn'); await p.waitForTimeout(40); } await p.waitForSelector('#exportPdfBtn'); return notes; };
const save = async (p, btn, to) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.tap(btn)]); await d.saveAs(to); console.log('    saved', d.suggestedFilename()); return to; };

const list = await (await fetch('https://races.jcady.org/list/uera.json', { headers: { origin: 'https://uera.jcady.org' } }));
ok('race list answers, only for uera.jcady.org: ' + list.headers.get('access-control-allow-origin'), list.ok && list.headers.get('access-control-allow-origin') === 'https://uera.jcady.org');
const body = await list.text(), d = JSON.parse(body); console.log('    races', d.races.id.length, 'with climb a mile', d.races.rate.filter(x => x != null).length, 'columns', Object.keys(d.races).join(' '));
ok('no internal fields', !/for_sale|sale_note|checked_page/.test(body));
const other = await fetch('https://races.jcady.org/list/index.json', { headers: { origin: 'https://uera.jcady.org' } }); ok('other files are not opened to other sites', !other.headers.get('access-control-allow-origin'));

const p = await open('https://uera.jcady.org/'); ok('list not loaded before use', !p.reqs.some(u => u.includes('uera.json')));
await pick(p, 'cocodona 250'); ok('date filled in', await p.inputValue('#eventDate') === '2027-05-02'); await p.locator('#raceCard').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'shots/picked.png' });
await p.tap('#startBtn'); const n1 = await walk(p, 0); ok('climb filled in and marked', n1.some(t => /filled in from the race listing/i.test(t) && /154 ft a mile/.test(t))); ok('aid cutoffs shown', n1.some(t => /cutoffs \(21\)/.test(t)));
const f1 = await save(p, '#exportPdfBtn', 'one.pdf'); await p.screenshot({ path: 'shots/results.png' }); ok('no errors ' + p.log, !p.log.length);
const q = await open('https://uera.jcady.org/'); await pick(q, 'salt flats 100 mile'); const card = await q.innerText('#raceCard'); ok('blanks say Not listed', /Not listed/.test(card)); await q.tap('#startBtn');
ok('blank climb stays empty', !await q.evaluate(() => [...document.querySelectorAll('.question')].find(x => /elevation gain\/loss/.test(x.textContent)).querySelector('input:checked'))); await walk(q, 1); const f2 = await save(q, '#exportPdfBtn', 'two.pdf'); ok('no errors ' + q.log, !q.log.length);

const r = await open('https://uera.jcady.org/'); await r.tap('#compareFromHeroBtn');
await r.setInputFiles('input[data-slot=before]', f2); await r.waitForTimeout(2500); await r.setInputFiles('input[data-slot=after]', f1); await r.waitForSelector('#exportCompareBtn', { timeout: 15000 });
const cmp = await r.innerText('#app'); ok('two reports compare, both race names there', /Cocodona 250/.test(cmp) && /Salt Flats 100/.test(cmp)); await save(r, '#exportCompareBtn', 'cmp.pdf'); await r.screenshot({ path: 'shots/compare.png' }); ok('no errors ' + r.log, !r.log.length);

const s = await open('https://races.jcady.org/races/deja-vu/'); const href = await s.getAttribute('a[href*="uera.jcady.org"]', 'href'); console.log('   ', href); const u = await open(href); await u.waitForSelector('#raceCard', { timeout: 15000 }); ok('link from a race page brings the course facts', (await u.innerText('#raceCard')).includes('Déjà Vu 50K')); ok('race is not in any request', !u.reqs.some(x => /deja|d%C3%A9j/i.test(x.split('#')[0]))); ok('no errors ' + u.log, !u.log.length);
const m = await open('https://uera.jcady.org/'); await m.tap('#eventName'); await m.fill('#eventName', 'My own mountain day'); await m.fill('#eventDate', '2027-06-05'); await m.tap('#startBtn'); ok('own event by hand works', await m.isVisible('#nextBtn') && !await m.locator('.race-note').count());
await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL LIVE CHECKS PASSED'); process.exit(bad ? 1 : 0);
