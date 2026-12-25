
;(() => {
  const log = (m) => { box.textContent += '\nAUTO ' + m; };
  for (const k of ['warn', 'error']) { const o = console[k]; console[k] = (...a) => { log(k + ' ' + a.map(String).join(' ').slice(0, 300)); o(...a); }; }
  addEventListener('error', (e) => log('page error ' + e.message));
  const pdfs = [], real = URL.createObjectURL;
  URL.createObjectURL = (b) => { log('blob ' + b.type + ' ' + b.size); if (/pdf/.test(b.type)) pdfs.push(b); return real.call(URL, b); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  if (!new URLSearchParams(location.search).has('autotest')) return;
  addEventListener('load', async () => { try {
    await wait(1500);
    const t = document.createElement('div'); t.innerHTML = '<img src="/no-such.png" onerror="this.remove()">'; document.body.append(t);
    $('#startBtn').click();
    let answered = 0;
    for (let s = 0; s < 10; s++) {
      const n = document.querySelectorAll('.question').length;
      for (let q = 0; q < n; q++) { const i = document.querySelector(`input[name="q${s}_${q}"][value="${(q + s) % 3}"]`); i.click(); answered++; }
      $('#nextBtn').click();
    }
    log('answered ' + answered + ', results screen ' + !!$('#exportPdfBtn'));
    $('#exportPdfBtn').click(); await wait(1500);
    log('report PDFs ' + pdfs.length + ', broken logo removed ' + !t.querySelector('img'));
    $('#compareFromResultsBtn').click(); await wait(300);
    const inp = $('input[type=file][data-slot=before]'), dt = new DataTransfer();
    dt.items.add(new File([pdfs[0]], 'before.pdf', { type: 'application/pdf' }));
    inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 40 && !$('#exportCompareBtn'); i++) await wait(250);
    log('compare ready ' + !!$('#exportCompareBtn'));
    $('#exportCompareBtn').click(); await wait(1500);
    log('PDFs in all ' + pdfs.length + ', DONE');
  } catch (e) { log('FAILED ' + e.stack); } });
})();
