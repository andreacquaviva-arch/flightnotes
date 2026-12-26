/* wx.js — METAR/TAF, valutazione meteo, alternate, NOTAM, blocchi di testo. Tutto in locale, senza Claude. */
(function (root) {
  'use strict';

  /* ---------- stazioni dal testo meteo Lido ---------- */
  function parseStations(sections) {
    const st = {};
    for (const sec of sections) {
      let cur = null, kind = null;
      for (const raw of sec.text.split('\n')) {
        const l = raw.trim();
        const h = l.match(/^([A-Z]{4})\/([A-Z]{3})\s+\S/);
        if (h && !/^(SA|FT|FC)\s/.test(l)) { cur = (st[h[1]] = st[h[1]] || { icao: h[1], iata: h[2], sa: null, ft: null, issued: sec.time }); kind = null; continue; }
        if (!cur) continue;
        if (/^(SA|SP)\s+\d{6}/.test(l)) { kind = 'sa'; cur.sa = l.replace(/^S[AP]\s+/, ''); continue; }
        if (/^FT\s+\d{6}/.test(l)) { kind = 'ft'; cur.ft = l.replace(/^FT\s+/, ''); continue; }
        if (/^[A-Z ]+:$/.test(l) || /^(AIRMETs|SIGMETs|Space Weather)/.test(l)) { cur = null; continue; }
        if (kind && cur[kind] != null) cur[kind] += ' ' + l;
      }
    }
    for (const k of Object.keys(st)) {
      for (const f of ['sa', 'ft']) if (st[k][f]) st[k][f] = st[k][f].replace(/=\s*$/, '').replace(/\s+/g, ' ').trim();
    }
    return st;
  }

  /* ---------- gruppi ---------- */
  function parseCond(tokens) {
    const c = { wind: null, gust: null, vis: null, ph: [], clouds: null, cavok: false, tcu: false, nsw: false };
    let clouds = [];
    for (const t of tokens) {
      let m;
      if ((m = t.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT$/))) { c.wind = +m[2]; c.gust = m[3] ? +m[3] : null; c.dir = m[1] === 'VRB' ? null : +m[1]; continue; }
      if (t === 'CAVOK') { c.cavok = true; c.vis = 9999; clouds = []; c.clouds = []; continue; }
      if (/^\d{4}$/.test(t)) { c.vis = +t; continue; }
      if ((m = t.match(/^(\d+)SM$/))) { c.vis = +m[1] * 1609; continue; }
      if (t === 'NSW') { c.nsw = true; continue; }
      if ((m = t.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU)?$/))) { clouds.push({ a: m[1], h: m[2] === '///' ? null : +m[2] * 100 }); if (m[3]) c.tcu = true; continue; }
      if ((m = t.match(/^VV(\d{3}|\/\/\/)$/))) { clouds.push({ a: 'VV', h: m[1] === '///' ? 100 : +m[1] * 100 }); continue; }
      if (t === 'NSC' || t === 'SKC' || t === 'NCD') { clouds = []; c.clouds = []; continue; }
      if (/^[-+]?(VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|SQ|FC|SS|DS)+$/.test(t) || /^(TS|FZFG|BCFG|MIFG|PRFG|\+?SHRA|VCTS)/.test(t)) c.ph.push(t);
    }
    if (clouds.length) c.clouds = clouds;
    c.ceil = ceilOf(c.clouds);
    return c;
  }
  function ceilOf(cl) {
    if (!cl) return null;
    let m = null;
    for (const x of cl) if ((x.a === 'BKN' || x.a === 'OVC' || x.a === 'VV')) m = m == null ? (x.h == null ? 0 : x.h) : Math.min(m, x.h == null ? 0 : x.h);
    return m;
  }

  /* ---------- tempo ---------- */
  function dhToTs(dd, hh, ref) {
    const r = new Date(ref);
    let best = null;
    for (const mo of [-1, 0, 1]) {
      const t = Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + mo, +dd, +hh === 24 ? 24 : +hh, 0);
      if (best == null || Math.abs(t - ref) < Math.abs(best - ref)) best = t;
    }
    return best;
  }

  function parseTaf(ft, refTs) {
    if (!ft) return null;
    const m0 = ft.match(/^\d{6}\s+(\d{2})(\d{2})\/(\d{2})(\d{2})\s+(.*)$/);
    if (!m0) return null;
    const from = dhToTs(m0[1], m0[2], refTs), to = dhToTs(m0[3], m0[4], refTs);
    const toks = m0[5].replace(/\b(TX|TN)M?\d+\/\d{4}Z\b/g, '').split(/\s+/).filter(Boolean);
    const groups = []; let cur = { type: 'BASE', from, to, tokens: [] };
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]; let m;
      if (/^(BECMG|TEMPO|FM\d{6}|PROB\d{2}|INTER)/.test(t) || (m = null)) {
        groups.push(cur);
        if ((m = t.match(/^FM(\d{2})(\d{2})(\d{2})$/))) { cur = { type: 'FM', from: dhToTs(m[1], m[2], refTs) + (+m[3]) * 60000, to, tokens: [] }; continue; }
        let typ = t, prob = null;
        if (/^PROB\d{2}$/.test(t)) { prob = +t.slice(4); if (toks[i + 1] === 'TEMPO') { typ = 'PROBTEMPO'; i++; } else typ = 'PROB'; }
        const p = (toks[i + 1] || '').match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/);
        if (p) { i++; cur = { type: typ, prob, from: dhToTs(p[1], p[2], refTs), to: dhToTs(p[3], p[4], refTs), tokens: [] }; }
        else cur = { type: typ, prob, from, to, tokens: [] };
        continue;
      }
      cur.tokens.push(t);
    }
    groups.push(cur);
    groups.forEach(g => { g.c = parseCond(g.tokens); });
    return { from, to, groups };
  }

  /* stato persistente: applica BASE, BECMG, FM */
  function mergeCond(a, b) {
    const n = Object.assign({}, a);
    if (b.wind != null) { n.wind = b.wind; n.gust = b.gust; n.dir = b.dir; }
    if (b.vis != null) n.vis = b.vis;
    if (b.cavok) { n.clouds = []; n.ph = []; n.tcu = false; n.vis = 9999; }
    if (b.clouds) { n.clouds = b.clouds; n.tcu = b.tcu; }
    if (b.nsw) n.ph = [];
    if (b.ph.length) n.ph = b.ph.slice();
    else if (b.vis != null && b.vis >= 5000 && !b.nsw && !b.cavok) n.ph = (a.ph || []).filter(p => !/FG|BR|HZ/.test(p));
    n.ceil = ceilOf(n.clouds);
    return n;
  }

  /* condizioni peggiori in [w0,w1]: {persist, tempo} */
  function evalWindow(taf, w0, w1) {
    if (!taf) return null;
    if (w1 < taf.from || w0 > taf.to) return { out: true };
    const base = taf.groups[0].c;
    let state = Object.assign({ ph: [] }, base);
    const segs = [{ c: state, from: taf.from, to: taf.to }];
    const trans = [];
    for (const g of taf.groups.slice(1)) {
      if (g.type === 'BECMG' || g.type === 'FM') {
        const start = g.type === 'FM' ? g.from : g.from, end = g.type === 'FM' ? g.from : g.to;
        const prev = segs[segs.length - 1]; prev.to = Math.min(prev.to, start);
        const ns = mergeCond(prev.c, g.c);
        if (g.type === 'BECMG') trans.push({ c: ns, from: start, to: end, kind: 'BECMG' });
        segs.push({ c: ns, from: start, to: taf.to });
      }
    }
    const used = segs.filter(s => s.from <= w1 && s.to >= w0).map(s => s.c);
    trans.forEach(t => { if (t.from <= w1 && t.to >= w0) used.push(t.c); });
    // TEMPO/PROB: condizioni sopra lo stato persistente al momento
    const temps = [];
    for (const g of taf.groups.slice(1)) {
      if (!/TEMPO|PROB|INTER/.test(g.type)) continue;
      // margine 30 min per segnalare near-miss
      const near = g.from <= w1 + 30 * 60000 && g.to >= w0 - 30 * 60000;
      const inside = g.from <= w1 && g.to >= w0;
      if (near) {
        const ref = segs.filter(s => s.from <= w1 && s.to >= w0)[0] || segs[0];
        temps.push({ c: mergeCond(ref.c, g.c), g, inside });
      }
    }
    return { persist: worst(used), temps, used };
  }
  function worst(list) {
    const w = { wind: 0, gust: 0, vis: 99999, ceil: null, ph: [], tcu: false, clouds: [] };
    for (const c of list) {
      if (c.wind != null) w.wind = Math.max(w.wind, c.wind);
      if (c.gust != null) w.gust = Math.max(w.gust, c.gust);
      if (c.vis != null) w.vis = Math.min(w.vis, c.vis);
      if (c.ceil != null) w.ceil = w.ceil == null ? c.ceil : Math.min(w.ceil, c.ceil);
      (c.ph || []).forEach(p => { if (!w.ph.includes(p)) w.ph.push(p); });
      if (c.tcu) w.tcu = true;
    }
    if (w.vis === 99999) w.vis = null;
    return w;
  }

  const isTS = ph => ph.some(p => /TS/.test(p));
  const isFog = ph => ph.some(p => /FG/.test(p));

  /* problemi per alternata: hard (inadatta) e soft (da segnalare: PROB30) */
  function altProblems(ev) {
    const hard = [], soft = [];
    if (ev.out) return { hard: ['TAF non copre'], soft };
    const chk = (w, tag, arr) => {
      if (w.gust && w.gust > 15) arr.push(`${tag}G${w.gust}`);
      else if (w.wind >= 25) arr.push(`${tag}vento ${w.wind}kt`);
      if (w.vis != null && w.vis < 3000) arr.push(`${tag}vis ${w.vis}`);
      if (w.ceil != null && w.ceil < 800) arr.push(`${tag}ceil ${w.ceil}ft`);
      if (isTS(w.ph) || w.tcu) arr.push(`${tag}TS/TCU`);
      if (isFog(w.ph)) arr.push(`${tag}FG`);
      const bad = w.ph.find(x => /FZ|SN|GR|\+RA|\+SH/.test(x));
      if (bad) arr.push(`${tag}${bad}`);
    };
    chk(ev.persist, '', hard);
    ev.temps.forEach(t => {
      const w = worst([t.c]);
      const tag = (t.g.type === 'PROBTEMPO' ? 'PROB' + t.g.prob + ' TEMPO' : t.g.type === 'PROB' ? 'PROB' + t.g.prob : t.g.type) + ' ';
      chk(w, tag, t.g.prob === 30 ? soft : hard);
    });
    return { hard: hard.filter((x, i, a) => a.indexOf(x) === i), soft: soft.filter((x, i, a) => a.indexOf(x) === i) };
  }

  /* ---------- colonna WX per la destinazione ---------- */
  const v4 = v => String(Math.round(v)).padStart(4, '0');
  function wxString(w) {
    const all = w.persist, bad = [];
    const comb = worst([all].concat(w.temps.filter(t => t.inside).map(t => worst([t.c]))));
    if (isTS(comb.ph) || comb.tcu) return comb.ph.find(p => /TS/.test(p)) ? comb.ph.find(p => /TS/.test(p)).slice(0, 9) : 'TCU';
    const fog = comb.ph.find(p => /FG/.test(p));
    if (fog) return `${comb.vis != null ? v4(comb.vis) : ''} ${fog}`.trim().slice(0, 9);
    if (comb.gust && comb.gust > 15) return 'G' + comb.gust;
    if (comb.ceil != null && comb.ceil < 1000) return 'OVC' + String(Math.round(comb.ceil / 100)).padStart(3, '0');
    const pr = comb.ph.find(p => /RA|SN|DZ|SH/.test(p));
    if (pr) return pr.slice(0, 9);
    if (comb.vis != null && comb.vis < 5000) return `${v4(comb.vis)} ${comb.ph.find(p => /BR|HZ/.test(p)) || ''}`.trim().slice(0, 9);
    return 'OK';
  }

  /* floor 800 kg + criticità */
  function destChecks(w) {
    const comb = worst([w.persist].concat(w.temps.filter(t => t.inside).map(t => worst([t.c]))));
    const out = [];
    if (isFog(comb.ph) && comb.ceil != null && comb.ceil < 300) out.push('FG con ceiling <300 ft');
    else if (comb.ceil != null && comb.ceil < 300) out.push(`ceiling ${comb.ceil} ft`);
    if (isTS(comb.ph) || comb.tcu) out.push('TS/TCU');
    if (comb.gust && comb.gust > 15) out.push(`raffiche ${comb.gust} kt`);
    return { floor: out.length > 0, reasons: out, comb };
  }
  function nearMissTS(w) {
    const r = [];
    w.temps.forEach(t => { if (!t.inside && (isTS(t.c.ph) || t.c.tcu)) r.push(t.g); });
    return r;
  }

  /* ---------- metar breve ---------- */
  function shortSa(sa) { return (sa || '').replace(/\bR\d{2}[LCR]?\/\S+/g, '').replace(/\s+/g, ' ').trim(); }

  const API = { parseStations, parseTaf, evalWindow, altProblems, wxString, destChecks, nearMissTS, shortSa, parseCond, worst, isTS, isFog, dhToTs };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.WX = API;
})(typeof window !== 'undefined' ? window : globalThis);
