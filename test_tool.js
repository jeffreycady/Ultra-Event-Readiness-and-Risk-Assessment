#!/usr/bin/env node
function plainScripts(src) {
  // Plain <script> blocks (no attributes), found with string search rather than a regex.
  const out = [];
  let pos = 0;
  for (;;) {
    const open = src.indexOf('<script>', pos);
    if (open === -1) break;
    const bodyStart = open + '<script>'.length;
    const closeStart = src.toLowerCase().indexOf('</script', bodyStart);
    if (closeStart === -1) break;
    const closeEnd = src.indexOf('>', closeStart) + 1;
    out.push([src.slice(open, closeEnd), src.slice(bodyStart, closeStart)]);
    pos = closeEnd;
  }
  return out;
}
/**
 * test_tool.js — automated regression suite for index.html (the whole tool)
 *
 * Usage: node test_tool.js <path-to-index.html> <path-to-theme.css> <path-to-theme.js>
 * Exits 0 if everything passes, 1 otherwise (with details on what failed).
 *
 * This packages the tests that were run by hand throughout this project's
 * development into one reusable script, so CI can run the same checks
 * automatically before any rebuilt tool is committed.
 *
 * Requires: jsdom, jspdf, pdf-parse (npm install jsdom jspdf@4.2.1 pdf-parse)
 */
const fs = require('fs');
const path = require('path');

const [, , htmlPath, cssPath, jsPath] = process.argv;
if (!htmlPath || !cssPath || !jsPath) {
  console.error('Usage: node test_tool.js <index.html> <theme.css> <theme.js>');
  process.exit(1);
}

const { JSDOM, VirtualConsole } = require('jsdom');

let failures = [];
function check(label, condition) {
  if (condition) {
    console.log('  \u2713', label);
  } else {
    console.log('  \u2717', label, '  <-- FAILED');
    failures.push(label);
  }
}

function loadDom(rawHtml) {
  let html = rawHtml.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '');
  const themeCss = fs.readFileSync(cssPath, 'utf8');
  const themeJs = fs.readFileSync(jsPath, 'utf8');
  html = html.replace('<link rel="stylesheet" href="theme.css">', '<style>' + themeCss + '</style>');
  html = html.replace('<script src="theme.js"></script>', '<script>' + themeJs + '</script>');
  const vc = new VirtualConsole();
  const jsErrors = [];
  vc.on('jsdomError', e => {
    if (!String(e.message).includes('Not implemented')) jsErrors.push(e.message);
  });
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc });
  return { dom, jsErrors };
}

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

// Answers everything with the best option (must score 0) or the worst one (must score 100), for one event type.
async function runBoundary(rawHtml, radioValue, checkBox, strategy) {
  const { dom, jsErrors } = loadDom(rawHtml);
  const win = dom.window, doc = win.document;
  await wait(150);
  if (radioValue !== 'ultra') {
    const radio = doc.querySelector(`input[name=eventType][value=${radioValue}]`);
    radio.checked = true;
    radio.dispatchEvent(new win.Event('change', { bubbles: true }));
    await wait(20);
  }
  if (checkBox) {
    const box = doc.getElementById('firstEventToggle');
    box.checked = true;
    box.dispatchEvent(new win.Event('change', { bubbles: true }));
    await wait(20);
  }
  doc.getElementById('startBtn').click();
  await wait(20);
  for (let step = 0; step < 10; step++) {
    const opts = doc.querySelectorAll('.opt input[type=radio]');
    if (strategy === 'best') {
      const seen = new Set();
      opts.forEach(inp => {
        if (inp.value === '0' && !seen.has(inp.name)) {
          inp.checked = true;
          inp.dispatchEvent(new win.Event('change', { bubbles: true }));
          seen.add(inp.name);
        }
      });
    } else {
      const byName = {};
      opts.forEach(inp => { (byName[inp.name] = byName[inp.name] || []).push(inp); });
      Object.values(byName).forEach(group => {
        const lastLabel = group[group.length - 1].closest('.opt').textContent;
        const isNA = lastLabel.includes('Not applicable');
        const target = isNA ? group[group.length - 2] : group[group.length - 1];
        target.checked = true;
        target.dispatchEvent(new win.Event('change', { bubbles: true }));
      });
    }
    await wait(6);
    doc.getElementById('nextBtn').click();
    await wait(6);
  }
  const score = win.eval('overallScore()');
  const expected = strategy === 'best' ? 0 : 100;
  return { score, expected, jsErrors };
}

