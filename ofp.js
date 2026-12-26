/* ofp.js — legge il testo di un OFP Lido e ne ricava dati per le flight notes.
   Funzioni pure: lavorano su un array di righe di testo. Usate nel browser e in Node (test). */
(function (root) {
  'use strict';

  const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

  /* ---------- righe da pdf.js ---------- */
  function itemsToLines(items) {
    const its = items.filter(i => typeof i.str === 'string' && i.transform && i.str.trim() !== '');
    its.sort((a, b) => (b.transform[5] - a.transform[5]) || (a.transform[4] - b.transform[4]));
    const rows = [];
    for (const it of its) {
      const y = it.transform[5];
      let row = rows.length ? rows[rows.length - 1] : null;
      if (row && Math.abs(row.y - y) <= 2.5) row.items.push(it);
      else rows.push({ y, items: [it] });
    }
    return rows.map(r => {
      r.items.sort((a, b) => a.transform[4] - b.transform[4]);
      let s = '', prevEnd = null, cw = 4;
      for (const it of r.items) {
        const x = it.transform[4];
        if (prevEnd !== null) {
          const gap = x - prevEnd;
          if (gap > 0.8) s += ' '.repeat(Math.max(1, Math.round(gap / cw)));
        }
        s += it.str;
        const w = it.width || 0;
        if (it.str.length > 0 && w > 0) cw = w / it.str.length;
        prevEnd = x + w;
      }
      return s.replace(/\s+$/, '');
    });
  }

  /* ---------- utilità ---------- */
  const hhmm = s => (s && s.length === 4) ? s.slice(0, 2) + ':' + s.slice(2) : s;
  function dateISO(d, mon, y) { return `${y}-${String(MON[mon] + 1).padStart(2, '0')}-${d}`; }

  /* ---------- voli ---------- */
  const HDR = /^\s*FR\s?(\d{3,4})\s+(\d{2})([A-Z]{3})(\d{4})\s+([A-Z]{4})-([A-Z]{4})\s+(\S+)\s+(\S+)\s+RELEASE\s+(\d{4})/;

  function parseFlights(lines) {
    const idx = [];
    lines.forEach((l, i) => { if (HDR.test(l)) idx.push(i); });
    const flights = [];
    idx.forEach((start, k) => {
      const endAll = idx[k + 1] || lines.length;
      const end = Math.min(endAll, start + 130);
      const blk = lines.slice(start, end);
      const whole = lines.slice(start, endAll);
      const m = blk[0].match(HDR);
      const f = {
        fr: m[1], date: dateISO(m[2], m[3], m[4]), dateDDMMYYYY: `${m[2]}/${String(MON[m[3]] + 1).padStart(2, '0')}/${m[4]}`,
        depIcao: m[5], arrIcao: m[6], acType: m[7], reg: m[8], release: hhmm(m[9]),
        std: null, sta: null, etaOfp: null, callsign: null, depIata: null, arrIata: null, tripTime: null, tripFuel: null,
        altIcao: null, altIata: null, altFuel: null, altTime: null, blockFuel: null, ofpNo: null,
        mxshr: null, mel: [], tkoffAlt: null, alternates: [], landing: null, header: blk.join('\n')
      };
      const text = blk.join('\n');
      let mm;
      if ((mm = text.match(/ATC C\/S\s+(\w+)\s+([A-Z]{4})\/([A-Z]{3})\s+([A-Z]{4})\/([A-Z]{3})/))) {
        f.callsign = mm[1].replace(/^RYR/, ''); f.depIata = mm[3]; f.arrIata = mm[5];
      }
      if ((mm = text.match(/^\s*TRIP\s+\w+\s+(\d+)\s+(\d{2})(\d{2})/m))) { f.tripFuel = +mm[1]; f.tripTime = `${mm[2]}:${mm[3]}`; }
      if ((mm = text.match(/^\s*ALTN\s+(\w{3})\s+(\d+)\s+(\d{2})(\d{2})/m))) { f.altIata = mm[1]; f.altFuel = +mm[2]; f.altTime = `${mm[3]}:${mm[4]}`; }
      if ((mm = text.match(/^\s*ALTN\s+([A-Z]{4})\b/m))) f.altIcao = mm[1];
      if ((mm = text.match(/BLOCK FUEL\s+\w+\s+(\d+)/))) f.blockFuel = +mm[1];
      if ((mm = text.match(/OFP:(\d+)\//))) f.ofpNo = +mm[1];
      if ((mm = text.match(/^\s*\d{2}[A-Z]{3}\d{4}\s+\S+\s+(\d{4})\/\d{4}\s+(\d{4})\/\d{4}/m))) { f.std = hhmm(mm[1]); f.etaOfp = hhmm(mm[2]); }
      if ((mm = text.match(/\bSTA\s+(\d{4})/))) f.sta = hhmm(mm[1]);
      if ((mm = whole.join('\n').match(/MXSHR\s+(\d+)/))) f.mxshr = +mm[1];
      if ((mm = text.match(/TKOF ALTN\s+([A-Z]{4})\b/))) f.tkoffAlt = mm[1];
      if ((mm = text.match(/^\s*\d{2}[A-Z]{3}\d{4}\s+\S+\s+(\d{4})\/(\d{4})\s+(\d{4})\/(\d{4})/m))) f.landing = `${hhmm(mm[3])}/${hhmm(mm[4])}`;
      // MEL / CDL
      const mi = blk.findIndex(l => /MEL\/CDL ITEMS/.test(l));
      if (mi >= 0) {
        for (let j = mi + 2; j < blk.length && !/^-{20,}/.test(blk[j]); j++) if (blk[j].trim()) f.mel.push(blk[j].trim());
      }
      // alternate
      for (const l of blk) {
        const a = l.match(/^\s*(US\s+)?C(\d)\s+([A-Z]{4})\s+.*?\s[PM]\d{3}\s+(\d{2})(\d{2})\s+(\d{3,5})\s*$/);
        if (a) f.alternates.push({ rank: 'C' + a[2], us: !!a[1], icao: a[3], time: `${a[4]}:${a[5]}`, fuel: +a[6] });
      }
      flights.push(f);
    });
    return flights;
  }

  /* ---------- meteo Lido ---------- */
  const WX_HDR = /LIDO\/WEATHER SERVICE\s+DATE\s*:\s*(\d{2}\w{3}\d{4})\s+TIME\s*:\s*(\d{2}:\d{2})\s*UTC/;
  const NOTAM_START = /^\s*NOTAM\s*$/;

  function junkLine(l) {
    return /^\s*Page \d+ of \d+/.test(l) || /^\s*FR \d{3,4}\/\d{2}\w{3}\d{2}\/[A-Z]{4}-[A-Z]{4}\s+Reg:/.test(l) || !l.trim();
  }

  function parseWeather(lines) {
    const out = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (NOTAM_START.test(l) && /^\s*={5,}/.test(lines[i + 1] || '')) { cur = null; if (out.length) break; continue; }
      const m = l.match(WX_HDR);
      if (m) { cur = { time: m[2], date: m[1], lines: [] }; out.push(cur); continue; }
      if (cur && !junkLine(l)) cur.lines.push(l.replace(/\s+/g, ' ').trim());
    }
    return out.map(s => {
      const txt = s.lines.join('\n');
      const d = txt.match(/DEPARTURE AIRPORT:\s*([A-Z]{4})\//);
      const a = txt.match(/DESTINATION AIRPORT:\s*([A-Z]{4})\//);
      return { time: s.time, dep: d && d[1], arr: a && a[1], text: txt.slice(0, 16000) };
    });
  }

  /* ---------- NOTAM ---------- */
  const NHEAD = /^\s*([A-Z]{4}) ?\/ ?([A-Z]{3})\s{2,}\S/;
  const NID = /^\s*([A-Z0-9]{2,6}\/\d{2})\s+VALID:\s*(\d{2})-([A-Z]{3})-(\d{2})\s+(\d{4})\s*-\s*(PERM|UFN|(\d{2})-([A-Z]{3})-(\d{2})\s+(\d{4}))/;

  function ts(d, mon, y, t) { return Date.UTC(2000 + +y, MON[mon], +d, +t.slice(0, 2), +t.slice(2)); }

  function parseNotams(lines, isoDate) {
    let s = lines.findIndex((l, i) => NOTAM_START.test(l) && /^\s*={5,}/.test(lines[i + 1] || ''));
    if (s < 0) return {};
    const day0 = Date.parse(isoDate + 'T00:00:00Z') - 86400000;
    const day1 = day0 + 4 * 86400000;
    const airports = {};
    let icao = null, entry = null;
    const push = () => { if (entry && icao) (airports[icao] = airports[icao] || []).push(entry); entry = null; };
    for (let i = s; i < lines.length; i++) {
      const l = lines[i];
      if (/LOADSHEET|^\s*WEIGHT AND BALANCE|^\s*ATC FLIGHT PLAN/.test(l)) break;
      const h = l.match(NHEAD);
      if (h && !/\d{2}-[A-Z]{3}-\d{2}/.test(l)) { push(); icao = h[1]; continue; }
      const m = l.match(NID);
      if (m) {
        push();
        const from = ts(m[2], m[3], m[4], m[5]);
        const perm = m[6] === 'PERM' || m[6] === 'UFN';
        const to = perm ? Infinity : ts(m[7], m[8], m[9], m[10]);
        entry = { id: m[1], from, to, perm, lines: [l.trim().replace(/\s+/g, ' ')] };
        continue;
      }
      if (/^\s*\++\s*[A-Z ]+\s*\++\s*$/.test(l)) { push(); continue; }
      if (entry && !junkLine(l)) entry.lines.push(l.trim().replace(/\s+/g, ' '));
    }
    push();
    const KEY = /RWY|RUNWAY|ILS|LOC\b|\bGP\b|\bGS\b|LVP|LOW VIS|APCH|APPROACH|CLSD|CLOSED|U\/S|UNSERV|TEST|NOT AVBL|\bN\/A\b|RNP|STOP ?BAR|PAPI|TWY|MARSHALL|CRANE|OBST/i;
    const HARD = /RWY|RUNWAY|ILS|LOC\b|\bGP\b|LVP|LOW VIS|CLSD|CLOSED|U\/S|UNSERV|TEST|NOT AVBL/i;
    const res = {}, entriesOut = {};
    for (const [k, arr] of Object.entries(airports)) {
      const seen = new Set();
      const keep = arr.filter(e => {
        if (seen.has(e.id)) return false; seen.add(e.id);
        const text = e.lines.join(' ');
        if (e.perm) return HARD.test(text) && /CLSD|CLOSED|U\/S|UNSERV|TEST|NOT AVBL|LVP|LOW VIS/i.test(text) && e.from < day1;
        return e.to >= day0 && e.from <= day1 && KEY.test(text);
      });
      entriesOut[k] = keep.map(e => ({ id: e.id, from: e.from, to: e.to, perm: e.perm, text: e.lines.join(' '), hard: HARD.test(e.lines.join(' ')) }));
      let t = keep.map(e => e.lines.join(' ')).join('\n');
      if (t.length > 4500) t = t.slice(0, 4500) + '\n[...tagliato]';
      res[k] = t;
    }
    res._entries = entriesOut;
    return res;
  }

  function iataMap(lines) {
    const map = {};
    const re = /\b([A-Z]{4})\s?\/\s?([A-Z]{3})\b/g;
    for (const l of lines) { let m; while ((m = re.exec(l))) { if (!map[m[1]]) map[m[1]] = m[2]; } }
    return map;
  }

  /* ---------- tutto insieme ---------- */
  function parseOfp(lines) {
    const flights = parseFlights(lines);
    const weather = parseWeather(lines);
    const iata = iataMap(lines);
    const date = flights[0] ? flights[0].date : null;
    const notams = date ? parseNotams(lines, date) : {};
    flights.forEach(f => {
      f.altIata = f.altIata || iata[f.altIcao] || null;
      f.alternates.forEach(a => { a.iata = iata[a.icao] || null; });
    });
    return { flights, weather, notams, iata };
  }

  /* ---------- dati da mandare a Claude ---------- */
  function buildPromptData(parsed, opts) {
    opts = opts || {};
    const { flights, weather, notams, iata } = parsed;
    const flightsJson = flights.map(f => ({
      fr: f.fr, data: f.dateDDMMYYYY, matricola: f.reg, dep: `${f.depIcao}/${f.depIata}`, arr: `${f.arrIcao}/${f.arrIata}`,
      callsign: f.callsign, ofp: f.ofpNo, trip: f.tripTime, blockFuelKg: f.blockFuel, mxshr: f.mxshr,
      altOfp: `${f.altIcao}/${f.altIata}`, altOfpFuelKg: f.altFuel, altOfpTempo: f.altTime, tkoffAlt: f.tkoffAlt, atterraggioStimato: f.landing,
      mel: f.mel,
      alternateDisponibili: f.alternates.map(a => `${a.rank}${a.us ? ' (US)' : ''} ${a.icao}/${a.iata || '?'} ${a.fuel} kg, ${a.time} dal punto di riattaccata`)
    }));
    const wanted = new Set();
    flights.forEach(f => { [f.depIcao, f.arrIcao, f.altIcao, f.tkoffAlt].forEach(x => x && wanted.add(x)); f.alternates.forEach(a => wanted.add(a.icao)); });
    const notamTxt = Object.keys(notams).filter(k => k !== '_entries' && wanted.has(k) && notams[k]).map(k => `## ${k}/${iata[k] || '?'}\n${notams[k]}`).join('\n\n');
    const noNotam = [...wanted].filter(k => !(notams[k] && notams[k].length));
    const wxTxt = weather.map((w, i) => `### Meteo Lido ${i + 1} (emesso ${w.time}z) dep ${w.dep || '?'} → arr ${w.arr || '?'}\n${w.text}`).join('\n\n');
    const hdrTxt = flights.map(f => `### Intestazione OFP FR${f.fr}\n${f.header.split('\n').filter(l => l.trim()).slice(0, 100).join('\n')}`).join('\n\n');
    return { flightsJson, notamTxt, noNotam, wxTxt, hdrTxt, iata };
  }

  const API = { itemsToLines, parseFlights, parseWeather, parseNotams, parseOfp, buildPromptData, iataMap };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.OFP = API;
})(typeof window !== 'undefined' ? window : globalThis);
