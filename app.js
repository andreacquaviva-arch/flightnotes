(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const S = { parsed: null, canvas: null, values: null, layout: null, word: null, settings: { pwd: '4 5 1 3 2', lastCategory: 'city', usedWords: [] } };
  try { Object.assign(S.settings, JSON.parse(localStorage.getItem('fn_settings') || '{}')); } catch (e) {}
  const saveSettings = () => { try { localStorage.setItem('fn_settings', JSON.stringify(S.settings)); } catch (e) {} };
  const status = (t, err) => { $('status').textContent = t; $('status').className = err ? 'err' : ''; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function readOfp(file) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const lines = [];
    for (let p = 1; p <= doc.numPages; p++) {
      if (p % 10 === 1) status(`Leggo l'OFP… ${p}/${doc.numPages}`);
      lines.push(...OFP.itemsToLines((await (await doc.getPage(p)).getTextContent()).items));
    }
    return OFP.parseOfp(lines);
  }

  function buildForm() {
    const fl = S.parsed.flights;
    $('flights').innerHTML = fl.map((f, i) => `<div class="fl"><b>FL${i + 1} · FR${esc(f.fr)} ${esc(f.depIata)}–${esc(f.arrIata)}</b>
      <div class="g3"><div><label>STD (UTC)</label><input id="std${i}" inputmode="numeric" maxlength="5" value="${esc(f.std || '')}"></div>
      <div><label>STA (UTC)</label><input id="sta${i}" inputmode="numeric" maxlength="5" value="${esc(f.sta || '')}"></div>
      <div><label>EPax</label><input id="epax${i}" inputmode="numeric" maxlength="3"></div></div></div>`).join('');
    $('pwd').value = S.settings.pwd;
    $('form').hidden = false;
  }

  const normT = v => { v = (v || '').trim().replace('.', ':'); if (/^\d{3,4}$/.test(v)) v = v.padStart(4, '0').replace(/(\d{2})(\d{2})/, '$1:$2'); return v; };

  async function generate() {
    try {
      S.settings.pwd = $('pwd').value; saveSettings();
      const fl = S.parsed.flights;
      const form = {
        onDutyUtc: normT($('duty').value), foName: $('fo').value.trim(), cabin: [1, 2, 3, 4].map(n => $('c' + n).value.trim()),
        firstFlightStand: $('stand').value.trim() || null,
        flights: fl.map((f, i) => ({ std: normT($('std' + i).value), sta: normT($('sta' + i).value), epax: $('epax' + i).value.trim() }))
      };
      status('Calcolo…');
      const plan = Plan.buildPlan(S.parsed, form);
      const ai = Object.assign({}, plan, { onDutyUtc: form.onDutyUtc, foName: form.foName || '?', cabin: form.cabin, firstFlightStand: form.firstFlightStand });
      if (!form.onDutyUtc) plan.missing.push('On Duty');
      const { values, warnings } = Compose.buildValues(S.parsed, ai, { from: $('from').value.trim() }, S.settings);
      S.values = values; S.word = values._word;
      draw();
      const ul = $('crit'); ul.innerHTML = '';
      [].concat(plan.criticalities.map(t => [t, '']), warnings.map(t => [t, 'w']), plan.missing.map(t => ['Mancante: ' + t, 'w'])).forEach(([t, k]) => { const li = document.createElement('li'); li.className = k; li.textContent = t; ul.appendChild(li); });
      $('result').hidden = false; status('Fatto. Controlla l\'anteprima e le criticità.');
      $('result').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { console.error(e); status('Errore: ' + (e.message || e), true); }
  }

  function draw() {
    const r = Sheet.renderPage((w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }, S.layout, S.values, { dpi: 300, mode: $('mode').value });
    S.canvas = r.canvas;
    const pv = $('preview'); pv.width = 700; pv.height = Math.round(700 * r.canvas.height / r.canvas.width);
    pv.getContext('2d').drawImage(r.canvas, 0, 0, pv.width, pv.height);
    $('ovf').textContent = r.overflow.filter(k => k !== 'B23' && k !== 'B38').length ? 'Testo troppo lungo in: ' + r.overflow.filter(k => k !== 'B23' && k !== 'B38').join(', ') : '';
  }

  async function savePdf() {
    try {
      const pdf = new jspdf.jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
      pdf.addImage(S.canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 595.28, 841.89);
      const blob = pdf.output('blob');
      const name = `flight_notes_${S.values.B3.replace(/\s/g, '').split('/').join('')}.pdf`;
      const file = new File([blob], name, { type: 'application/pdf' });
      if (S.word) { S.settings.lastCategory = S.word.cat; S.settings.usedWords = (S.settings.usedWords || []).concat(S.word.word).slice(-40); saveSettings(); S.word = null; }
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => window.open(url, '_blank'), 300);
    } catch (e) { status('Salvataggio non riuscito: ' + (e.message || e), true); }
  }

  window.addEventListener('DOMContentLoaded', async () => {
    try { S.layout = await (await fetch('layout.json')).json(); } catch (e) { status('Modello del foglio non caricato.', true); }
    $('ofp').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      $('ofpn').textContent = f.name; $('result').hidden = true;
      try { S.parsed = await readOfp(f); if (!S.parsed.flights.length) throw new Error('Nessun volo trovato: è un OFP Lido?'); buildForm(); status(`OFP letto: ${S.parsed.flights.length} voli, ${S.parsed.flights[0].dateDDMMYYYY}. Compila i dati dell'app crew.`); }
      catch (err) { console.error(err); status('Errore lettura OFP: ' + (err.message || err), true); }
    });
    $('go').addEventListener('click', generate);
    $('save').addEventListener('click', savePdf);
    $('mode').addEventListener('change', () => { if (S.values) draw(); });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  });
})();