// Makes a real PDF and looks inside it. The scripts from the CDN are swapped for local copies, since tests run offline.
async function runPdfSmokeTest(rawHtml, url, inspect, before) {
  const jsPdfSrc = fs.readFileSync(
    require.resolve('jspdf/dist/jspdf.umd.min.js'), 'utf8'
  );
  let html = rawHtml.replace(
    /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jspdf\/[^"]*"><\/script\b[^>]*>/,
    ''
  );
  html = html.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '');
  const themeCss = fs.readFileSync(cssPath, 'utf8');
  const themeJs = fs.readFileSync(jsPath, 'utf8');
  html = html.replace('<link rel="stylesheet" href="theme.css">', '<style>' + themeCss + '</style>');
  html = html.replace('<script src="theme.js"></script>', '<script>' + themeJs + '</script>');
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(html, Object.assign({ runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc }, url ? { url } : {}));
  const win = dom.window, doc = win.document;
  win.eval(jsPdfSrc);
  let capturedBlob = null;
  win.URL.createObjectURL = b => { capturedBlob = b; return 'blob:mock'; };
  win.URL.revokeObjectURL = () => {};
  await wait(150);
  doc.getElementById('startBtn').click();
  await wait(20);
  for (let step = 0; step < 10; step++) {
    const opts = doc.querySelectorAll('.opt input[type=radio]');
    const seen = new Set();
    opts.forEach(inp => {
      if (inp.value === '0' && !seen.has(inp.name)) {
        inp.checked = true;
        inp.dispatchEvent(new win.Event('change', { bubbles: true }));
        seen.add(inp.name);
      }
    });
    await wait(6);
    doc.getElementById('nextBtn').click();
    await wait(6);
  }
  if (before) { before(win); await wait(20); }
  if (inspect) inspect(doc);
  doc.getElementById('exportPdfBtn').click();
  await wait(90);
  if (!capturedBlob) return false;
  const buf = Buffer.from(await capturedBlob.arrayBuffer());
  if (before) return buf.toString('latin1');
  return buf.slice(0, 5).toString() === '%PDF-' && buf.length > 1000;
}

