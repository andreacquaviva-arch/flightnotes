/* sheet.js — disegna le flight notes su un canvas a partire da layout.json (copia del template Excel). */
(function (root) {
  'use strict';

  const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
  const LINE = { thin: 0.5, hair: 0.3, medium: 1.0, thick: 1.5, dotted: 0.4, dashed: 0.5 };

  function prefix(arr) { const p = [0]; arr.forEach(v => p.push(p[p.length - 1] + v)); return p; }

  function setFont(ctx, c, px) {
    ctx.font = `${c.i ? 'italic ' : ''}${c.b ? 'bold ' : ''}${px}px ${FONT}`;
  }

  function wrapLines(ctx, text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (ctx.measureText(t).width <= maxW || !line) line = t; else { out.push(line); line = w; }
      }
      out.push(line);
    }
    return out;
  }

  /* Disegna il foglio. scale = pixel per punto. Restituisce l'elenco delle celle il cui testo non ci sta. */
  function drawSheet(ctx, layout, values, scale, ox, oy) {
    const xs = prefix(layout.cols), ys = prefix(layout.rows);
    const merged = {}, skip = new Set();
    layout.merges.forEach(([r1, c1, r2, c2]) => {
      merged[r1 + ',' + c1] = [r2, c2];
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) skip.add(r + ',' + c);
    });
    const X = c => ox + xs[c - 1] * scale, Y = r => oy + ys[r - 1] * scale;
    const overflow = [];

    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.fillRect(ox - 4, oy - 4, xs[xs.length - 1] * scale + 8, ys[ys.length - 1] * scale + 8);

    // bordi
    ctx.strokeStyle = '#000'; ctx.lineCap = 'square';
    const mergeOf = {};
    layout.merges.forEach(([r1, c1, r2, c2]) => { for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) mergeOf[r + ',' + c] = [r1, c1, r2, c2]; });
    for (const c of layout.cells) {
      const bd = c.bd; if (!bd) continue;
      const mo = mergeOf[c.r + ',' + c.c];
      const x1 = X(c.c), x2 = X(c.c + 1), y1 = Y(c.r), y2 = Y(c.r + 1);
      if (mo) {
        const keep = { left: c.c === mo[1], right: c.c === mo[3], top: c.r === mo[0], bottom: c.r === mo[2] };
        const nb = {}; for (const k of Object.keys(bd)) if (keep[k]) nb[k] = bd[k];
        if (!Object.keys(nb).length) continue;
        var bd2 = nb;
      } else { var bd2 = bd; }
      const seg = (a, b, c2, d, st) => { ctx.lineWidth = Math.max(1, (LINE[st] || 0.5) * scale); ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c2, d); ctx.stroke(); };
      if (bd2.left) seg(x1, y1, x1, y2, bd2.left);
      if (bd2.right) seg(x2, y1, x2, y2, bd2.right);
      if (bd2.top) seg(x1, y1, x2, y1, bd2.top);
      if (bd2.bottom) seg(x1, y2, x2, y2, bd2.bottom);
    }

    // testi
    ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
    for (const c of layout.cells) {
      const key = c.r + ',' + c.c;
      if (skip.has(key)) continue;
      let v = c.dyn ? values[c.a] : c.v;
      if (v === undefined || v === null || v === '') continue;
      v = String(v);
      const m = merged[key];
      const x1 = X(c.c), y1 = Y(c.r);
      const x2 = X(m ? m[1] + 1 : c.c + 1), y2 = Y(m ? m[0] + 1 : c.r + 1);
      const pad = 1.6 * scale;
      const w = x2 - x1 - 2 * pad, h = y2 - y1;
      const big = (m && (m[1] - c.c) >= 15);         // blocchi di testo lunghi (meteo, NOTAM)
      let pt = c.sz || 8;
      const minPt = big ? 4.6 : 5.2;
      let lines;
      for (; ;) {
        const px = pt * scale; setFont(ctx, c, px);
        const lh = px * 1.12;
        if (c.w || big) {
          lines = wrapLines(ctx, v, w);
          if (lines.length * lh <= h - 0.6 * scale || pt <= minPt) { c._lh = lh; c._px = px; break; }
        } else {
          lines = [v];
          if (ctx.measureText(v).width <= w || pt <= minPt) { c._lh = lh; c._px = px; break; }
        }
        pt -= 0.2;
      }
      const lh = c._lh;
      const total = lines.length * lh;
      if (total > h + 0.5 || (!(c.w || big) && ctx.measureText(v).width > w + 0.5)) overflow.push(c.a);
      let y;
      if (c.va === 'top' || big) y = y1 + 0.9 * scale + lh * 0.82;
      else if (c.va === 'center') y = y1 + (h - total) / 2 + lh * 0.82;
      else y = y2 - 1.2 * scale - (lines.length - 1) * lh;
      ctx.save();
      ctx.beginPath(); ctx.rect(x1, y1, x2 - x1, y2 - y1); ctx.clip();
      for (const ln of lines) {
        let tx;
        const tw = ctx.measureText(ln).width;
        const hz = c.h || (typeof c.v === 'number' ? 'right' : 'left');
        if (hz === 'center' || (c.h === 'centerContinuous')) tx = x1 + (x2 - x1 - tw) / 2;
        else if (hz === 'right') tx = x2 - pad - tw;
        else tx = x1 + pad;
        ctx.fillText(ln, tx, y);
        if (c.u) { ctx.lineWidth = Math.max(1, 0.4 * scale); ctx.beginPath(); ctx.moveTo(tx, y + 1.2 * scale); ctx.lineTo(tx + tw, y + 1.2 * scale); ctx.stroke(); }
        y += lh;
      }
      ctx.restore();
    }
    ctx.restore();
    return overflow;
  }

  /* Disegna su un canvas di pagina A4 (595 x 842 pt) a dpi dati. mode: 'full' | 'orig'. */
  function renderPage(canvasFactory, layout, values, opts) {
    opts = opts || {};
    const dpi = opts.dpi || 300, k = dpi / 72;
    const W = Math.round(595.28 * k), H = Math.round(841.89 * k);
    const cv = canvasFactory(W, H);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    const sw = layout.cols.reduce((a, b) => a + b, 0), sh = layout.rows.reduce((a, b) => a + b, 0);
    const m = 24;
    let s = 1, ox = m, oy = m;
    if (opts.mode !== 'orig') { s = Math.min((595.28 - 2 * m) / sw, (841.89 - 2 * m) / sh); ox = (595.28 - sw * s) / 2; oy = m; }
    const overflow = drawSheet(ctx, layout, values, s * k, ox * k, oy * k);
    return { canvas: cv, overflow, scale: s };
  }

  const API = { drawSheet, renderPage };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Sheet = API;
})(typeof window !== 'undefined' ? window : globalThis);
