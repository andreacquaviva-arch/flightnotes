/* plan.js — costruisce, senza Claude, i dati che prima produceva l'analisi: alternate, WX, criticità, blocchi di testo. */
(function (root) {
  'use strict';
  const WX = root.WX || (typeof require !== 'undefined' ? require('./wx.js') : null);

  const ts = (iso, hhmm, plusDay) => { const [h, m] = hhmm.split(':').map(Number); return Date.parse(iso + 'T00:00:00Z') + ((plusDay ? 24 : 0) * 60 + h * 60 + m) * 60000; };
  const hm = t => { const d = new Date(t); return String(d.getUTCHours()).padStart(2, '0') + String(d.getUTCMinutes()).padStart(2, '0'); };
  const cut = (s, n) => s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';

  function windows(f) {
    const std = ts(f.date, f.std), sta0 = ts(f.date, f.sta);
    const sta = sta0 < std ? sta0 + 864e5 : sta0;
    return { std, sta };
  }

  function tierOf(arr, icao) {
    if (arr !== 'LIMC') return 1;
    return ({ LIMF: 1, LIME: 1, LIPE: 2, LIRP: 2, LIMJ: 4 })[icao] || 3;
  }

  function pickAlt(f, stations, w) {
    const cands = f.alternates.map(a => Object.assign({}, a));
    if (f.altIcao && !cands.some(c => c.icao === f.altIcao)) cands.push({ icao: f.altIcao, iata: f.altIata, fuel: f.altFuel, time: f.altTime });
    const ofp = cands.find(c => c.icao === f.altIcao) || cands[0];
    const ofpFuel = f.altFuel != null ? f.altFuel : (ofp && ofp.fuel) || 0;
    const ref = Date.parse(f.date + 'T12:00:00Z');
    cands.forEach(c => {
      c.tier = tierOf(f.arrIcao, c.icao);
      const st = stations[c.icao];
      const [h, m] = (c.time || '00:00').split(':').map(Number);
      const t = w.sta + (h * 60 + m) * 60000;
      c.win = [t - 36e5, t + 36e5];
      const taf = WX.parseTaf(st && st.ft, ref);
      c.hasWx = !!taf;
      c.pb = taf ? WX.altProblems(WX.evalWindow(taf, c.win[0], c.win[1])) : { hard: ['meteo n/d'], soft: [] };
      c.ok = c.hasWx && c.pb.hard.length === 0;
    });
    const byFuel = (a, b) => a.fuel - b.fuel;
    let chosen = null, reason = '', flags = [];
    if (f.arrIcao !== 'LIMC') {
      if (ofp && ofp.ok) chosen = ofp;
      else {
        const ok = cands.filter(c => c.ok).sort(byFuel);
        if (ok.length) { chosen = ok[0]; reason = `OFP ${ofp.iata || ofp.icao}: ${ofp.pb.hard.join(', ')}`; }
        else { const lb = cands.filter(c => c.hasWx).sort((a, b) => a.pb.hard.length - b.pb.hard.length || a.fuel - b.fuel)[0] || ofp; chosen = (ofp && ofp.hasWx && ofp.pb.hard.length <= lb.pb.hard.length) ? ofp : lb; flags.push('nessuna alternata con meteo pienamente adatto'); }
      }
    } else {
      for (const tier of [1, 2, 3, 4]) {
        const ok = cands.filter(c => c.tier === tier && c.ok).sort(byFuel);
        if (ok.length) { chosen = (ofp && ofp.tier === tier && ofp.ok) ? ofp : ok[0]; break; }
      }
      if (!chosen) {
        const lb = cands.filter(c => c.tier <= 2 && c.hasWx).sort((a, b) => a.pb.hard.length - b.pb.hard.length || a.tier - b.tier || a.fuel - b.fuel)[0];
        chosen = lb || cands.filter(c => c.tier < 4).sort(byFuel)[0] || ofp;
        flags.push('TRN, BGY, BLQ e PSA non pienamente adatte: scelta la meno peggio');
      }
      if (chosen !== ofp) reason = `MXP: priorità TRN/BGY${ofp ? ` (OFP ${ofp.iata || ofp.icao}${ofp.pb && ofp.pb.hard.length ? ': ' + ofp.pb.hard.join(', ') : ''})` : ''}`;
    }
    const subst = !!ofp && chosen.icao !== ofp.icao;
    let extra = 0;
    if (subst) { extra = Math.max(0, chosen.fuel - ofpFuel); if (chosen.fuel < ofpFuel) flags.push(`alternata richiede meno carburante (${chosen.fuel} vs ${ofpFuel} kg): tenuto quello OFP`); }
    return { chosen, ofp, subst, extra, reason, flags, cands, ofpFuel };
  }

  const CRIT = /(RWY|RUNWAY)[^.]{0,40}(CLSD|CLOSED)|(CLSD|CLOSED)[^.]{0,30}(RWY|RUNWAY)|\b(ILS|LOC|LLZ|GP|GS)\b[^.]{0,60}(U\/S|UNSERV|TEST|NOT AVBL|INOP|WIP|N\/A)|(U\/S|UNSERV|TEST)[^.]{0,30}\b(ILS|LOC|GP|GS)\b|LOW VIS|\bLVP\b/i;
  const NOISE = /THR IDENT|RTIL|VORTAC|SUPPLEMENT|\bSUP \S*\d|AIRAC|AIP|TWY|STAND|APRON/i;
  function relNotams(entries, wins) {
    if (!entries) return [];
    return entries.filter(e => CRIT.test(e.text) && !NOISE.test(e.text.slice(0, 140)) && wins.some(w => e.from <= w[1] && e.to >= w[0]));
  }
  function fmtNotam(e) {
    const t = e.text.replace(/^\S+\s+VALID:\s*\S+\s+\d{4}\s*-\s*(PERM|UFN|\S+\s+\d{4})\s*/, '').replace(/\s+/g, ' ');
    const d = x => x === Infinity ? 'PERM' : hm(x) + 'z';
    return `${e.id.split('/')[0]} ${cut(t, 70)} (${hm(e.from)}-${e.perm ? 'PERM' : hm(e.to)}z)`;
  }

  /* ---------- principale ---------- */
  function buildPlan(parsed, form) {
    const st = WX.parseStations(parsed.weather);
    const crit = [], missing = [];
    const flights = parsed.flights;
    const airWins = {};   // icao -> [[t0,t1]...]
    const addWin = (k, w) => { (airWins[k] = airWins[k] || []).push(w); };
    const wxIssue = parsed.weather[0] ? parsed.weather[0].time + 'z' : '?';
    const out = { flights: [], wxBlocks: [], notamBlocks: [], criticalities: crit, missing };
    const decisions = [], altsUsed = [], meteoLines = [];

    flights.forEach((f, i) => {
      const fi = (form.flights && form.flights[i]) || {};
      if (fi.std) f.std = fi.std; if (fi.sta) f.sta = fi.sta;
      if (!f.std || !f.sta) { missing.push(`orari FR${f.fr}`); f.std = f.std || '?'; f.sta = f.sta || '?'; }
      const w = (f.std !== '?' && f.sta !== '?') ? windows(f) : null;
      const ref = Date.parse(f.date + 'T12:00:00Z');
      const sd = st[f.arrIcao], taf = WX.parseTaf(sd && sd.ft, ref);
      let wx = '?';
      if (w && taf) {
        const ev = WX.evalWindow(taf, w.sta - 18e5, w.sta + 18e5);
        if (ev.out) { wx = 'n/d'; missing.push(`TAF ${f.arrIcao} non copre l'arrivo FR${f.fr}`); }
        else {
          wx = WX.wxString(ev);
          const dc = WX.destChecks(ev);
          if (dc.floor) crit.push(`FR${f.fr} ${f.arrIata}: ${dc.reasons.join(', ')} → carburante minimo 800 kg (floor) da verificare.`);
          const nm = WX.nearMissTS(ev);
          nm.forEach(g => crit.push(`FR${f.fr} ${f.arrIata}: ${g.type}${g.prob ? g.prob : ''} con TS/TCU poco fuori dalla finestra di arrivo (${String(new Date(g.from).getUTCHours()).padStart(2, '0')}–${String(new Date(g.to).getUTCHours()).padStart(2, '0')}z).`));
          // problemi destinazione non coperti dal floor
          const dp = WX.altProblems(ev);
          if (!dc.floor && wx !== 'OK' && dp.hard.length) crit.push(`FR${f.fr} ${f.arrIata}: meteo destinazione ${wx} all'arrivo (${dp.hard.join(', ') || 'condizioni marginali'}).`);
        }
      } else if (w) { missing.push(`meteo destinazione ${f.arrIcao} (FR${f.fr})`); wx = '?'; }
      const alt = w ? pickAlt(f, st, w) : null;
      let altOut = { icao: f.altIcao, iata: f.altIata, substituted: false, extraFuelKg: 0 };
      if (alt) {
        altOut = { icao: alt.chosen.icao, iata: alt.chosen.iata || f.altIata, substituted: alt.subst, extraFuelKg: alt.subst ? alt.extra : 0 };
        altsUsed.push({ fr: i + 1, a: alt.chosen });
        const flg = alt.flags.length ? ' ⚠ ' + alt.flags.join('; ') : '';
        const soft = alt.chosen.pb.soft.length ? ` (${alt.chosen.pb.soft.join(', ')})` : '';
        decisions.push(alt.subst
          ? `FL${i + 1}: ${alt.ofp.iata || alt.ofp.icao} → ${altOut.iata}* ${alt.extra ? '+' + alt.extra + ' kg' : ''}. ${alt.reason}${flg}`
          : `FL${i + 1}: ${altOut.iata} OFP${soft}${flg}`);
        if (alt.subst) crit.push(`FR${f.fr}: alternata cambiata ${alt.ofp.iata || alt.ofp.icao} → ${altOut.iata}* (${alt.reason}); extra carburante ${alt.extra} kg.`);
        if (alt.flags.length) crit.push(`FR${f.fr}: ${alt.flags.join('; ')}. Problemi ${altOut.iata}: ${alt.chosen.pb.hard.join(', ') || 'n/d'}.`);
        if (!alt.subst && alt.chosen.pb.soft.length) crit.push(`FR${f.fr}: alternata ${altOut.iata} con ${alt.chosen.pb.soft.join(', ')} (probabilità 30%).`);
        addWin(alt.chosen.icao, alt.chosen.win);
      }
      if (w) { addWin(f.depIcao, [w.std - 36e5, w.std + 36e5]); addWin(f.arrIcao, [w.sta - 36e5, w.sta + 36e5]); }
      if (f.mxshr != null && f.mxshr > 4) crit.push(`FR${f.fr}: MXSHR ${f.mxshr} (>4): extra carburante per turbolenza non calcolato.`);
      if (f.depIcao === 'LIMC') {
        const sdep = st.LIMC && st.LIMC.sa, vv = sdep && (sdep.match(/\s(\d{4})\s/) || [])[1];
        if (sdep && (/\bFG\b/.test(sdep) || (vv && +vv < 800))) crit.push(`Partenza da MXP con visibilità ridotta (${WX.shortSa(sdep).slice(0, 60)}): verificare LVP e TKOF ALTN (${f.tkoffAlt || 'non pianificato'}).`);
      }
      out.flights.push({ fr: f.fr, std: f.std, sta: f.sta, epax: fi.epax != null && fi.epax !== '' ? +fi.epax : null, alt: altOut, wx });
      if (fi.epax == null || fi.epax === '') missing.push(`EPax FR${f.fr}`);
    });

    // blocchi meteo
    const roles = {}, order = [];
    const role = (k, r) => { if (!roles[k]) { roles[k] = []; order.push(k); } roles[k].push(r); };
    flights.forEach((f, i) => { role(f.depIcao, `dep FL${i + 1}`); role(f.arrIcao, `dest FL${i + 1}`); });
    altsUsed.forEach(x => role(x.a.icao, `alt FL${x.fr}`));
    const prio = order.slice().sort((a, b) => (a === 'LIMC' ? -1 : 0) - (b === 'LIMC' ? -1 : 0));
    prio.slice(0, 7).forEach(k => {
      const s = st[k];
      const lab = `${k}${s ? '/' + s.iata : ''} (${roles[k].join(', ')})`;
      out.wxBlocks.push(cut(`${lab}: ${s ? (s.sa ? WX.shortSa(s.sa) : 'METAR n/d') + (s.ft ? ' // ' + s.ft.replace(/^\d{6}\s+/, 'TAF ') : '') : 'meteo n/d'}`, 420));
    });

    // NOTAM
    const ne = (parsed.notams && parsed.notams._entries) || {};
    const lines = {};
    Object.keys(airWins).forEach(k => {
      const r = relNotams(ne[k], airWins[k]);
      lines[k] = r.map(fmtNotam);
    });
    const blk = (keys, empty) => {
      const parts = keys.filter(k => airWins[k]).map(k => lines[k].length ? `${k}: ${lines[k].join('; ')}` : `${k}: nulla RWY/ILS`);
      return cut(parts.join(' | ') || empty, 330);
    };
    const nm = Object.keys(airWins).filter(k => k !== 'LIMC');
    const depDest = [...new Set(flights.flatMap(f => [f.depIcao, f.arrIcao]))].filter(k => k !== 'LIMC');
    const altKeys = [...new Set(altsUsed.map(x => x.a.icao))].filter(k => k !== 'LIMC' && !depDest.includes(k));
    out.notamBlocks[0] = blk(['LIMC'], 'LIMC: nessun NOTAM RWY/ILS nelle finestre.');
    out.notamBlocks[1] = blk(depDest, 'Nessun altro aeroporto.');
    out.notamBlocks[2] = blk(altKeys, 'Nessun NOTAM RWY/ILS sulle alternate.');
    out.notamBlocks[3] = cut('Alternate: ' + decisions.join(' | '), 330);
    const mx = flights.map((f, i) => `FL${i + 1} ${f.mxshr == null ? '?' : f.mxshr}`).join(', ');
    const topCrit = crit.filter(c => /floor|TS\/TCU/.test(c)).slice(0, 2).map(c => c.replace(/^FR\d+ /, '')).join(' ');
    out.notamBlocks[4] = cut(`MXSHR ${mx}${flights.some(f => f.mxshr > 4) ? ' (>4: extra turbolenza non calcolato)' : ''}. ${topCrit} Meteo da OFP (Lido ${wxIssue}).`, 330);
    Object.keys(lines).forEach(k => { if (lines[k].length) crit.push(`NOTAM ${k} in finestra: ${lines[k].slice(0, 3).join('; ')}`); });
    out.wxIssue = wxIssue;
    return out;
  }

  const API = { buildPlan };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Plan = API;
})(typeof window !== 'undefined' ? window : globalThis);
