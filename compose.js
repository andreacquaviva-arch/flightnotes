/* compose.js — calcoli deterministici (carburante, RT/OUT/Alarm, turbolenza...) e valori delle celle. */
(function (root) {
  'use strict';

  const WORDS = {
    city: 'LISBONA OSLO PRAGA KYOTO TORONTO BERGEN VIENNA PORTO SIVIGLIA DUBLINO ZURIGO HELSINKI BUDAPEST VARSAVIA CRACOVIA LUBIANA TALLINN RIGA ATENE MALAGA GINEVRA AMSTERDAM STOCCOLMA COPENAGHEN EDIMBURGO BRUGES LIONE TOLOSA SALISBURGO SINGAPORE SYDNEY VANCOUVER SANTIAGO LIMA HAVANA RABAT TUNISI'.split(' '),
    film: 'GLADIATOR MATRIX INCEPTION ALIEN TITANIC FARGO HEAT MEMENTO JAWS PSYCHO ROCKY CASABLANCA VERTIGO SPEED TOPGUN AVATAR ARGO SEVEN DUNE GRAVITY INTERSTELLAR PLATOON BRAVEHEART SCARFACE GOODFELLAS SKYFALL TAXIDRIVER CHINATOWN ALIENS BLADERUNNER APOLLO13 UNFORGIVEN SPOTLIGHT OPPENHEIMER MOONLIGHT PARASITE'.split(' '),
    band: 'QUEEN NIRVANA RADIOHEAD METALLICA OASIS BLUR GENESIS DOORS KISS RAMONES SCORPIONS EUROPE ROXETTE POLICE ASIA RUSH TOTO CREAM BOSTON KANSAS JOURNEY FOREIGNER PIXIES MUSE COLDPLAY SUEDE PULP SLIPKNOT SEPULTURA ANTHRAX MEGADETH EAGLES BEATLES STROKES KLAXONS'.split(' ')
  };
  const CYCLE = ['film', 'city', 'band'];

  function pickWord(settings) {
    const last = settings.lastCategory || 'city';
    const cat = CYCLE[(CYCLE.indexOf(last) + 1) % 3];
    const used = new Set(settings.usedWords || []);
    const pool = WORDS[cat].filter(w => !used.has(w));
    const list = pool.length ? pool : WORDS[cat];
    return { cat, word: list[Math.floor(Math.random() * list.length)] };
  }

  function romeOffsetMin(iso, hh, mm) {
    const d = new Date(`${iso}T${hh}:${mm}:00Z`);
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const g = t => +p.find(x => x.type === t).value;
    const loc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'));
    return Math.round((loc - d.getTime()) / 60000);
  }
  const mmToHHMM = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const toMin = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };

  function fuelCols(blockKg, extraKg) {
    if (blockKg == null) return { pln: '?', blk: '?' };
    const kg = blockKg + (extraKg > 0 ? extraKg : 0);
    const pln = Math.ceil(kg / 100) / 10;
    return { pln: pln.toFixed(1), blk: (Math.round((pln + 0.8) * 10) / 10).toFixed(1) };
  }

  function buildValues(parsed, ai, inputs, settings) {
    const v = {}, warn = [];
    const first = parsed.flights[0];
    const iso = first.date;
    v.B3 = first.dateDDMMYYYY.split('/').join(' / ');
    v.C2 = (first.reg || '?').replace('-', '');
    v.H2 = inputs.from || '';
    // RT, OUT, Alarm
    const od = toMin(ai.onDutyUtc);
    if (od == null) { v.M2 = '?'; v.X20 = '?'; warn.push('On Duty non letto: RT/OUT/Alarm da compilare.'); }
    else {
      const off = romeOffsetMin(iso, String(Math.floor(od / 60)).padStart(2, '0'), String(od % 60).padStart(2, '0'));
      const loc = od + off;
      const out = loc - (loc < 12 * 60 ? 40 : 50);
      v.M2 = `${mmToHHMM(od).replace(':', '')}z / ${mmToHHMM(loc)}`;
      v.X20 = `${mmToHHMM(out - 35)} | ${mmToHHMM(out)}`;
    }
    v.E10 = (ai.foName || '?').toUpperCase();
    const cab = Array.isArray(ai.cabin) ? ai.cabin : [];
    ['C11', 'C12', 'C13', 'C14'].forEach((a, i) => { v[a] = cab[i] ? String(cab[i]).toUpperCase() : ''; });
    v.B17 = settings.pwd || '';
    const w = pickWord(settings);
    v.E17 = w.word; v._word = w;
    // MEL
    const mels = [];
    parsed.flights.forEach(f => f.mel.forEach(m => { const t = m.split(/\s+/)[0]; if (t && !mels.includes(t)) mels.push(t); }));
    const stand = ai.firstFlightStand ? String(ai.firstFlightStand) : 'n/d';
    v.U2 = (stand + ' | ' + (mels.length ? mels.join(',') : 'NO MEL')).slice(0, 30);
    // voli
    const aiFl = Array.isArray(ai.flights) && ai.flights.length ? ai.flights : parsed.flights.map(f => ({ fr: f.fr }));
    let prevSta = null;
    aiFl.slice(0, 4).forEach((a, i) => {
      const r = 5 + i;
      const f = parsed.flights.find(x => x.fr === String(a.fr).replace(/\D/g, '')) || parsed.flights[i];
      if (!f) { warn.push(`Volo FR${a.fr} non trovato nell'OFP.`); return; }
      const alt = a.alt || {};
      const fu = fuelCols(f.blockFuel, alt.extraFuelKg || 0);
      const std = a.std || '?', sta = a.sta || '?';
      let ta = '/';
      if (i > 0 && prevSta != null && toMin(std) != null) { let d = toMin(std) - prevSta; if (d < 0) d += 1440; ta = d; }
      prevSta = toMin(sta);
      v['B' + r] = +f.fr; v['D' + r] = f.callsign || '?';
      v['F' + r] = f.depIata || '?'; v['H' + r] = f.arrIata || '?';
      v['I' + r] = std; v['K' + r] = sta; v['L' + r] = ta;
      v['M' + r] = f.tripTime || '?'; v['O' + r] = a.epax != null ? a.epax : '?';
      const ai_ = alt.iata || f.altIata || '?';
      v['P' + r] = `${ai_}${alt.substituted ? '*' : ''} +20`;
      v['S' + r] = fu.pln; v['U' + r] = fu.blk;
      v['W' + r] = f.mxshr != null ? `↑0→${f.mxshr}↓0` : '?';
      v['Y' + r] = String(a.wx || '?').slice(0, 9);
      v['Z' + r] = f.ofpNo != null ? f.ofpNo : '?';
      if (f.mxshr != null && f.mxshr > 4) warn.push(`MXSHR ${f.mxshr} su FR${f.fr}: extra turbolenza non calcolato.`);
    });
    // testi
    const wx = (ai.wxBlocks || []).slice(0, 7), nt = (ai.notamBlocks || []).slice(0, 5);
    ['B24', 'B26', 'B28', 'B30', 'B32', 'B34', 'B36'].forEach((a, i) => { v[a] = wx[i] || ''; });
    ['B39', 'B41', 'B43', 'B45', 'B47'].forEach((a, i) => { v[a] = nt[i] || ''; });
    return { values: v, warnings: warn };
  }

  const API = { buildValues, fuelCols, pickWord, romeOffsetMin, WORDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Compose = API;
})(typeof window !== 'undefined' ? window : globalThis);
