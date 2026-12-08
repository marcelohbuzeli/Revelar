// Revelar — "Aprimorar com IA"
// Analisa a foto (exposição, faixa dinâmica, cor, ruído e nitidez) e calcula ajustes
// que corrigem sem distorcer: nada é gerado ou inventado, só realçado o que já existe.

const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const srgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const LIN = new Float32Array(256).map((_, i) => lin(i / 255));

function pixels(img, maxSide) {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  return { d: x.getImageData(0, 0, w, h).data, w, h };
}
function centerCrop(img, size) {
  const w = Math.min(size, img.width), h = Math.min(size, img.height);
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, w, h);
  return { d: x.getImageData(0, 0, w, h).data, w, h };
}

// Estimativa de ruído (método de Immerkær) e de nitidez (variância do laplaciano)
function noiseAndSharpness({ d, w, h }) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let sum = 0, lap = 0, lap2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const v = g[i - w - 1] - 2 * g[i - w] + g[i - w + 1] - 2 * g[i - 1] + 4 * g[i] - 2 * g[i + 1] + g[i + w - 1] - 2 * g[i + w] + g[i + w + 1];
    sum += Math.abs(v);
    const l4 = g[i - w] + g[i - 1] + g[i + 1] + g[i + w] - 4 * g[i];
    lap += l4; lap2 += l4 * l4; n++;
  }
  const sigma = Math.sqrt(Math.PI / 2) * sum / (6 * n);
  const lv = lap2 / n - (lap / n) ** 2;
  // o ruído também infla o laplaciano (variância ≈ 20σ² para ruído branco): desconta
  return { sigma, sharp: Math.max(0, lv - 20 * sigma * sigma) };
}

export async function analyze(previewBitmap, file) {
  const { d, w, h } = pixels(previewBitmap, 640);
  const N = w * h, hist = new Uint32Array(256);
  let logSum = 0, R = 0, G = 0, B = 0, wbN = 0, satSum = 0;
  for (let i = 0; i < N; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const Y = 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
    hist[Math.round(srgb(Y) * 255)]++;
    logSum += Math.log(Y + 1e-4);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    satSum += mx ? (mx - mn) / mx : 0;
    // tons médios pouco saturados servem de referência de cinza
    if (mx > 40 && mx < 235 && (mx - mn) / mx < 0.45) { R += LIN[r]; G += LIN[g]; B += LIN[b]; wbN++; }
  }
  const pct = p => { let acc = 0; const t = p * N; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= t) return i / 255; } return 1; };
  const P = { p005: pct(0.005), p05: pct(0.05), p50: pct(0.5), p95: pct(0.95), p995: pct(0.995) };
  const keyVal = Math.exp(logSum / N);
  let mean = 0, varr = 0; for (let i = 0; i < 256; i++) mean += (i / 255) * hist[i] / N;
  for (let i = 0; i < 256; i++) varr += ((i / 255 - mean) ** 2) * hist[i] / N;
  const std = Math.sqrt(varr), avgSat = satSum / N;

  // ruído/nitidez no recorte central em resolução total (o preview reduzido esconde o ruído)
  let full = null;
  try { full = await createImageBitmap(file); } catch { full = previewBitmap; }
  const ns = noiseAndSharpness(centerCrop(full, 1024));
  if (full !== previewBitmap && full.close) full.close();

  // ---- decisões ----
  const s = {};
  const ev = clamp(Math.log2(0.18 / keyVal) * 0.55, -1.5, 1.6);
  s.exposure = Math.abs(ev) < 0.08 ? 0 : Math.round(ev * 100) / 100;
  const gain = 2 ** s.exposure;
  const after = v => srgb(clamp(lin(v) * gain, 0, 1));
  const hi = after(P.p995), lo = after(P.p005), sh = after(P.p05), top = after(P.p95);
  s.highlights = Math.round(clamp(top > 0.86 ? -(top - 0.8) * 320 : -8, -80, 0));
  s.shadows = Math.round(clamp(sh < 0.12 ? (0.14 - sh) * 380 : 6, 0, 60));
  s.whites = Math.round(clamp((0.97 - hi) * 120, -30, 35));
  s.blacks = Math.round(clamp(-(lo - 0.02) * 180, -35, 12));
  s.contrast = Math.round(clamp((0.22 - std) * 140, -15, 25));
  s.dehaze = P.p005 > 0.12 && std < 0.2 ? Math.round(clamp((P.p005 - 0.08) * 120, 0, 25)) : 0;
  s.vibrance = Math.round(clamp((0.32 - avgSat) * 70, 4, 28));
  s.saturation = 0;
  if (wbN > N * 0.02) {
    const m = (R + G + B) / 3, gr = m / R, gb = m / B, gg = m / G;
    const t = (Math.log2(gr) - Math.log2(gb)) / 2 / 0.42 * 100;
    const ti = -Math.log2(gg / Math.sqrt(gr * gb)) / 0.32 * 100;
    s.temp = Math.abs(t) > 6 ? Math.round(clamp(t * 0.5, -35, 35)) : 0; // só metade: preserva a luz da cena
    s.tint = Math.abs(ti) > 6 ? Math.round(clamp(ti * 0.5, -25, 25)) : 0;
  }
  s.clarity = std < 0.18 ? 10 : 5;
  s.texture = 6;
  // ruído: sigma típico — limpa ~1.5, ruidosa > 4
  const sig = ns.sigma;
  s.nrLuma = Math.round(clamp((sig - 1.6) * 11, 0, 60));
  s.nrColor = Math.round(clamp(18 + sig * 4, 20, 55));
  // detalhes: mais recuperação em fotos macias, menos em fotos já nítidas ou ruidosas
  const soft = ns.sharp < 60 ? 1 : ns.sharp < 200 ? 0.7 : 0.45;
  s.aiDetail = Math.round(clamp(55 * soft - s.nrLuma * 0.2, 15, 70));
  s.sharpen = Math.round(clamp(30 * soft, 10, 40));
  s.sharpenRadius = 1;
  s.sharpenMask = Math.round(clamp(25 + sig * 6, 25, 70)); // protege céu e pele lisos

  const info = {
    exposicao: keyVal < 0.1 ? 'escura' : keyVal > 0.3 ? 'clara' : 'equilibrada',
    contraste: std < 0.18 ? 'baixo' : std > 0.28 ? 'alto' : 'bom',
    ruido: sig < 2 ? 'baixo' : sig < 4 ? 'moderado' : 'alto',
    nitidez: ns.sharp < 60 ? 'macia' : ns.sharp < 200 ? 'média' : 'boa',
    cor: s.temp > 8 ? 'puxando para o azul (corrigido)' : s.temp < -8 ? 'puxando para o amarelo (corrigido)' : 'neutra',
  };
  return { settings: s, info };
}

export const AI_GROUPS = {
  tone: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'dehaze', 'clarity', 'texture', 'vibrance', 'saturation'],
  color: ['temp', 'tint'],
  noise: ['nrLuma', 'nrColor'],
  detail: ['aiDetail', 'sharpen', 'sharpenRadius', 'sharpenMask'],
};
