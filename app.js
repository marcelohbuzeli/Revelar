import { Engine, monotoneSpline, orientedSize } from './engine.js';
import { DEF, defaults, GROUPS, LOOK, BUILTIN, pick, applyPreset, parseXmp, parseLrtemplate, toXmp } from './presets.js';
import { analyze, AI_GROUPS } from './ai.js';

// ---------------- utilidades ----------------
const $ = s => document.querySelector(s);
const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clone = o => structuredClone(o);
const getP = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setP = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
const sgn = (v, d = 0) => (v > 0 ? '+' : '') + (d ? v.toFixed(d) : Math.round(v));
let toastT;
function toast(msg, ms = 2600, action) {
  const t = $('#toast'); t.textContent = msg;
  if (action) { const b = el('button', 'act', action.label); b.onclick = () => { t.classList.remove('show'); action.run(); }; t.append(b); }
  t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// iPhone/iPad: a única forma de um site pôr fotos na galeria é a folha de compartilhar ("Salvar imagens").
// Computador e Android: baixa os arquivos (no Android vão para Downloads, que aparece na galeria).
const env = { ios: isIOS };
const canShareFiles = files => env.ios && !!navigator.canShare?.({ files });
let pendingFiles = null;
async function saveFiles(files) {
  if (!canShareFiles(files)) {
    for (const f of files) { download(f, f.name); await new Promise(r => setTimeout(r, 350)); }
    return toast(files.length > 1 ? `${files.length} fotos exportadas` : 'Foto exportada');
  }
  try { await navigator.share({ files }); toast(files.length > 1 ? `${files.length} fotos enviadas` : 'Foto enviada'); }
  catch (e) {
    if (e.name === 'AbortError') return toast('Não salvou', 20000, { label: 'Salvar de novo', run: () => askSave(files) });
    if (e.name === 'NotAllowedError') return askSave(files); // demorou demais: o iPhone exige um toque novo
    for (const f of files) download(f, f.name);
  }
}
function askSave(files) {
  pendingFiles = files;
  $('#sTitle').textContent = files.length > 1 ? `${files.length} fotos prontas` : 'Foto pronta';
  $('#sSave').textContent = files.length > 1 ? `Salvar ${files.length} fotos na galeria` : 'Salvar na galeria';
  $('#dlgSave').showModal();
}
function download(blob, name) { const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

// ---------------- estado ----------------
const S = { photos: [], cur: null, tool: null, zoom: false, before: false, clip: false, clipboard: null, hover: null, aiAmount: 100, lastLum: null };
let engine;
try { engine = new Engine($('#cv'), true, { lowMem: isTouch }); }
catch (e) { document.body.innerHTML = `<div style="padding:40px;font:16px system-ui;color:#eee">Este navegador não suporta o processamento na placa de vídeo (WebGL2). Use Chrome, Edge, Safari ou Firefox atualizados.<br><small>${e.message}</small></div>`; throw e; }
const PREVIEW_MAX = Math.min(isTouch ? 1800 : 2400, engine.maxTex); // cada foto importada guarda uma prévia na memória
const cur = () => S.cur;

// ---------------- controles (sliders) ----------------
const controls = [];
function slider(parent, key, label, min, max, step = 1, o = {}) {
  const row = el('div', 'slider');
  const lb = el('label', null, label);
  const rg = el('input'); rg.type = 'range'; rg.min = min; rg.max = max; rg.step = step;
  if (o.cls) rg.classList.add(o.cls);
  if (o.track) rg.style.setProperty('--track', o.track);
  const val = el('input', 'val'); val.type = 'text';
  row.append(lb, rg, val); parent.append(row);
  const get = o.get || (() => getP(cur()?.s || DEF, key));
  const set = o.set || (v => setP(cur().s, key, v));
  const def = o.def ?? getP(DEF, key);
  const fmt = o.fmt || (v => (o.unsigned ? String(Math.round(v)) : sgn(v)));
  const upd = () => { const v = get(); rg.value = v; val.value = fmt(v); row.classList.toggle('changed', Math.abs(v - def) > 1e-6); };
  const change = v => { if (!cur() && !o.get) return; set(v); upd(); o.onInput ? o.onInput(v) : requestRender(); };
  rg.addEventListener('input', () => change(parseFloat(rg.value)));
  rg.addEventListener('change', () => (o.onCommit ? o.onCommit() : commit(`${label} ${fmt(get())}`)));
  val.addEventListener('change', () => { const v = parseFloat(val.value.replace(',', '.').replace('+', '')); if (!isNaN(v)) { change(clamp(v, min, max)); o.onCommit ? o.onCommit() : commit(`${label} ${fmt(get())}`); } else upd(); });
  val.addEventListener('keydown', e => { if (e.key === 'Enter') val.blur(); e.stopPropagation(); });
  const reset = () => { change(def); o.onCommit ? o.onCommit() : commit(`${label} redefinido`); };
  lb.addEventListener('dblclick', reset); rg.addEventListener('dblclick', reset);
  lb.title = 'Clique duplo para redefinir';
  controls.push(upd); upd();
  return { row, upd };
}
function panel(title, open = false) {
  const sec = el('section', 'panel' + (open ? ' open' : ''));
  const h = el('h3', null, title); const body = el('div', 'body');
  sec.append(h, body); $('#panels').append(sec);
  return body;
}
function h4(parent, txt, link) {
  const h = el('h4', null, txt);
  if (link) { const b = el('button', 'link', link[0]); b.type = 'button'; b.onclick = link[1]; h.append(b); }
  parent.append(h); return h;
}
function tabs(parent, items, getOn, onPick) {
  const t = el('div', 'tabs');
  const bs = items.map(([v, txt]) => { const b = el('button', null, txt); b.type = 'button'; b.onclick = () => { onPick(v); upd(); }; t.append(b); return [v, b]; });
  const upd = () => bs.forEach(([v, b]) => b.classList.toggle('on', getOn() === v));
  parent.append(t); controls.push(upd); upd(); return t;
}

// ---------------- painéis ----------------
const BANDS = [['Vermelho', '#e5484d', 0], ['Laranja', '#f08c3a', 30], ['Amarelo', '#f2d045', 60], ['Verde', '#4cc35a', 120], ['Água', '#3cc8c8', 180], ['Azul', '#3b7ddd', 240], ['Roxo', '#8b5cf6', 270], ['Magenta', '#d14fb8', 300]];
const hsl = (h, s = 70, l = 55) => `hsl(${h} ${s}% ${l}%)`;

function buildPanels() {
  // Básico
  let b = panel('Básico', true);
  tabs(b, [[false, 'Cor'], [true, 'Preto e branco']], () => !!cur()?.s.bw, v => { if (!cur()) return; cur().s.bw = v; requestRender(); commit(v ? 'Preto e branco' : 'Cor'); });
  h4(b, 'Balanço de branco', ['auto', () => runAI(['color'])]);
  slider(b, 'temp', 'Temperatura', -100, 100, 1, { cls: 't-temp' });
  slider(b, 'tint', 'Matiz', -100, 100, 1, { cls: 't-tint' });
  h4(b, 'Tom', ['auto', () => runAI(['tone'])]);
  slider(b, 'exposure', 'Exposição', -5, 5, 0.01, { fmt: v => sgn(v, 2) });
  slider(b, 'contrast', 'Contraste', -100, 100);
  slider(b, 'highlights', 'Realces', -100, 100);
  slider(b, 'shadows', 'Sombras', -100, 100);
  slider(b, 'whites', 'Brancos', -100, 100);
  slider(b, 'blacks', 'Pretos', -100, 100);
  h4(b, 'Presença');
  slider(b, 'texture', 'Textura', -100, 100);
  slider(b, 'clarity', 'Claridade', -100, 100);
  slider(b, 'dehaze', 'Desembaçar', -100, 100);
  slider(b, 'vibrance', 'Vibração', -100, 100, 1, { cls: 't-vib' });
  slider(b, 'saturation', 'Saturação', -100, 100, 1, { cls: 't-sat' });

  // Curva
  b = panel('Curva de tons');
  curveEditor(b);
  h4(b, 'Paramétrica');
  slider(b, 'pcHighlights', 'Realces', -100, 100, 1, { onInput: () => { requestRender(); drawCurve(); } });
  slider(b, 'pcLights', 'Claros', -100, 100, 1, { onInput: () => { requestRender(); drawCurve(); } });
  slider(b, 'pcDarks', 'Escuros', -100, 100, 1, { onInput: () => { requestRender(); drawCurve(); } });
  slider(b, 'pcShadows', 'Sombras', -100, 100, 1, { onInput: () => { requestRender(); drawCurve(); } });

  // Mistura de cores
  b = panel('Mistura de cores');
  let mode = 'hue';
  const box = el('div');
  tabs(b, [['hue', 'Matiz'], ['sat', 'Saturação'], ['lum', 'Luminância']], () => mode, v => { mode = v; drawMix(); });
  b.append(box);
  const drawMix = () => {
    box.innerHTML = '';
    const start = controls.length;
    BANDS.forEach(([name, col, h], i) => {
      const prev = BANDS[(i + 7) % 8][2], next = BANDS[(i + 1) % 8][2];
      const track = mode === 'hue' ? `linear-gradient(90deg, ${hsl((h + prev) / 2 - (i === 0 ? 180 : 0))}, ${hsl(h)}, ${hsl(i === 7 ? 330 : (h + next) / 2)})`
        : mode === 'sat' ? `linear-gradient(90deg, #777, ${hsl(h, 90)})` : `linear-gradient(90deg, #111, ${hsl(h)}, #fff)`;
      slider(box, `${mode}.${i}`, name, -100, 100, 1, { track });
    });
    // remove controles antigos desta seção (evita acumular)
    mixCtl.forEach(f => { const k = controls.indexOf(f); if (k >= 0) controls.splice(k, 1); });
    mixCtl = controls.slice(start);
  };
  let mixCtl = [];
  drawMix();

  // Gradação de cores
  b = panel('Gradação de cores');
  const wh = el('div', 'wheels'); b.append(wh);
  [['sh', 'Sombras'], ['mid', 'Meios-tons'], ['hi', 'Realces'], ['glob', 'Global']].forEach(([k, n]) => colorWheel(wh, k, n));
  h4(b, '');
  slider(b, 'cgBlend', 'Mistura', 0, 100, 1, { unsigned: true });
  slider(b, 'cgBalance', 'Equilíbrio', -100, 100);

  // Detalhe
  b = panel('Detalhe');
  h4(b, 'Detalhes IA');
  slider(b, 'aiDetail', 'Recuperar', 0, 100, 1, { unsigned: true });
  h4(b, 'Nitidez');
  slider(b, 'sharpen', 'Quantidade', 0, 150, 1, { unsigned: true });
  slider(b, 'sharpenRadius', 'Raio', 0.5, 3, 0.1, { fmt: v => v.toFixed(1) });
  slider(b, 'sharpenMask', 'Mascaramento', 0, 100, 1, { unsigned: true });
  h4(b, 'Redução de ruído');
  slider(b, 'nrLuma', 'Luminância', 0, 100, 1, { unsigned: true });
  slider(b, 'nrColor', 'Cor', 0, 100, 1, { unsigned: true });

  // Efeitos
  b = panel('Efeitos');
  h4(b, 'Vinheta pós-recorte');
  slider(b, 'vignette', 'Quantidade', -100, 100);
  slider(b, 'vigMid', 'Ponto médio', 0, 100, 1, { unsigned: true });
  slider(b, 'vigFeather', 'Difusão', 0, 100, 1, { unsigned: true });
  slider(b, 'vigRound', 'Arredondar', -100, 100);
  h4(b, 'Granulação');
  slider(b, 'grain', 'Quantidade', 0, 100, 1, { unsigned: true });
  slider(b, 'grainSize', 'Tamanho', 0, 100, 1, { unsigned: true });
  slider(b, 'grainRough', 'Aspereza', 0, 100, 1, { unsigned: true });

  // Recorte
  b = panel('Recorte e geometria');
  b.parentElement.id = 'cropPanel';
  const asp = el('div', 'aspects'); b.append(asp);
  const ASPECTS = [['orig', 'Original'], ['free', 'Livre'], ['1:1', '1:1'], ['4:5', '4:5'], ['9:16', '9:16'], ['16:9', '16:9'], ['3:2', '3:2'], ['2:3', '2:3']];
  const ab = ASPECTS.map(([v, t]) => { const x = el('button', null, t); x.type = 'button'; x.onclick = () => setAspect(v); asp.append(x); return [v, x]; });
  controls.push(() => ab.forEach(([v, x]) => x.classList.toggle('on', (cur()?.s.aspect || 'orig') === v)));
  slider(b, 'angle', 'Endireitar', -45, 45, 0.1, { fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) + '°', onInput: () => requestRender() });
  const r = el('div', 'row gap'); b.append(r);
  for (const [t, title, f] of [['⟲', 'Girar à esquerda', () => rotate(-1)], ['⟳', 'Girar à direita', () => rotate(1)], ['⇋', 'Espelhar', () => { cur().s.flipH = !cur().s.flipH; requestRender(); commit('Espelhar'); }]]) {
    const x = el('button', 'btn small', t); x.type = 'button'; x.title = title; x.onclick = () => cur() && f(); r.append(x);
  }
  const rs = el('button', 'btn small ghost', 'Redefinir'); rs.type = 'button'; rs.onclick = () => { if (!cur()) return; Object.assign(cur().s, pick(defaults(), ['crop'])); requestRender(); commit('Recorte redefinido'); refreshUI(); }; r.append(rs);
  const done = el('button', 'btn small primary', 'Recortar'); done.type = 'button'; done.id = 'bCropDone'; done.onclick = () => toggleCrop(); r.append(done);
  controls.push(() => { done.textContent = S.tool === 'crop' ? 'Concluir' : 'Recortar'; });

  document.querySelectorAll('.panel > h3').forEach(h => h.addEventListener('click', e => { if (e.target.tagName !== 'BUTTON') { h.parentElement.classList.toggle('open'); drawCurve(); drawWheels(); } }));
}

// ---------------- curva de tons ----------------
let curveCh = 'rgb', curveCv;
const CH_COL = { rgb: '#ddd', r: '#ff5a5a', g: '#5ad65a', b: '#5a8cff' };
function curveEditor(b) {
  tabs(b, [['rgb', 'RGB'], ['r', 'Verm.'], ['g', 'Verde'], ['b', 'Azul']], () => curveCh, v => { curveCh = v; drawCurve(); });
  curveCv = el('canvas'); curveCv.id = 'curve';
  const w = el('div', 'curvewrap'); w.append(curveCv); b.append(w);
  b.append(el('p', 'note', 'Clique para criar pontos, arraste para ajustar, clique duplo (ou arraste para fora) para remover.'));
  let drag = -1, remove = false;
  const norm = e => { const r = curveCv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]; };
  const pts = () => cur().s.curve[curveCh];
  const near = (p) => { let bi = -1, bd = 0.045; pts().forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; bi = i; } }); return bi; };
  curveCv.addEventListener('pointerdown', e => {
    if (!cur()) return;
    const p = norm(e); let i = near(p);
    if (i < 0) { const P = pts(); if (P.some(q => Math.abs(q[0] - p[0]) < 0.02)) return; P.push([clamp(p[0], 0.01, 0.99), clamp(p[1], 0, 1)]); P.sort((a, b) => a[0] - b[0]); i = near(p); }
    drag = i; remove = false; curveCv.setPointerCapture(e.pointerId); drawCurve(); requestRender();
  });
  curveCv.addEventListener('pointermove', e => {
    if (drag < 0) return; const P = pts(); const p = norm(e); const end = drag === 0 || drag === P.length - 1;
    if (!end) P[drag][0] = clamp(p[0], P[drag - 1][0] + 0.01, P[drag + 1][0] - 0.01);
    P[drag][1] = clamp(p[1], 0, 1);
    remove = !end && (p[1] < -0.12 || p[1] > 1.12 || p[0] < -0.12 || p[0] > 1.12);
    drawCurve(); requestRender();
  });
  curveCv.addEventListener('pointerup', () => { if (drag < 0) return; if (remove) pts().splice(drag, 1); drag = -1; drawCurve(); requestRender(); commit('Curva de tons'); });
  curveCv.addEventListener('dblclick', e => { if (!cur()) return; const i = near(norm(e)); const P = pts(); if (i > 0 && i < P.length - 1) { P.splice(i, 1); drawCurve(); requestRender(); commit('Curva: ponto removido'); } });
  controls.push(drawCurve);
}
function drawCurve() {
  const cv = curveCv; if (!cv || !cv.clientWidth) return;
  const dpr = devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr); if (cv.width !== W) { cv.width = W; cv.height = W; }
  const x = cv.getContext('2d'); x.clearRect(0, 0, W, W);
  if (S.lastLum) { const m = Math.max(...S.lastLum.slice(2, 254)) || 1; x.fillStyle = '#ffffff12'; x.beginPath(); x.moveTo(0, W); S.lastLum.forEach((v, i) => x.lineTo(i / 255 * W, W - Math.min(1, v / m) * W * 0.9)); x.lineTo(W, W); x.fill(); }
  x.strokeStyle = '#ffffff14'; x.lineWidth = 1;
  for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(i * W / 4, 0); x.lineTo(i * W / 4, W); x.moveTo(0, i * W / 4); x.lineTo(W, i * W / 4); x.stroke(); }
  x.strokeStyle = '#ffffff22'; x.beginPath(); x.moveTo(0, W); x.lineTo(W, 0); x.stroke();
  const s = cur()?.s || DEF; const P = s.curve[curveCh]; const f = monotoneSpline(P);
  x.strokeStyle = CH_COL[curveCh]; x.lineWidth = 2 * dpr; x.beginPath();
  for (let i = 0; i <= 200; i++) { const t = i / 200; const y = clamp(f(t), 0, 1); i ? x.lineTo(t * W, W - y * W) : x.moveTo(t * W, W - y * W); }
  x.stroke();
  x.fillStyle = '#fff'; P.forEach(([px, py]) => { x.beginPath(); x.arc(px * W, W - py * W, 4.5 * dpr, 0, 7); x.fill(); });
}