async function main() {
  const rawHtml = fs.readFileSync(htmlPath, 'utf8');

  console.log('Syntax check:');
  try {
    const inline = plainScripts(rawHtml);
    new Function(inline[inline.length - 1][1]);
    check('Inline script parses as valid JavaScript', true);
  } catch (e) {
    check('Inline script parses as valid JavaScript (' + e.message + ')', false);
    // No point continuing if the file doesn't even parse.
    printSummaryAndExit();
    return;
  }

  console.log('Scoring boundaries (all four event types, best and worst case):');
  const combos = [
    ['ultra', false, 'best'], ['ultra', false, 'worst'],
    ['mountaineering', true, 'best'], ['mountaineering', true, 'worst'],
    ['skimo', true, 'best'], ['skimo', true, 'worst'],
    ['hike', true, 'best'], ['hike', true, 'worst'],
  ];
  for (const [eventType, checkBox, strategy] of combos) {
    const { score, expected, jsErrors } = await runBoundary(rawHtml, eventType, checkBox, strategy);
    const label = `${eventType}${checkBox ? '+firstEvent' : ''} ${strategy}-case = ${score} (expected ${expected})`;
    check(label, score === expected);
    if (jsErrors.length) {
      check(`${eventType} ${strategy}-case: no JS errors (found: ${jsErrors.join('; ')})`, false);
    }
  }

  console.log('PDF export smoke test:');
  try {
    const ok = await runPdfSmokeTest(rawHtml);
    check('PDF export produces a valid, non-trivial PDF', ok);
  } catch (e) {
    check('PDF export produces a valid, non-trivial PDF (threw: ' + e.message + ')', false);
  }

  console.log('Serious answer warning:');
  try {
    // The least each event type must warn about. If a trigger is lost from the CSV, or its answer no longer matches,
    // these numbers fall and the build stops. Raise them when you add one.
    const LEAST = {
      ultra: { medical: 8, safety: 2, environment: 2, gear: 1 }, hike: { medical: 8, safety: 2, environment: 2, gear: 1, terrain: 1 },
      mountaineering: { medical: 8, safety: 2, environment: 2, gear: 5, terrain: 2, training: 1 }, skimo: { medical: 8, safety: 2, environment: 2, gear: 2, terrain: 2 }
    };
    for (const [type, least] of Object.entries(LEAST)) {
      const { dom, jsErrors } = loadDom(rawHtml);
      await wait(60);
      const win = dom.window, doc = win.document;
      // First-event questions are on, so theirs are covered too.
      win.eval(`state.eventType=${JSON.stringify(type)}; state.isFirstEvent=true; state.phase='build';
        state.answers=CATEGORIES.map((c,i)=>getQuestions(i).map(()=>0)); state.screen='results'; render(false);`);
      const cleanOverall = win.eval('overallScore()');
      check(`${type}: no warning when nothing serious was answered`, !doc.querySelector('.serious-box') && cleanOverall === 0);
      const triggers = JSON.parse(win.eval(`JSON.stringify(CATEGORIES.flatMap((c,ci)=>getQuestions(ci).flatMap((q,qi)=>(q.serious||[]).map(o=>({ci,qi,o,id:c.id,name:c.name,q:q.q,answer:q.opts[o],step:q.seriousStep,na:q.naIndex})))))`));
      const got = {};
      triggers.forEach(t => { (got[t.id] = got[t.id] || new Set()).add(t.qi); });
      check(`${type}: every question that must warn still does`, Object.entries(least).every(([id, n]) => got[id] && got[id].size >= n));
      check(`${type}: each trigger is a real answer with a first step`, triggers.every(t => t.answer && t.step && t.o > 0 && t.o !== t.na));
      let shown = true, offTrack = true, sameScore = true, cards = true;
      for (const t of triggers) {
        win.eval(`state.answers=CATEGORIES.map((c,i)=>getQuestions(i).map(()=>0)); state.answers[${t.ci}][${t.qi}]=${t.o}; render(false);`);
        const box = doc.querySelector('.serious-box'), score = doc.querySelector('.score-num');
        const says = !!box && [t.q, t.answer, t.step].every(x => box.textContent.includes(x));
        if (!says || !(box.compareDocumentPosition(score) & win.Node.DOCUMENT_POSITION_FOLLOWING)) { shown = false; console.log('    not shown: ' + t.answer); }
        const strip = doc.querySelector('.on-track-strip');
        if (strip && strip.textContent.includes(t.name)) offTrack = false;
        const first = doc.querySelector('.priority-card');
        if (!first || !first.textContent.includes(t.name) || !first.textContent.includes('Serious answer')) cards = false;
        // The scoring rule itself, worked out here: a warning must never change a score.
        const expected = win.eval(`(()=>{ const qs=getQuestions(${t.ci}), q=qs[${t.qi}]; const max=q.naIndex!==undefined?q.naIndex-1:q.opts.length-1;
          return Math.round(${t.o}/max/qs.filter(x=>!x.info).length*100); })()`);
        if (win.eval(`categoryScore(${t.ci})`) !== expected) sameScore = false;
      }
      check(`${type}: each serious answer shows above the score, with what to do first`, shown);
      check(`${type}: a checkpoint with a serious answer is never "On track"`, offTrack);
      check(`${type}: that checkpoint comes first in the remediation plan`, cards);
      check(`${type}: scores are the same as before`, sameScore);
      // Risky answers inside low scores: each marked question must show when it's the only poor answer, and none without one.
      win.eval(`state.answers=CATEGORIES.map((c,i)=>getQuestions(i).map(()=>0)); render(false);`);
      check(`${type}: no list of risky answers when there are none`, !doc.querySelector('.hidden-strip') && doc.querySelector('.tier-pill').textContent.includes('Low'));
      const watched = JSON.parse(win.eval(`JSON.stringify(CATEGORIES.flatMap((c,ci)=>getQuestions(ci).flatMap((q,qi)=>{ if(!q.watch) return [];
        const max=(q.naIndex!==undefined?q.naIndex:q.opts.length)-1, o=Math.ceil(max/2); return (q.serious||[]).includes(o) ? [] : [{ci,qi,o,answer:q.opts[o]}]; })))`));
      let listed = watched.length >= 10;
      for (const t of watched) {
        win.eval(`state.answers=CATEGORIES.map((c,i)=>getQuestions(i).map(()=>0)); state.answers[${t.ci}][${t.qi}]=${t.o}; render(false);`);
        const box = doc.querySelector('.hidden-strip');
        if (!box || !box.textContent.includes(t.answer)) { listed = false; console.log('    not listed: ' + t.answer); }
      }
      check(`${type}: a risky answer inside a low score is listed`, listed);
      check(`${type}: no JS errors (${jsErrors.join('; ')})`, !jsErrors.length);
      if (type === 'ultra') {
        const ins = win.eval(`(()=>{ const a=getLiveAssessmentData(); const old=Object.assign({},a); delete old.sa;
          const g=(x,y)=>{ const h=harmonizeForCompare(x,y); return generateInsights(h.before,h.after); };
          return JSON.stringify({now:g(old,a), then:g(a,old)}); })()`);
        const { now, then } = JSON.parse(ins);
        check('Compare names a serious answer in the latest report, and reads older reports without one',
          now.insights[0].startsWith('Deal with this first') && now.stillWeak.length === 1 && !then.insights.some(i => i.startsWith('Deal with')));
      }
      win.close();
    }
    const pdfText = await runPdfSmokeTest(rawHtml, null, null, w => w.eval("state.answers[CATEGORIES.findIndex(c=>c.id==='medical')][0]=2; render(false);"));
    check('The PDF carries the warning', !!pdfText && pdfText.includes('Deal with this first') && pdfText.includes('Talk to a doctor about your plans'));
    const cleanPdf = await runPdfSmokeTest(rawHtml, null, null, () => {});
    check('A PDF with nothing serious carries none', !!cleanPdf && !cleanPdf.includes('Deal with this first'));
  } catch (e) {
    check('Serious answer checks (threw: ' + e.message + ')', false);
  }

  console.log('Coach registry and partner branding:');
  try {
    const { dom: rd } = loadDom(rawHtml);
    await wait(100);
    const reg = rd.window.eval('JSON.stringify(COACH_REGISTRY)');
    const defSlug = rd.window.eval('DEFAULT_COACH_SLUG');
    const registry = JSON.parse(reg);
    check('Default coach exists in the registry', !!registry[defSlug]);
    let regOk = true; const regProblems = [];
    for (const [slug, c] of Object.entries(registry)) {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) { regOk = false; regProblems.push(slug + ': bad slug'); }
      if (!c.name || !/^https:\/\//.test(c.url || '')) { regOk = false; regProblems.push(slug + ': needs name and https url'); }
      if (!c.blurb) { regOk = false; regProblems.push(slug + ': needs blurb'); }
      if (c.logo) {
        if (!/^partners\/[a-z0-9-]+\.(png|svg|webp|jpe?g)$/.test(c.logo)) { regOk = false; regProblems.push(slug + ': logo must be partners/<name>.<png|svg|webp|jpg>'); }
        else if (!fs.existsSync(path.join(path.dirname(htmlPath), c.logo))) { regOk = false; regProblems.push(slug + ': logo file missing: ' + c.logo); }
        else if (fs.statSync(path.join(path.dirname(htmlPath), c.logo)).size > 300 * 1024) { regOk = false; regProblems.push(slug + ': logo over 300 KB'); }
      }
    }
    if (regProblems.length) console.log('    ' + regProblems.join('\n    '));
    check('Every registry entry is valid (slug, https url, blurb, logo file present and under 300 KB)', regOk);
    const noProto = ['constructor', '__proto__', 'toString'].every(sl => {
      const { dom: d2 } = loadDom(rawHtml);
      return d2.window.eval(`hasCoach(${JSON.stringify(sl)})`) === false;
    });
    check('Prototype names such as "constructor" are not treated as partners', noProto);

    const withPartner = rawHtml
      .replace("  // Example of a licensed coach", "  testpartner:{isCreator:false,name:'Test <b>Coach</b>',url:'https://example.com',logo:'https://evil.example/x.png',blurb:'Shared by a test coach.'},\n  // Example of a licensed coach")
      .replace("let's talk.\"\n  }\n", "let's talk.\"\n  },\n");
    check('Test partner injected for the partner checks', withPartner.includes('testpartner:'));
    let seenHero = false, seenResults = false;
    const ok = await runPdfSmokeTest(withPartner, 'https://uera.jcady.org/?coach=testpartner', doc => {
      const card = doc.querySelector('.coach-top');
      seenResults = !!card && card.textContent.includes('Shared by a test coach.') && !doc.querySelector('.coach-top img');
    });
    check('Results page shows the partner card at the top; an outside logo URL is ignored', seenResults);
    check('PDF still builds with a partner coach (header band, no logo file)', ok);
    const { dom: hd } = loadDom(withPartner);
    await wait(100);
    const hdoc = hd.window.document;
    // load hero with the partner via a fresh DOM that has the query string
    const vc2 = new VirtualConsole(); vc2.on('jsdomError', () => {});
    let h2 = withPartner.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '')
      .replace('<link rel="stylesheet" href="theme.css">', '<style>' + fs.readFileSync(cssPath, 'utf8') + '</style>')
      .replace('<script src="theme.js"></script>', '<script>' + fs.readFileSync(jsPath, 'utf8') + '</script>');
    const d3 = new JSDOM(h2, { url: 'https://uera.jcady.org/?coach=testpartner', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc2 });
    await wait(150);
    const bar = d3.window.document.querySelector('.partner-bar');
    seenHero = !!bar && bar.textContent.includes('Shared by Test <b>Coach</b>') && !bar.querySelector('b') && !!bar.querySelector('a[href*="partners.html"]');
    check('Start page shows "Shared by <partner>" with the name escaped and a Coach? link', seenHero);
    const bar0 = hdoc.querySelector('.partner-bar');
    check('Default start page shows the creator line and the Coach? link', !!bar0 && bar0.textContent.includes('Built by') && !!bar0.querySelector('a[href*="partners.html"]'));

    // partners/partners.json: the shared partner list, validated from disk
    const pjPath = path.join(path.dirname(htmlPath), 'partners', 'partners.json');
    let pjOk = true; const pjProblems = [];
    if (!fs.existsSync(pjPath)) { pjOk = false; pjProblems.push('partners/partners.json is missing'); }
    else {
      let pj = null;
      try { pj = JSON.parse(fs.readFileSync(pjPath, 'utf8')); } catch (e) { pjOk = false; pjProblems.push('invalid JSON: ' + e.message); }
      if (pj) {
        if (!pj.partners || typeof pj.partners !== 'object') { pjOk = false; pjProblems.push('needs a "partners" object'); }
        else for (const [slug, c] of Object.entries(pj.partners)) {
          if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) { pjOk = false; pjProblems.push(slug + ': bad slug'); }
          if (slug === defSlug) { pjOk = false; pjProblems.push(slug + ': cannot reuse the default coach slug'); }
          if (!c.name || !/^https:\/\//.test(c.url || '') || !c.blurb) { pjOk = false; pjProblems.push(slug + ': needs name, https url and blurb'); }
          if (c.logo) {
            if (!/^partners\/[a-z0-9-]+\.(png|svg|webp|jpe?g)$/.test(c.logo)) { pjOk = false; pjProblems.push(slug + ': bad logo path'); }
            else if (!fs.existsSync(path.join(path.dirname(htmlPath), c.logo))) { pjOk = false; pjProblems.push(slug + ': logo file missing'); }
            else if (fs.statSync(path.join(path.dirname(htmlPath), c.logo)).size > 300 * 1024) { pjOk = false; pjProblems.push(slug + ': logo over 300 KB'); }
          }
          if (c.listed !== undefined && typeof c.listed !== 'boolean') { pjOk = false; pjProblems.push(slug + ': listed must be true or false'); }
        }
      }
    }
    if (pjProblems.length) console.log('    ' + pjProblems.join('\n    '));
    check('partners/partners.json is valid (slugs, https urls, blurbs, logo files)', pjOk);

    // Runtime loading of the partner list (fetch stubbed): good entry applied, bad ones skipped
    const fixture = JSON.parse('{"partners":{"__proto__":{"name":"Proto","url":"https://proto.example","blurb":"x"}}}');
    Object.assign(fixture.partners, {
      good: { name: 'Good Coach', url: 'https://good.example', blurb: 'Hello from Good Coach.' },
      plainhttp: { name: 'Plain', url: 'http://plain.example', blurb: 'x' },
      evillogo: { name: 'Evil Logo', url: 'https://evil.example', blurb: 'x', logo: 'https://evil.example/a.png' }
    });
    async function loadWith(query) {
      const vc3 = new VirtualConsole(); vc3.on('jsdomError', () => {});
      const h3 = rawHtml.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '')
        .replace('<link rel="stylesheet" href="theme.css">', '<style>' + fs.readFileSync(cssPath, 'utf8') + '</style>')
        .replace('<script src="theme.js"></script>', '<script>' + fs.readFileSync(jsPath, 'utf8') + '</script>');
      const d = new JSDOM(h3, { url: 'https://uera.jcady.org/' + query, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc3,
        beforeParse(w) { w.fetch = async () => ({ ok: true, json: async () => fixture }); } });
      await wait(250);
      return d;
    }
    const dGood = await loadWith('?coach=good');
    const barGood = dGood.window.document.querySelector('.partner-bar');
    check('Partner list is loaded at start-up and the partner is shown on the start page', !!barGood && barGood.textContent.includes('Shared by Good Coach'));
    const dBad = await loadWith('?coach=plainhttp');
    check('Entries with a non-https URL are ignored (falls back to the default coach)', dBad.window.document.querySelector('.partner-bar').textContent.includes('Built by'));
    const dEvil = await loadWith('?coach=evillogo');
    const eb = dEvil.window.document.querySelector('.partner-bar');
    check('A partner with an outside logo URL still loads, but without the logo', eb.textContent.includes('Shared by Evil Logo') && !eb.querySelector('img'));
    const dProto = await loadWith('?coach=__proto__');
    check('A "__proto__" key in the partner list is rejected', dProto.window.document.querySelector('.partner-bar').textContent.includes('Built by'));
  } catch (e) {
    check('Partner branding checks (threw: ' + e.message + ')', false);
  }

  // Links that fill in the event name and date: #event=...&date=...
  console.log('\nRace links (#event and #date)');
  try {
    const open = async (tail, act) => {
      const vc4 = new VirtualConsole(); const errs = [];
      vc4.on('jsdomError', e => { if (!String(e.message).includes('Not implemented')) errs.push(e.message); });
      const h4 = rawHtml.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '')
        .replace('<link rel="stylesheet" href="theme.css">', '')
        .replace('<script src="theme.js"></script>', '<script>' + fs.readFileSync(jsPath, 'utf8') + '</script>');
      const d = new JSDOM(h4, { url: 'https://uera.jcady.org/' + tail, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc4 });
      await wait(60);
      const doc = d.window.document;
      if (act) act(d.window, doc);
      const out = {
        name: doc.getElementById('eventName') && doc.getElementById('eventName').value,
        date: doc.getElementById('eventDate') && doc.getElementById('eventDate').value,
        phase: d.window.eval('state.phase'), type: d.window.eval('state.eventType'),
        injected: !!doc.querySelector('#app .hero-meta img, #app .hero-meta script, #app .hero-meta b'), errs
      };
      d.window.close();
      return out;
    };
    const enc = encodeURIComponent;
    const day = n => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };
    const far = day(90), near = day(10);

    const plain = await open('');
    check('With no link details the start page is empty as before', plain.name === '' && plain.date === '' && plain.phase === 'taper' && !plain.errs.length);
    const a = await open('#event=' + enc('Déjà Vu 50K') + '&date=' + far);
    check('Name and date are filled in, accents kept, build phase set', a.name === 'Déjà Vu 50K' && a.date === far && a.phase === 'build' && a.type === 'ultra' && !a.errs.length);
    const b = await open('#event=' + enc("C&O Canal 100 Mile + O'Brien #1 100%") + '&date=' + near);
    check('Ampersand, plus, apostrophe, hash and percent survive; near date sets the taper phase', b.name === "C&O Canal 100 Mile + O'Brien #1 100%" && b.date === near && b.phase === 'taper');
    const c = await open('?coach=jeff#event=Test&date=' + far);
    check('Works beside ?coach=', c.name === 'Test' && c.date === far);
    const only = await open('#event=Test'), onlyD = await open('#date=' + far);
    check('Either one can be missing', only.name === 'Test' && only.date === '' && only.phase === 'taper' && onlyD.name === '' && onlyD.date === far);
    const evil = '"><img src=x onerror=alert(1)><script>alert(1)<\/script><b>x</b>';
    const x = await open('#event=' + enc(evil) + '&date=' + far);
    check('Markup in the name stays plain text', x.name === evil && !x.injected && !x.errs.length);
    const long = await open('#event=' + enc('é'.repeat(5000)));
    check('A very long name is capped at 120 characters', Array.from(long.name).length === 120);
    const ctl = await open('#event=' + enc('  Big\u0000\n\t\u202e  Race \u200b '));
    check('Control and invisible characters are removed', ctl.name === 'Big Race');
    let badDates = true;
    for (const v of ['2027-02-30', '2027-13-01', '27-01-01', '2027-1-1', '2027-01-01"onfocus="x', '1999-01-01', 'tomorrow', '']) {
      const r = await open('#event=Test&date=' + enc(v));
      if (r.date !== '' || r.phase !== 'taper' || r.name !== 'Test' || r.errs.length) { badDates = false; console.log('    bad date accepted: ' + v); }
    }
    check('Dates that are not real days are ignored', badDates);
    const odd = await open('#%E0%A4%A&event=%&date=%zz');
    check('A broken link still opens the page', odd.name !== null && odd.date === '' && !odd.errs.length);
    const kept = await open('#event=Linked&date=' + far, (w) => { w.eval("state.eventName='Mine'; state.eventDate='2027-01-02'; prefillFromLink(); render(false);"); });
    check('Something already entered is not replaced', kept.name === 'Mine' && kept.date === '2027-01-02');
    let fbUrl = '';
    await open('?coach=jeff#event=Secret', (w, doc) => { doc.getElementById('feedbackBtn').click(); fbUrl = doc.getElementById('fb-ctx-url').value; });
    check('The feedback form does not carry the race name', fbUrl === 'https://uera.jcady.org/?coach=jeff');
  } catch (e) {
    check('Race link checks (threw: ' + e.message + ')', false);
  }

  // The race list from races.jcady.org (fetch stubbed): the search, what a picked race fills in, and what it must leave alone
  console.log('\nRace search');
  try {
    const next = new Date().getFullYear() + 1, day = `${next}-04-24`;
    const list = { made: '2026-01-01', states: { UT: 'Utah' }, races: {
      id: ['full-50k', 'blank-100', 'long-100k', 'yard', 'BAD ID', 'over'], name: ['Full 50K', 'Blank 100 Mile', 'Déjà Long 100 km', 'The Yard', 'Bad', 'Over 50K'],
      date: [day, day, day, day, day, '2020-01-01'], end: [null, null, `${next}-04-25`, null, null, null], place: ['Moab, UT', 'Moab, UT', '<img src=x onerror=window.pwned=1>', null, null, null],
      miles: [31, 100, 62, null, 5, 5], length: [null, null, null, '4.17 mi loop, every hour, last one standing', null, null], climb: [6200, null, 18700, null, 1, 1], rate: [200, null, 302, 34, 1, 1],
      start: ['6:00 AM', null, '6:00 AM', null, null, null], cutoff: ['10:00', null, '34:00', null, null, null], hours: [10, null, 34, null, null, null],
      aid: [['Aid station', null, 1, [['River', 12, '10:30 AM']]], null, null, null, null, null] } };
    const load = async (tail, body) => {
      const vc5 = new VirtualConsole(), errs = [], asked = [];
      vc5.on('jsdomError', e => { if (!String(e.message).includes('Not implemented')) errs.push(e.message); });
      const h5 = rawHtml.replace(/<script type="module">[\s\S]*?<\/script\b[^>]*>/, '').replace('<link rel="stylesheet" href="theme.css">', '')
        .replace('<script src="theme.js"></script>', '<script>' + fs.readFileSync(jsPath, 'utf8') + '</script>');
      const d = new JSDOM(h5, { url: 'https://uera.jcady.org/' + tail, runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc5,
        beforeParse(w) { w.fetch = async u => { asked.push(String(u)); if (!body) throw new Error('offline'); return { ok: true, json: async () => body }; }; } });
      await wait(60);
      const w = d.window, doc = w.document, box = () => doc.getElementById('eventName');
      const type = async t => { box().focus(); box().value = t; box().dispatchEvent(new w.Event('input', { bubbles: true })); await wait(20); return [...doc.querySelectorAll('#raceResults li .n')].map(x => x.textContent); };
      const pick = async t => { await type(t); const li = doc.querySelector('#raceResults li'); li.dispatchEvent(new w.Event('click', { bubbles: true })); await wait(10); };
      // The answer and note of the question that starts with these words, on the checkpoint with this id.
      const see = (cat, start) => JSON.parse(w.eval(`(()=>{const ci=CATEGORIES.findIndex(c=>c.id===${JSON.stringify(cat)}); const qi=getQuestions(ci).findIndex(q=>q.q.startsWith(${JSON.stringify(start)})); return JSON.stringify({found:qi>=0, a:state.answers[ci][qi], opt:getQuestions(ci)[qi]?.opts[state.answers[ci][qi]]??null, note:qi>=0?raceNoteHTML(ci,qi,getQuestions(ci)[qi]):''});})()`));
      return { w, doc, box, type, pick, see, asked, errs, start: async () => { doc.getElementById('startBtn').click(); await wait(10); }, filled: () => w.eval('state.answers.flat().filter(a=>a!==null).length') };
    };
    const CLIMB = 'Roughly how much elevation gain/loss', SHELTER = 'If your event spans multiple days or nights';

    const s = await load('', list);
    check('The race list is not loaded until the event box is used', !s.asked.some(u => u.includes('uera.json')));
    check('Search finds a race by name, state and month, whatever the accents or way to write km', (await s.type('full')).join() === 'Full 50K' && (await s.type('utah april 100 mile')).join() === 'Blank 100 Mile' && (await s.type('deja 100k')).join() === 'Déjà Long 100 km');
    check('Past races and broken rows are left out', (await s.type('over')).length === 0 && (await s.type('bad')).length === 0);
    await s.pick('full 50k');
    check('Picking a race fills in its name, date and phase', s.box().value === 'Full 50K' && s.doc.getElementById('eventDate').value === day && !!s.doc.getElementById('raceCard'));
    await s.start();
    const c1 = s.see('terrain', CLIMB), sh1 = s.see('gear', SHELTER);
    check('The climb question is answered from the listing and marked', c1.a === 2 && /Filled in from the race listing/.test(c1.note));
    check('A race that ends the same day counts as single-day', /^Not applicable/.test(sh1.opt || ''));
    check('Nothing else is answered for the runner', s.filled() === 2);
    check('Cutoffs are shown beside the checkpoint question', /10 hours/.test(s.see('logistics', 'How familiar are you with the checkpoints').note) && /River/.test(s.see('logistics', 'How familiar are you with the checkpoints').note));
    // Every question the listing bears on must still be found by its first words, in one of the two phases or with the first-event questions.
    const lost = JSON.parse(s.w.eval(`JSON.stringify(RACE_QUESTIONS.filter(x=>{const c=CATEGORIES.find(c=>c.id===x.cat); return !c || !JSON.stringify(c, (k,v)=>v && v.q && x.q.test(v.q) ? {hit:'@@'} : v).includes('@@');}).map(x=>String(x.q)))`));
    if (lost.length) console.log('    reworded in the CSV, update RACE_QUESTIONS in index.html: ' + lost.join(', '));
    check('Every question in RACE_QUESTIONS is still in the CSV', lost.length === 0);
    const rate = r => s.w.eval(`climbAnswer({rate:${r}}, getQuestions(0).find(q=>q.q.startsWith(${JSON.stringify(CLIMB)})))`);
    check('Climb per mile lands in the right option at every limit', [49, 50, 150, 151, 300, 301].map(rate).join() === '0,1,1,2,2,3' && rate(null) === null);
    check('A reworded option is never answered', s.w.eval('climbAnswer({rate:100}, {opts:["a","b","c","d"]})') === null);

    const b = await load('', list); await b.pick('blank'); await b.start();
    check('A blank climb leaves the question empty and says so', b.see('terrain', CLIMB).a === null && /isn\u2019t listed/.test(b.see('terrain', CLIMB).note) && b.filled() === 0);
    const l = await load('', list); await l.pick('deja'); const kept = !l.w.pwned && !l.doc.querySelector('#raceCard img'); await l.start();
    check('A race over two days leaves the shelter question to the runner', l.see('terrain', CLIMB).a === 3 && l.see('gear', SHELTER).a === null);
    check('Markup in the list stays plain text', kept && !l.errs.length);
    const h = await load('', list); await h.pick('full 50k'); h.doc.querySelector('input[value=hike]').click(); await wait(10); await h.start();
    check('Another kind of event gets nothing from the listing', h.filled() === 0);
    const n = await load('', list); await n.pick('full 50k'); await n.type('My own run'); await n.start();
    check('Another name drops the race', n.filled() === 0 && n.w.eval('state.eventName') === 'My own run');
    const off = await load('', null); await off.type('full'); await off.type('Full 50K'); await off.start();
    check('Without the list the page works as before', off.w.eval('state.eventName') === 'Full 50K' && off.filled() === 0 && !off.errs.length);
    const link = await load('#event=Full%2050K&date=' + day + '&race=full-50k', list), gone = await load('#event=Gone&date=' + day + '&race=gone', list);
    check('A race page link brings the course facts, an unknown race only its name and date', !!link.doc.getElementById('raceCard') && !gone.doc.getElementById('raceCard') && gone.box().value === 'Gone' && !gone.errs.length);
  } catch (e) {
    check('Race search checks (threw: ' + e.message + ')', false);
  }

  printSummaryAndExit();
}

function printSummaryAndExit() {
  console.log();
  if (failures.length === 0) {
    console.log('ALL CHECKS PASSED');
    process.exit(0);
  } else {
    console.log(`${failures.length} CHECK(S) FAILED:`);
    failures.forEach(f => console.log('  -', f));
    process.exit(1);
  }
}

main().catch(e => {
  console.error('TEST RUNNER CRASHED:', e.stack);
  process.exit(1);
});