// ---------------- rodas de cor ----------------
const wheels = [];
let wheelBase;
function wheelImage(N) {
  if (wheelBase && wheelBase.width === N) return wheelBase;
  const c = new OffscreenCanvas(N, N), x = c.getContext('2d'), img = x.createImageData(N, N), R = N / 2 - 2;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = i - N / 2, dy = j - N / 2, r = Math.hypot(dx, dy) / R; if (r > 1) continue;
    const h = (Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360;
    const col = hslToRgb(h, r * 0.85, 0.42 + (1 - r) * 0.06); const k = (j * N + i) * 4;
    img.data.set([col[0], col[1], col[2], r > 0.985 ? (1 - r) / 0.015 * 255 : 255], k);
  }
  x.putImageData(img, 0, 0); wheelBase = c; return c;
}
function hslToRgb(h, s, l) { const a = s * Math.min(l, 1 - l); const f = n => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return [f(0), f(8), f(4)]; }
function colorWheel(parent, key, label) {
  const w = el('div', 'wheel'); const cv = el('canvas'); const N = 240; cv.width = cv.height = N;
  const lb = el('div', 'lbl', label), hs = el('div', 'hs');
  const lum = el('input'); lum.type = 'range'; lum.min = -100; lum.max = 100; lum.step = 1; lum.title = 'Luminância (clique duplo redefine)';
  lum.style.setProperty('--track', 'linear-gradient(90deg,#111,#888,#fff)');
  w.append(cv, lb, lum, hs); parent.append(w);
  const g = () => cur()?.s.cg[key] || DEF.cg[key];
  const draw = () => {
    const x = cv.getContext('2d'); x.clearRect(0, 0, N, N); x.drawImage(wheelImage(N), 0, 0);
    const c = g(), R = N / 2 - 2, a = c.h * Math.PI / 180, r = c.s / 100 * R;
    x.strokeStyle = '#ffffff30'; x.beginPath(); x.moveTo(N / 2 - 6, N / 2); x.lineTo(N / 2 + 6, N / 2); x.moveTo(N / 2, N / 2 - 6); x.lineTo(N / 2, N / 2 + 6); x.stroke();
    x.fillStyle = '#fff'; x.strokeStyle = '#000'; x.lineWidth = 2; x.beginPath(); x.arc(N / 2 + Math.cos(a) * r, N / 2 - Math.sin(a) * r, 9, 0, 7); x.fill(); x.stroke();
    lum.value = c.l; hs.textContent = `M ${Math.round(c.h)} · S ${Math.round(c.s)} · L ${sgn(c.l)}`;
  };
  let drag = false;
  const pt = e => { const r = cv.getBoundingClientRect(); const dx = (e.clientX - r.left) / r.width - 0.5, dy = (e.clientY - r.top) / r.height - 0.5; const c = g(); c.h = Math.round((Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360); c.s = Math.round(clamp(Math.hypot(dx, dy) / 0.49, 0, 1) * 100); draw(); requestRender(); };
  cv.addEventListener('pointerdown', e => { if (!cur()) return; drag = true; cv.setPointerCapture(e.pointerId); pt(e); });
  cv.addEventListener('pointermove', e => drag && pt(e));
  cv.addEventListener('pointerup', () => { if (drag) { drag = false; commit(`Gradação: ${label}`); } });
  cv.addEventListener('dblclick', () => { if (!cur()) return; Object.assign(g(), { h: 0, s: 0 }); draw(); requestRender(); commit(`Gradação: ${label} redefinida`); });
  lum.addEventListener('input', () => { if (!cur()) return; g().l = +lum.value; draw(); requestRender(); });
  lum.addEventListener('change', () => commit(`Gradação: ${label} luminância`));
  lum.addEventListener('dblclick', () => { if (!cur()) return; g().l = 0; draw(); requestRender(); commit(`Gradação: ${label} luminância`); });
  wheels.push(draw); controls.push(draw);
}
const drawWheels = () => wheels.forEach(f => f());

// ---------------- recorte ----------------
const ratioOf = a => ({ '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16, '16:9': 16 / 9, '3:2': 3 / 2, '2:3': 2 / 3 })[a];
function frame() { const p = cur(); return orientedSize(p.bmp.width, p.bmp.height, p.s.rot); }
function normRatio(a) { const [W, H] = frame(); if (a === 'free') return null; const r = a === 'orig' ? W / H : ratioOf(a); return r * H / W; }
function setAspect(a) {
  if (!cur()) return; const s = cur().s; s.aspect = a;
  const rn = normRatio(a);
  if (rn) {
    const cx = s.crop.x + s.crop.w / 2, cy = s.crop.y + s.crop.h / 2;
    let w = 1, h = 1 / rn; if (h > 1) { h = 1; w = rn; }
    s.crop = { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
  }
  if (S.tool !== 'crop') toggleCrop();
  requestRender(); commit(`Proporção ${a === 'orig' ? 'original' : a === 'free' ? 'livre' : a}`); refreshUI();
}
function rotate(d) { const s = cur().s; s.rot = (s.rot + d + 4) % 4; s.crop = { x: 0, y: 0, w: 1, h: 1 }; if (s.aspect !== 'free') s.aspect = 'orig'; requestRender(); commit(d > 0 ? 'Girar à direita' : 'Girar à esquerda'); refreshUI(); }
function toggleCrop(force) {
  if (!cur()) return;
  S.tool = (force ?? S.tool !== 'crop') ? 'crop' : null;
  $('#bCrop').classList.toggle('on', S.tool === 'crop');
  $('#cropBox').classList.toggle('hidden', S.tool !== 'crop');
  if (S.tool === 'crop') { setMTab('edit'); $('#cropPanel').classList.add('open'); $('#cropPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  refreshUI(); requestRender();
}
function placeCrop() {
  if (S.tool !== 'crop' || !cur()) return;
  const cv = $('#cv'), c = cur().s.crop, w = cv.clientWidth, h = cv.clientHeight, b = $('#cropBox');
  Object.assign(b.style, { left: cv.offsetLeft + c.x * w + 'px', top: cv.offsetTop + c.y * h + 'px', width: c.w * w + 'px', height: c.h * h + 'px' });
}
(() => {
  const box = $('#cropBox'); let st = null;
  box.addEventListener('pointerdown', e => { if (!cur()) return; e.preventDefault(); st = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, r: { ...cur().s.crop } }; box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => {
    if (!st) return; const cv = $('#cv');
    const dx = (e.clientX - st.x) / cv.clientWidth, dy = (e.clientY - st.y) / cv.clientHeight;
    const r = moveCrop(st.h, st.r, dx, dy, normRatio(cur().s.aspect));
    if (r) { cur().s.crop = r; placeCrop(); }
  });
  box.addEventListener('pointerup', () => { if (st) { st = null; commit('Recorte'); } });
  box.addEventListener('dblclick', () => toggleCrop(false));
})();
function moveCrop(h, r0, dx, dy, rn) {
  if (h === 'move') return { ...r0, x: clamp(r0.x + dx, 0, 1 - r0.w), y: clamp(r0.y + dy, 0, 1 - r0.h) };
  let L = r0.x, T = r0.y, R = r0.x + r0.w, B = r0.y + r0.h;
  if (h.includes('w')) L += dx; if (h.includes('e')) R += dx; if (h.includes('n')) T += dy; if (h.includes('s')) B += dy;
  if (rn) {
    if (h.length === 2) { const nh = (R - L) / rn; if (h.includes('n')) T = B - nh; else B = T + nh; }
    else if (h === 'n' || h === 's') { const nw = (B - T) * rn, cx = (L + R) / 2; L = cx - nw / 2; R = cx + nw / 2; }
    else { const nh = (R - L) / rn, cy = (T + B) / 2; T = cy - nh / 2; B = cy + nh / 2; }
    if (R - L < 0.03 || B - T < 0.03 || L < -1e-6 || T < -1e-6 || R > 1 + 1e-6 || B > 1 + 1e-6) return null;
  } else {
    L = clamp(L, 0, 1); T = clamp(T, 0, 1); R = clamp(R, 0, 1); B = clamp(B, 0, 1);
    if (R - L < 0.03 || B - T < 0.03) return null;
  }
  return { x: L, y: T, w: R - L, h: B - T };
}

// ---------------- render ----------------
let raf = 0, thumbT, histT;
function requestRender() { if (!raf) raf = requestAnimationFrame(doRender); }
function doRender() {
  raf = 0; const p = cur(); if (!p) return;
  const s = S.hover || p.s;
  engine.render(s, { cropMode: S.tool === 'crop', original: S.before, clip: S.clip });
  layout(); placeCrop();
  clearTimeout(histT); histT = setTimeout(() => drawHistogram(engine.histogram(S.hover || p.s)), 40);
  if (!S.hover && !S.before) { clearTimeout(thumbT); thumbT = setTimeout(() => updateThumb(p), 500); }
}
function layout() {
  const vp = $('#viewport'), cv = $('#cv');
  if (S.zoom) { cv.style.width = cv.width + 'px'; cv.style.height = cv.height + 'px'; return; }
  const k = Math.min((vp.clientWidth - 40) / cv.width, (vp.clientHeight - 40) / cv.height);
  cv.style.width = Math.max(1, Math.floor(cv.width * k)) + 'px'; cv.style.height = Math.max(1, Math.floor(cv.height * k)) + 'px';
}
new ResizeObserver(() => { if (cur()) { layout(); placeCrop(); drawCurve(); } }).observe($('#viewport'));

function drawHistogram(px) {
  const cv = $('#hist'), dpr = devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W) { cv.width = W; cv.height = H; }
  const r = new Float32Array(256), g = new Float32Array(256), b = new Float32Array(256), l = new Float32Array(256);
  for (let i = 0; i < px.length; i += 4) { r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++; l[Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2])]++; }
  S.lastLum = l;
  const all = [...r.slice(2, 254), ...g.slice(2, 254), ...b.slice(2, 254)].sort((a, c) => a - c);
  const m = all[Math.floor(all.length * 0.995)] || 1;
  const x = cv.getContext('2d'); x.clearRect(0, 0, W, H); x.globalCompositeOperation = 'lighter';
  for (const [arr, col] of [[r, '#c8323299'], [g, '#32b43299'], [b, '#3264dc99']]) {
    x.fillStyle = col; x.beginPath(); x.moveTo(0, H);
    for (let i = 0; i < 256; i++) x.lineTo(i / 255 * W, H - Math.min(1, arr[i] / m) * (H - 4));
    x.lineTo(W, H); x.fill();
  }
  x.globalCompositeOperation = 'source-over';
  const n = px.length / 4, lowClip = l[0] / n > 0.005, hiClip = l[255] / n > 0.005;
  x.fillStyle = lowClip ? '#5a8cff' : '#444'; x.fillRect(4 * dpr, 4 * dpr, 8 * dpr, 8 * dpr);
  x.fillStyle = hiClip ? '#ff5a5a' : '#444'; x.fillRect(W - 12 * dpr, 4 * dpr, 8 * dpr, 8 * dpr);
  const p = cur(), s = S.hover || p.s;
  const [OW, OH] = orientedSize(p.W, p.H, s.rot);
  $('#meta').textContent = `${p.name} · ${Math.round(s.crop.w * OW)} × ${Math.round(s.crop.h * OH)} px`;
  drawCurve();
}

// ---------------- fotos ----------------
const PRESET_EXT = /\.(xmp|lrtemplate|json)$/i;
async function importFiles(files) {
  const list = [...files];
  const presets = list.filter(f => PRESET_EXT.test(f.name));
  const imgs = list.filter(f => !PRESET_EXT.test(f.name) && (f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|avif|gif|bmp)$/i.test(f.name)));
  if (presets.length) await importPresets(presets);
  if (!imgs.length) return;
  toast(`Importando ${imgs.length} foto${imgs.length > 1 ? 's' : ''}…`, 10000);
  let first = null, fails = 0;
  for (const f of imgs) {
    try {
      const full = await createImageBitmap(f);
      const k = Math.min(1, PREVIEW_MAX / Math.max(full.width, full.height));
      const bmp = k < 1 ? await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' }) : full;
      const p = { id: crypto.randomUUID(), name: f.name, file: f, bmp, W: full.width, H: full.height, s: defaults(), hist: [], hi: -1, presetId: null };
      if (bmp !== full) full.close();
      p.hist.push({ label: 'Importada', s: clone(p.s) }); p.hi = 0;
      S.photos.push(p); addThumb(p); first = first || p;
    } catch (e) { console.warn(e); fails++; }
  }
  if (fails) toast(`${fails} arquivo(s) não puderam ser abertos (formato RAW/HEIC não suportado por este navegador — exporte em JPG).`, 6000);
  else toast(`${imgs.length} foto${imgs.length > 1 ? 's' : ''} importada${imgs.length > 1 ? 's' : ''}`);
  if (first && (!cur() || imgs.length)) select(first);
}
function addThumb(p) {
  const t = el('div', 'thumb'); t.dataset.id = p.id; t.title = p.name;
  const img = el('img'); const c = new OffscreenCanvas(Math.round(p.bmp.width * 78 * 2 / p.bmp.height), 156);
  c.getContext('2d').drawImage(p.bmp, 0, 0, c.width, c.height); c.convertToBlob({ type: 'image/jpeg', quality: 0.8 }).then(b => img.src = URL.createObjectURL(b));
  const x = el('button', 'x', '✕'); x.title = 'Remover'; x.onclick = e => { e.stopPropagation(); removePhoto(p); };
  const ed = el('span', 'ed hidden', 'editada');
  t.append(img, x, ed); t.onclick = () => select(p); $('#film').append(t);
}
function updateThumb(p) {
  const t = document.querySelector(`.thumb[data-id="${p.id}"]`); if (!t || p !== cur()) return;
  const cv = $('#cv'); const c = document.createElement('canvas'); c.height = 156; c.width = Math.round(cv.width * 156 / cv.height);
  c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
  c.toBlob(b => { const img = t.querySelector('img'); const old = img.src; img.src = URL.createObjectURL(b); setTimeout(() => URL.revokeObjectURL(old), 1000); }, 'image/jpeg', 0.8);
  t.querySelector('.ed').classList.toggle('hidden', p.hi <= 0);
}
function removePhoto(p) {
  const i = S.photos.indexOf(p); S.photos.splice(i, 1); p.bmp.close?.();
  document.querySelector(`.thumb[data-id="${p.id}"]`)?.remove();
  if (cur() === p) { S.cur = null; if (S.photos.length) select(S.photos[Math.min(i, S.photos.length - 1)]); else showEmpty(true); }
}
function showEmpty(v) { $('#empty').classList.toggle('hidden', !v); $('#stage').classList.toggle('hidden', v); if (v) { $('#meta').textContent = ''; $('#hist').getContext('2d').clearRect(0, 0, 9999, 9999); renderHistory(); refreshUI(); } }
function select(p) {
  if (S.tool === 'crop') toggleCrop(false);
  S.cur = p; S.hover = null;
  engine.setSource(p.bmp, Math.min(p.W, p.H));
  showEmpty(false);
  document.querySelectorAll('.thumb').forEach(t => t.classList.toggle('on', t.dataset.id === p.id));
  document.querySelector(`.thumb[data-id="${p.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#aiInfo').innerHTML = p.aiInfo || '';
  refreshUI(); renderHistory(); renderPresets(); requestRender();
}
function refreshUI() { controls.forEach(f => f()); }

// ---------------- histórico ----------------
function commit(label) {
  const p = cur(); if (!p) return;
  const last = p.hist[p.hi];
  if (last && JSON.stringify(last.s) === JSON.stringify(p.s)) return;
  p.hist = p.hist.slice(0, p.hi + 1); p.hist.push({ label, s: clone(p.s) });
  if (p.hist.length > 150) p.hist.splice(1, 1);
  p.hi = p.hist.length - 1; renderHistory();
}
function goHist(i) { const p = cur(); if (!p || i < 0 || i >= p.hist.length) return; p.hi = i; p.s = clone(p.hist[i].s); refreshUI(); renderHistory(); requestRender(); }
function renderHistory() {
  const ol = $('#history'); ol.innerHTML = ''; const p = cur(); if (!p) return;
  [...p.hist].reverse().forEach((h, k) => { const i = p.hist.length - 1 - k; const li = el('li', i === p.hi ? 'on' : i > p.hi ? 'future' : '', h.label); li.onclick = () => goHist(i); ol.append(li); });
  $('#bUndo').disabled = p.hi <= 0; $('#bRedo').disabled = p.hi >= p.hist.length - 1;
}
$('#bClearHist').onclick = e => { e.stopPropagation(); const p = cur(); if (!p) return; p.hist = [{ label: 'Histórico limpo', s: clone(p.s) }]; p.hi = 0; renderHistory(); };

// ---------------- presets ----------------
const LS = 'revelar.presets', LSC = 'revelar.closed';
let userPresets = JSON.parse(localStorage.getItem(LS) || '[]');
let closedGroups = new Set(JSON.parse(localStorage.getItem(LSC) || '[]'));
const savePresets = () => localStorage.setItem(LS, JSON.stringify(userPresets));
const allPresets = () => [...BUILTIN, ...userPresets];
function renderPresets() {
  const q = $('#presetSearch').value.trim().toLowerCase(); const list = $('#presetList'); list.innerHTML = '';
  const groups = new Map();
  for (const p of allPresets()) { if (q && !(p.name + ' ' + p.group).toLowerCase().includes(q)) continue; const g = p.group || 'Meus presets'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(p); }
  for (const [g, ps] of groups) {
    const gd = el('div', 'pgroup' + (closedGroups.has(g) && !q ? ' closed' : '')); const gn = el('div', 'gname', g + ` (${ps.length})`);
    gn.onclick = () => { gd.classList.toggle('closed'); gd.classList.contains('closed') ? closedGroups.add(g) : closedGroups.delete(g); localStorage.setItem(LSC, JSON.stringify([...closedGroups])); };
    gd.append(gn);
    for (const p of ps) {
      const it = el('div', 'pitem' + (cur()?.presetId === p.id ? ' on' : '')); const nm = el('span', 'nm', p.name); const more = el('button', 'more', '⋯'); more.title = 'Opções';
      it.append(nm, more); gd.append(it);
      it.onmouseenter = () => { if (!cur() || S.tool === 'crop') return; S.hover = applyPreset(cur().s, p); requestRender(); };
      it.onmouseleave = () => { if (S.hover) { S.hover = null; requestRender(); } };
      it.onclick = e => { if (e.target === more || !cur()) return; S.hover = null; cur().s = applyPreset(cur().s, p); cur().presetId = p.id; refreshUI(); requestRender(); commit(`Preset: ${p.name}`); renderPresets(); };
      more.onclick = e => { e.stopPropagation(); presetMenu(p, e.clientX, e.clientY); };
    }
    list.append(gd);
  }
  $('#presetCount').textContent = allPresets().length;
  $('#pGroups').innerHTML = [...new Set(userPresets.map(p => p.group))].map(g => `<option value="${g.replace(/"/g, '')}">`).join('');
}
$('#presetSearch').addEventListener('input', renderPresets);
$('#presetSearch').addEventListener('keydown', e => e.stopPropagation());
function presetMenu(p, x, y) {
  document.querySelector('.menu')?.remove();
  const m = el('div', 'menu'); const add = (t, f) => { const b = el('button', null, t); b.onclick = () => { m.remove(); f(); }; m.append(b); };
  const safe = p.name.replace(/[\\/:*?"<>|]/g, '_');
  add('Exportar para Lightroom (.xmp)', () => download(new Blob([toXmp(p)], { type: 'application/rdf+xml' }), safe + '.xmp'));
  add('Exportar (.json)', () => download(new Blob([JSON.stringify({ revelar: 1, ...p, builtin: undefined }, null, 2)], { type: 'application/json' }), safe + '.json'));
  if (!p.builtin) {
    add('Atualizar com os ajustes atuais', () => { if (!cur()) return; p.settings = pick(cur().s, p.groups); savePresets(); toast('Preset atualizado'); });
    add('Renomear', () => { const n = prompt('Novo nome do preset', p.name); if (n) { p.name = n.trim(); savePresets(); renderPresets(); } });
    add('Mover para grupo…', () => { const g = prompt('Nome do grupo', p.group); if (g) { p.group = g.trim(); savePresets(); renderPresets(); } });
    add('Excluir', () => { if (confirm(`Excluir o preset "${p.name}"?`)) { userPresets = userPresets.filter(q => q !== p); savePresets(); renderPresets(); } });
  } else add('Duplicar como meu preset', () => { userPresets.push({ ...clone(p), id: crypto.randomUUID(), builtin: false, group: 'Meus presets', name: p.name + ' (cópia)' }); savePresets(); renderPresets(); });
  document.body.append(m);
  m.style.left = Math.min(x, innerWidth - 200) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 10) + 'px';
  setTimeout(() => addEventListener('pointerdown', function off(e) { if (!m.contains(e.target)) { m.remove(); removeEventListener('pointerdown', off); } }), 0);
}
// criar preset
(() => {
  const box = $('#pChecks');
  for (const [k, g] of Object.entries(GROUPS)) { const l = el('label'); const c = el('input'); c.type = 'checkbox'; c.value = k; c.checked = k !== 'crop'; l.append(c, ' ' + g.name); box.append(l); }
  $('#bNewPreset').onclick = () => { if (!cur()) return toast('Importe uma foto e faça os ajustes primeiro'); $('#pName').value = ''; $('#pGroup').value = 'Meus presets'; $('#dlgPreset').showModal(); $('#pName').focus(); };
  $('#dlgPreset').addEventListener('close', () => {
    if ($('#dlgPreset').returnValue !== 'ok') return;
    const groups = [...box.querySelectorAll('input:checked')].map(c => c.value); const name = $('#pName').value.trim();
    if (!name || !groups.length) return;
    const p = { id: crypto.randomUUID(), name, group: $('#pGroup').value.trim() || 'Meus presets', groups, settings: pick(cur().s, groups) };
    userPresets.push(p); savePresets(); cur().presetId = p.id; closedGroups.delete(p.group); renderPresets(); toast(`Preset "${name}" criado`);
  });
})();
async function importPresets(files) {
  let ok = 0; const errs = [];
  for (const f of files) {
    try {
      const txt = await f.text(); let ps = [];
      if (/\.xmp$/i.test(f.name)) ps = [parseXmp(txt, f.name)];
      else if (/\.lrtemplate$/i.test(f.name)) ps = [parseLrtemplate(txt, f.name)];
      else { const j = JSON.parse(txt); ps = (Array.isArray(j) ? j : [j]).filter(p => p && typeof p.settings === 'object').map(p => ({ name: p.name || f.name, group: p.group || 'Importados', settings: p.settings, groups: p.groups || Object.keys(GROUPS).filter(g => GROUPS[g].keys.some(k => k in p.settings)) })); if (!ps.length) throw new Error('JSON sem presets'); }
      for (const p of ps) { userPresets.push({ ...p, id: crypto.randomUUID() }); ok++; closedGroups.delete(p.group); }
    } catch (e) { errs.push(`${f.name}: ${e.message}`); }
  }
  savePresets(); renderPresets();
  toast(ok ? `${ok} preset${ok > 1 ? 's' : ''} importado${ok > 1 ? 's' : ''}${errs.length ? ` · ${errs.length} com erro` : ''}` : `Não consegui importar: ${errs[0] || ''}`, 4500);
  if (errs.length) console.warn(errs);
}
$('#bImportPreset').onclick = () => $('#presetIn').click();
$('#presetIn').onchange = e => { importPresets([...e.target.files]); e.target.value = ''; };

// ---------------- IA ----------------
slider($('#aiAmountWrap'), 'ai', 'Intensidade', 0, 100, 1, {
  get: () => S.aiAmount, set: v => (S.aiAmount = v), def: 100, fmt: v => Math.round(v) + '%',
  onInput: () => { const p = cur(); if (p?.ai && p.hist[p.hi]?.label.startsWith('✦')) { applyAI(p, p.aiGroups); requestRender(); refreshUI(); } },
  onCommit: () => { const p = cur(); if (p?.ai && p.hist[p.hi]?.label.startsWith('✦')) { p.hist[p.hi].s = clone(p.s); } },
});
function selectedAIGroups() { return [['tone', '#aiTone'], ['color', '#aiColor'], ['noise', '#aiNoise'], ['detail', '#aiDetail']].filter(([, s]) => $(s).checked).map(([g]) => g); }
function applyAI(p, groups) {
  const a = S.aiAmount / 100, d = defaults();
  for (const g of groups) for (const k of AI_GROUPS[g]) {
    const v = p.ai.settings[k]; if (v === undefined) continue;
    const base = p.aiBase[k];
    p.s[k] = (k === 'sharpenRadius' || k === 'sharpenMask') ? v : Math.round((base + (v - d[k]) * a) * 100) / 100;
  }
}
async function enhance(p, groups) {
  if (!p.ai) p.ai = await analyze(p.bmp, p.file);
  // a IA parte dos valores padrão nas áreas que corrige (como o Auto do Lightroom)
  p.aiBase = defaults(); p.aiGroups = groups;
  applyAI(p, groups);
  const i = p.ai.info;
  p.aiInfo = `Exposição <b>${i.exposicao}</b> · contraste <b>${i.contraste}</b><br>Ruído <b>${i.ruido}</b> · nitidez <b>${i.nitidez}</b><br>Cor <b>${i.cor}</b>`;
}
async function runAI(groups = selectedAIGroups(), all = false) {
  if (!cur()) return toast('Importe uma foto primeiro');
  if (!groups.length) return toast('Marque pelo menos uma opção');
  const btn = $('#bAI'); btn.classList.add('busy'); btn.textContent = 'Analisando…';
  try {
    const targets = all ? S.photos : [cur()];
    for (const [n, p] of targets.entries()) {
      if (all) btn.textContent = `Analisando ${n + 1}/${targets.length}…`;
      await enhance(p, groups);
      const label = '✦ Aprimorar com IA' + (groups.length < 4 ? ` (${groups.map(g => ({ tone: 'luz', color: 'cor', noise: 'ruído', detail: 'detalhes' })[g]).join(', ')})` : '');
      if (p === cur()) commit(label);
      else { p.hist = p.hist.slice(0, p.hi + 1); p.hist.push({ label, s: clone(p.s) }); p.hi = p.hist.length - 1; }
    }
    $('#aiInfo').innerHTML = cur().aiInfo; refreshUI(); requestRender();
    toast(all ? `${targets.length} fotos aprimoradas` : 'Foto aprimorada — compare com \\ (antes/depois)');
  } catch (e) { console.error(e); toast('Não foi possível analisar: ' + e.message); }
  finally { btn.classList.remove('busy'); btn.textContent = '✦ Aprimorar'; }
}
$('#bAI').onclick = () => runAI();
$('#bAIAll').onclick = () => runAI(selectedAIGroups(), true);

// ---------------- exportação ----------------
// celular: trabalha com no máximo 4096 px no lado maior (fotos de celular já têm ~4032 px) e em 8 bits,
// senão o navegador fica sem memória e recarrega a página no meio da exportação
const MOBILE_SRC = 4096, MOBILE_OUT_PX = 28e6;
const srcLimit = () => isTouch ? MOBILE_SRC : Math.min(engine.maxTex, 16384);
function exportDims(p, sr, size) {
  const [OW, OH] = orientedSize(p.W, p.H, p.s.rot);
  const k = Math.min(1, srcLimit() / Math.max(OW, OH));
  const w = Math.round(p.s.crop.w * OW * k), h = Math.round(p.s.crop.h * OH * k);
  let f = 1; if (sr) f = Math.max(1, Math.min(2, engine.maxOut / Math.max(w, h), Math.sqrt((isTouch ? MOBILE_OUT_PX : 120e6) / (w * h))));
  let ow = Math.round(w * f), oh = Math.round(h * f);
  if (size && Math.max(ow, oh) > size) { const z = size / Math.max(ow, oh); ow = Math.round(ow * z); oh = Math.round(oh * z); }
  return { f, ow, oh };
}
function updExportInfo() {
  const p = cur(); if (!p) return; const { f, ow, oh } = exportDims(p, $('#eSR').checked, +$('#eSize').value);
  $('#eInfo').textContent = `Saída: ${ow} × ${oh} px${$('#eSR').checked ? ` (ampliação ${f.toFixed(2)}×)` : ''} · ${S.photos.length} foto(s) importada(s)`;
  $('#eQv').textContent = $('#eQ').value; $('#eAll').textContent = `Exportar todas (${S.photos.length})`;
}
['#eSR', '#eSize', '#eQ', '#eFmt'].forEach(s => $(s).addEventListener('input', updExportInfo));
$('#bExport').onclick = () => { if (!cur()) return toast('Importe uma foto primeiro'); updExportInfo(); $('#dlgExport').showModal(); };
let exporting = false;
$('#dlgExport').addEventListener('close', async () => {
  const v = $('#dlgExport').returnValue; if ((v !== 'one' && v !== 'all') || exporting) return;
  const list = v === 'all' ? [...S.photos] : [cur()];
  exporting = true; $('#bExport').disabled = true;
  const files = [];
  try {
    for (const [i, p] of list.entries()) {
      toast(`Exportando ${i + 1}/${list.length}: ${p.name}…`, 120000);
      try { files.push(await exportPhoto(p)); }
      catch (e) { console.error(e); toast(`Erro ao exportar ${p.name}: ${e.message}`, 6000); break; }
      await new Promise(r => setTimeout(r, isTouch ? 400 : 150)); // dá tempo do navegador liberar a memória
    }
  } finally { exporting = false; $('#bExport').disabled = false; }
  if (files.length) await saveFiles(files);
});
$('#sSave').onclick = e => {
  e.preventDefault(); const files = pendingFiles; pendingFiles = null; $('#dlgSave').close();
  if (!files) return;
  navigator.share({ files }).then(() => toast(files.length > 1 ? `${files.length} fotos enviadas` : 'Foto enviada'))
    .catch(err => { if (err.name === 'AbortError') toast('Não salvou', 20000, { label: 'Salvar de novo', run: () => askSave(files) }); else files.forEach(f => download(f, f.name)); });
};
async function exportPhoto(p) {
  const fmt = $('#eFmt').value, q = +$('#eQ').value / 100, size = +$('#eSize').value, sr = $('#eSR').checked;
  // um motor novo por foto, destruído no fim: a memória da placa de vídeo é devolvida na hora
  const eng = new Engine(document.createElement('canvas'), true, { lowMem: isTouch });
  let full = null, out = null;
  try {
    full = await createImageBitmap(p.file);
    const lim = Math.min(eng.maxTex, srcLimit());
    if (Math.max(full.width, full.height) > lim) { const k = lim / Math.max(full.width, full.height); const r = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' }); full.close(); full = r; }
    eng.setSource(full, Math.min(full.width, full.height)); full.close(); full = null;
    const { f, ow, oh } = exportDims(p, sr, size);
    out = eng.renderExport(p.s, f);
    if (out.width !== ow || out.height !== oh) { const r = resample(out, ow, oh); eng.destroy(); out = r; }
    const blob = await new Promise((res, rej) => out.toBlob(b => b ? res(b) : rej(new Error('memória insuficiente')), fmt, q));
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[fmt];
    return new File([blob], p.name.replace(/\.[^.]+$/, '') + ($('#eSuffix').value || '') + '.' + ext, { type: fmt });
  } finally {
    full?.close?.(); eng.destroy();
    if (out && out !== eng.canvas) out.width = out.height = 0;
  }
}
function resample(src, w, h) {
  let c = src;
  const drop = x => { if (x !== src) x.width = x.height = 0; }; // libera as etapas intermediárias
  while (c.width / 2 > w) { const n = document.createElement('canvas'); n.width = Math.round(c.width / 2); n.height = Math.round(c.height / 2); const x = n.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, n.width, n.height); drop(c); c = n; }
  const o = document.createElement('canvas'); o.width = w; o.height = h; const x = o.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w, h); drop(c); return o;
}

// ---------------- barra superior e atalhos ----------------
const pasteSettings = () => { if (!cur() || !S.clipboard) return; Object.assign(cur().s, clone(S.clipboard)); refreshUI(); requestRender(); commit('Colar ajustes'); toast('Ajustes colados'); };
const copySettings = () => { if (!cur()) return; S.clipboard = pick(cur().s, Object.keys(GROUPS).filter(g => g !== 'crop')); toast('Ajustes copiados (sem o recorte)'); };
$('#bCopy').onclick = copySettings; $('#bPaste').onclick = pasteSettings;
$('#bSync').onclick = () => {
  if (!cur() || S.photos.length < 2) return toast('Importe mais de uma foto para sincronizar');
  const set = pick(cur().s, Object.keys(GROUPS).filter(g => g !== 'crop'));
  for (const p of S.photos) if (p !== cur()) { Object.assign(p.s, clone(set)); p.hist = p.hist.slice(0, p.hi + 1); p.hist.push({ label: 'Sincronizado', s: clone(p.s) }); p.hi = p.hist.length - 1; }
  toast(`Ajustes aplicados em ${S.photos.length - 1} foto(s)`);
};
$('#bImport').onclick = $('#bImport2').onclick = $('#bImport3').onclick = () => $('#fileIn').click();
$('#fileIn').onchange = e => { importFiles(e.target.files); e.target.value = ''; };
$('#bUndo').onclick = () => cur() && goHist(cur().hi - 1);
$('#bRedo').onclick = () => cur() && goHist(cur().hi + 1);
$('#bCrop').onclick = () => toggleCrop();
const setBefore = v => { S.before = v; $('#bBefore').classList.toggle('on', v); $('#badge').classList.toggle('hidden', !v); requestRender(); };
$('#bBefore').onclick = () => setBefore(!S.before);
$('#bClip').onclick = () => { S.clip = !S.clip; $('#bClip').classList.toggle('on', S.clip); requestRender(); };
$('#bZoom').onclick = () => { S.zoom = !S.zoom; $('#viewport').classList.toggle('zoom', S.zoom); $('#bZoom').textContent = S.zoom ? 'Ajust.' : '1:1'; layout(); placeCrop(); };
$('#bReset').onclick = () => { if (!cur()) return; cur().s = defaults(); cur().presetId = null; refreshUI(); requestRender(); commit('Redefinir tudo'); renderPresets(); };

// arrastar para mover no zoom 1:1
(() => { const vp = $('#viewport'); let d = null;
  vp.addEventListener('pointerdown', e => { if (!S.zoom || S.tool === 'crop') return; d = { x: e.clientX, y: e.clientY, l: vp.scrollLeft, t: vp.scrollTop }; });
  addEventListener('pointermove', e => { if (d) { vp.scrollLeft = d.l - (e.clientX - d.x); vp.scrollTop = d.t - (e.clientY - d.y); } });
  addEventListener('pointerup', () => d = null);
  vp.addEventListener('dblclick', e => { if (S.tool !== 'crop' && cur() && e.target.id === 'cv') $('#bZoom').click(); });
})();

// celular: abas Ajustes / Presets / Histórico
function setMTab(t) {
  document.body.classList.toggle('m-presets', t === 'presets'); document.body.classList.toggle('m-hist', t === 'hist');
  document.querySelectorAll('#mtabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  requestAnimationFrame(() => { drawCurve(); drawWheels(); });
}
document.querySelectorAll('#mtabs button').forEach(b => b.onclick = () => setMTab(b.dataset.t));

// toque: segurar o dedo na foto mostra o antes (como no Lightroom do celular)
(() => { const cv = $('#cv'); let t = 0, held = false;
  cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch' || S.zoom || S.tool === 'crop' || S.before) return; t = setTimeout(() => { held = true; setBefore(true); }, 220); });
  const up = () => { clearTimeout(t); if (held) { held = false; setBefore(false); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', up);
  cv.addEventListener('contextmenu', e => { if (isTouch) e.preventDefault(); });
})();

addEventListener('keydown', e => {
  if (e.target.matches('input:not([type=range]):not([type=checkbox]), select, textarea') || document.querySelector('dialog[open]')) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? $('#bRedo').click() : $('#bUndo').click(); }
  else if (mod && k === 'y') { e.preventDefault(); $('#bRedo').click(); }
  else if (mod && k === 'c' && !getSelection().toString()) { copySettings(); }
  else if (mod && k === 'v') { pasteSettings(); }
  else if (mod && k === 'e') { e.preventDefault(); $('#bExport').click(); }
  else if (mod && k === 'o') { e.preventDefault(); $('#fileIn').click(); }
  else if (mod) return;
  else if (e.key === '\\') { if (!e.repeat) setBefore(!S.before); }
  else if (k === 'r') toggleCrop();
  else if (k === 'j') $('#bClip').click();
  else if (k === 'z') $('#bZoom').click();
  else if (e.key === 'Enter' || e.key === 'Escape') { if (S.tool === 'crop') toggleCrop(false); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { if (e.target.type === 'range') return; const i = S.photos.indexOf(cur()); const n = S.photos[i + (e.key === 'ArrowRight' ? 1 : -1)]; if (n) select(n); }
});

// arrastar e soltar
(() => { const vp = document.body; let n = 0;
  vp.addEventListener('dragenter', e => { e.preventDefault(); n++; $('#viewport').classList.add('dragover'); });
  vp.addEventListener('dragleave', () => { if (--n <= 0) { n = 0; $('#viewport').classList.remove('dragover'); } });
  vp.addEventListener('dragover', e => e.preventDefault());
  vp.addEventListener('drop', e => { e.preventDefault(); n = 0; $('#viewport').classList.remove('dragover'); if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });
})();
addEventListener('beforeunload', e => { if (S.photos.some(p => p.hi > 0)) { e.preventDefault(); e.returnValue = ''; } });

buildPanels();
renderPresets();
renderHistory();
refreshUI();
window.__revelar = { S, engine, importFiles, env }; // para testes
