// Revelar — motor de revelação na GPU (WebGL2)
// Todo o processamento é determinístico (nada é "inventado" na imagem).

const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision highp float;
out vec4 o;
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin(vec3 c){ c = max(c, 0.0); return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
`;

// ---------- Redução de ruído (bilateral, luminância e cor separadas) ----------
const FS_DENOISE = COMMON + `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uNrL, uNrC, uScale;
vec3 ycc(vec3 c){ float y = luma(c); return vec3(y, (c.b - y) * 0.5389, (c.r - y) * 0.635); }
vec3 rgb(vec3 y){ float r = y.x + y.z / 0.635; float b = y.x + y.y / 0.5389; float g = (y.x - 0.2126 * r - 0.0722 * b) / 0.7152; return vec3(r, g, b); }
void main(){
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c0 = texture(uSrc, uv).rgb;
  if (uNrL < 0.001 && uNrC < 0.001) { o = vec4(c0, 1.0); return; }
  vec3 y0 = ycc(c0);
  float sr = 0.010 + uNrL * 0.075;
  float ss = max(0.6, (0.8 + uNrL * 1.4) * uScale);
  float cs = max(0.8, (1.0 + uNrC * 3.0) * uScale);
  float aY = 0.0, wY = 0.0, wC = 0.0; vec2 aC = vec2(0.0);
  for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
    vec2 d = vec2(float(i), float(j)); float r2 = dot(d, d);
    float yy = luma(texture(uSrc, uv + d * uTexel * ss).rgb);
    float dy = yy - y0.x;
    float w = exp(-r2 / 8.0 - dy * dy / (2.0 * sr * sr));
    aY += yy * w; wY += w;
    vec3 yc = ycc(texture(uSrc, uv + d * uTexel * cs).rgb);
    float dc = yc.x - y0.x;
    float wc = exp(-r2 / 10.0 - dc * dc / 0.02);
    aC += yc.yz * wc; wC += wc;
  }
  float Y = mix(y0.x, aY / wY, clamp(uNrL * 1.6, 0.0, 1.0));
  vec2 C = mix(y0.yz, aC / wC, clamp(uNrC * 2.0, 0.0, 1.0));
  o = vec4(clamp(rgb(vec3(Y, C)), 0.0, 1.0), 1.0);
}`;

// ---------- Desfoque gaussiano separável ----------
const FS_BLUR = COMMON + `
uniform sampler2D uSrc; uniform vec2 uTexel, uDir, uOut; uniform float uSigma;
void main(){
  vec2 uv = gl_FragCoord.xy / uOut;
  int r = int(min(ceil(uSigma * 3.0), 48.0));
  vec3 a = vec3(0.0); float t = 0.0;
  for (int i = -r; i <= r; i++) { float w = exp(-float(i * i) / (2.0 * uSigma * uSigma)); a += texture(uSrc, uv + uDir * uTexel * float(i)).rgb * w; t += w; }
  o = vec4(a / t, 1.0);
}`;

// ---------- Redução 4x (caixa) ----------
const FS_DOWN = COMMON + `
uniform sampler2D uSrc; uniform vec2 uOut;
void main(){
  vec2 uv = gl_FragCoord.xy / uOut; vec2 h = 0.25 / uOut;
  o = vec4((texture(uSrc, uv + vec2(-h.x,-h.y)).rgb + texture(uSrc, uv + vec2(h.x,-h.y)).rgb + texture(uSrc, uv + vec2(-h.x,h.y)).rgb + texture(uSrc, uv + vec2(h.x,h.y)).rgb) * 0.25, 1.0);
}`;

// ---------- Revelação principal ----------
const FS_MAIN = COMMON + `
uniform sampler2D uSrc, uRaw, uBS, uBM, uBL, uLut;
uniform vec2 uOut, uTexel, uOSize; uniform float uFlipOut, uAngle, uSScale; uniform vec4 uCrop;
uniform int uRot; uniform bool uFlipH, uOriginal, uUseLut, uUseHsl, uBW, uClip;
uniform vec3 uWB; uniform float uExposure, uContrast, uHighlights, uShadows, uWhites, uBlacks, uTexture, uClarity, uDehaze, uVibrance, uSaturation;
uniform vec3 uHSL[8];
uniform vec3 uCgS, uCgM, uCgH, uCgG, uCgL; uniform float uCgBlend, uCgBalance;
uniform float uSharpen, uSharpMask, uAi;
uniform float uVig, uVigMid, uVigFeather, uVigRound;
uniform float uGrain, uGrainSize, uGrainRough, uShort;

vec3 rgb2hsl(vec3 c){ float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)); float l = (mx + mn) * 0.5, d = mx - mn, h = 0.0, s = 0.0;
  if (d > 1e-5) { s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0); else if (mx == c.g) h = (c.b - c.r) / d + 2.0; else h = (c.r - c.g) / d + 4.0; h /= 6.0; }
  return vec3(h, s, l); }
float h2r(float p, float q, float t){ t = fract(t); if (t < 1.0/6.0) return p + (q - p) * 6.0 * t; if (t < 0.5) return q; if (t < 2.0/3.0) return p + (q - p) * (2.0/3.0 - t) * 6.0; return p; }
vec3 hsl2rgb(vec3 h){ if (h.y <= 0.0) return vec3(h.z); float q = h.z < 0.5 ? h.z * (1.0 + h.y) : h.z + h.y - h.z * h.y; float p = 2.0 * h.z - q;
  return vec3(h2r(p, q, h.x + 1.0/3.0), h2r(p, q, h.x), h2r(p, q, h.x - 1.0/3.0)); }
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
const float HC[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 270.0, 300.0, 360.0);

void main(){
  vec2 fc = vec2(gl_FragCoord.x, uFlipOut > 0.5 ? uOut.y - gl_FragCoord.y : gl_FragCoord.y);
  vec2 uvo = fc / uOut;
  // recorte + endireitar (gira em torno do centro, com zoom automático sem cantos vazios)
  vec2 q = (uCrop.xy + uvo * uCrop.zw) * uOSize;
  vec2 ctr = uOSize * 0.5; vec2 d = (q - ctr) / uSScale;
  float cs = cos(uAngle), sn = sin(uAngle);
  vec2 ou = (ctr + vec2(cs * d.x + sn * d.y, -sn * d.x + cs * d.y)) / uOSize;
  if (ou.x < 0.0 || ou.y < 0.0 || ou.x > 1.0 || ou.y > 1.0) { o = vec4(0.08, 0.08, 0.08, 1.0); return; }
  if (uFlipH) ou.x = 1.0 - ou.x;
  vec2 uv = ou;
  if (uRot == 1) uv = vec2(ou.y, 1.0 - ou.x); else if (uRot == 2) uv = vec2(1.0 - ou.x, 1.0 - ou.y); else if (uRot == 3) uv = vec2(1.0 - ou.y, ou.x);

  if (uOriginal) { o = vec4(texture(uRaw, uv).rgb, 1.0); return; }

  vec3 c = texture(uSrc, uv).rgb;
  float L0 = luma(c);
  float Ls = luma(texture(uBS, uv).rgb), Lm = luma(texture(uBM, uv).rgb);
  vec3 bl = texture(uBL, uv).rgb; float Ll = luma(bl);

  // detalhes IA: nitidez adaptativa ao contraste (não cria halos nem artefatos)
  if (uAi > 0.001) {
    vec3 a = texture(uSrc, uv + vec2(0.0, -uTexel.y)).rgb, b = texture(uSrc, uv + vec2(-uTexel.x, 0.0)).rgb;
    vec3 e = texture(uSrc, uv + vec2(uTexel.x, 0.0)).rgb, f = texture(uSrc, uv + vec2(0.0, uTexel.y)).rgb;
    vec3 mn = min(c, min(min(a, b), min(e, f))), mx = max(c, max(max(a, b), max(e, f)));
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    vec3 w = amp * (-1.0 / mix(8.0, 4.6, clamp(uAi, 0.0, 1.0)));
    vec3 cas = clamp((c + (a + b + e + f) * w) / (1.0 + 4.0 * w), 0.0, 1.0);
    c = mix(c, cas, clamp(uAi * 1.6, 0.0, 1.0));
  }
  // nitidez com mascaramento de bordas
  if (uSharpen > 0.001) {
    float edge = abs(L0 - Lm) * 6.0;
    float m = uSharpMask > 0.001 ? smoothstep(uSharpMask * 0.35, uSharpMask * 0.35 + 0.08, edge) : 1.0;
    c += (L0 - Ls) * uSharpen * m;
  }

  // linear: balanço de branco, exposição, desembaçar
  vec3 lin = toLin(c) * uWB * exp2(uExposure);
  vec3 blin = toLin(bl) * uWB * exp2(uExposure);
  if (uDehaze > 0.0) { float dc = min(blin.r, min(blin.g, blin.b)); float k = clamp(dc * uDehaze * 0.85, 0.0, 0.8); lin = max((lin - k) / (1.0 - k), 0.0); }
  else if (uDehaze < 0.0) { lin = mix(lin, vec3(0.55) * (0.6 + luma(lin)), -uDehaze * 0.45); }
  c = toSrgb(lin);
  float Lloc = luma(toSrgb(blin));

  // tom
  float L = luma(c), Lo = L;
  L += uShadows * 0.28 * pow(1.0 - smoothstep(0.0, 0.65, mix(L, Lloc, 0.6)), 1.4);
  L += uHighlights * 0.30 * smoothstep(0.3, 1.0, mix(L, Lloc, 0.6));
  L += uWhites * 0.18 * smoothstep(0.45, 1.0, L);
  L += uBlacks * 0.14 * (1.0 - smoothstep(0.0, 0.45, L));
  if (uContrast > 0.0) { float x = clamp(L, 0.0, 1.0); L = mix(L, x * x * (3.0 - 2.0 * x), uContrast * 0.75); }
  else { L = mix(L, 0.46 + (L - 0.46) * 0.45, -uContrast * 0.75); }
  float mid = clamp(1.0 - abs(L - 0.5) * 1.6, 0.0, 1.0);
  L += (L0 - Ll) * uClarity * 0.9 * (0.35 + 0.65 * mid);
  L += (L0 - Lm) * uTexture * 1.1;
  c = Lo > 0.02 ? c * (L / Lo) : c + (L - Lo);
  c = clamp(c, 0.0, 1.0);

  // curva de tons
  if (uUseLut) {
    c = vec3(texture(uLut, vec2(c.r * 0.99609 + 0.00195, 0.25)).r, texture(uLut, vec2(c.g * 0.99609 + 0.00195, 0.25)).r, texture(uLut, vec2(c.b * 0.99609 + 0.00195, 0.25)).r);
    c = vec3(texture(uLut, vec2(c.r * 0.99609 + 0.00195, 0.75)).r, texture(uLut, vec2(c.g * 0.99609 + 0.00195, 0.75)).g, texture(uLut, vec2(c.b * 0.99609 + 0.00195, 0.75)).b);
  }

  // vibração e saturação
  float g = luma(c);
  float sat0 = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float hh = rgb2hsl(c).x;
  float skin = 1.0 - 0.5 * smoothstep(0.0, 0.03, hh) * (1.0 - smoothstep(0.09, 0.13, hh));
  c = mix(vec3(g), c, 1.0 + uVibrance * (1.0 - sat0) * 1.25 * (uVibrance > 0.0 ? skin : 1.0));
  c = mix(vec3(luma(c)), c, 1.0 + uSaturation);
  c = clamp(c, 0.0, 1.0);

  // mistura de cores (HSL)
  if (uUseHsl) {
    vec3 hs = rgb2hsl(c); float hd = hs.x * 360.0; int i0 = 7;
    for (int i = 0; i < 8; i++) { if (hd >= HC[i] && hd < HC[i + 1]) { i0 = i; break; } }
    float t = smoothstep(0.0, 1.0, (hd - HC[i0]) / (HC[i0 + 1] - HC[i0]));
    vec3 adj = uHSL[i0] * (1.0 - t) + uHSL[(i0 + 1) % 8] * t;
    float prot = smoothstep(0.0, 0.25, hs.y);
    hs.x = fract(hs.x + adj.x * 30.0 / 360.0 * prot);
    if (!uBW) hs.y = clamp(hs.y * (1.0 + adj.y), 0.0, 1.0);
    hs.z = clamp(hs.z + adj.z * (uBW ? 0.38 : 0.22) * prot * (1.0 - abs(hs.z * 2.0 - 1.0) * 0.5), 0.0, 1.0);
    c = hsl2rgb(hs);
  }
  if (uBW) c = vec3(luma(c));

  // gradação de cores
  {
    float Lg = luma(c); float p = 0.5 - uCgBalance * 0.3; float w = mix(0.18, 0.55, uCgBlend);
    float ws = 1.0 - smoothstep(p - w, p, Lg), wh = smoothstep(p, p + w, Lg), wm = clamp(1.0 - ws - wh, 0.0, 1.0);
    c += ws * uCgS + wm * uCgM + wh * uCgH + uCgG;
    c += (ws * uCgL.x + wm * uCgL.y + wh * uCgL.z) * 0.25;
    c = clamp(c, 0.0, 1.0);
  }

  // vinheta pós-recorte
  if (abs(uVig) > 0.001) {
    vec2 pp = (uvo - 0.5) * 2.0; float asp = uOut.x / uOut.y;
    pp.x *= mix(1.0, asp, uVigRound * 0.5 + 0.5) / max(asp, 1.0); pp.y *= mix(1.0, 1.0 / asp, uVigRound * 0.5 + 0.5) / max(1.0 / asp, 1.0);
    float r = length(pp) / 1.2; float st = mix(0.05, 0.95, uVigMid); float fe = mix(0.04, 0.9, uVigFeather);
    float v = smoothstep(st - fe * 0.5, st + fe * 0.5, r);
    c = uVig < 0.0 ? c * (1.0 + uVig * v) : mix(c, vec3(1.0), uVig * v);
  }
  // granulação
  if (uGrain > 0.001) {
    vec2 gp = gl_FragCoord.xy * (1000.0 / uShort) / (0.8 + uGrainSize * 3.0);
    float n = mix(vnoise(gp), hash(floor(gp)), uGrainRough * 0.6) - 0.5;
    float Lg = luma(c);
    c += n * uGrain * 0.28 * (0.35 + 0.65 * (1.0 - abs(Lg * 2.0 - 1.0)));
  }
  c = clamp(c, 0.0, 1.0);
  if (uClip) { if (max(c.r, max(c.g, c.b)) >= 0.996) c = vec3(1.0, 0.15, 0.15); else if (max(c.r, max(c.g, c.b)) <= 0.004) c = vec3(0.15, 0.4, 1.0); }
  o = vec4(c, 1.0);
}`;

// ---------- Super Resolução: bicúbica Catmull-Rom + nitidez adaptativa ----------
const FS_UP = COMMON + `
uniform sampler2D uSrc; uniform vec2 uIn, uOut; uniform float uSharp;
vec3 bic(vec2 uv){
  vec2 sp = uv * uIn, tp = floor(sp - 0.5) + 0.5, f = sp - tp;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12;
  vec2 a = (tp - 1.0) / uIn, b = (tp + 2.0) / uIn, m = (tp + o12) / uIn;
  vec3 r = texture(uSrc, vec2(a.x, a.y)).rgb * w0.x * w0.y + texture(uSrc, vec2(m.x, a.y)).rgb * w12.x * w0.y + texture(uSrc, vec2(b.x, a.y)).rgb * w3.x * w0.y;
  r += texture(uSrc, vec2(a.x, m.y)).rgb * w0.x * w12.y + texture(uSrc, vec2(m.x, m.y)).rgb * w12.x * w12.y + texture(uSrc, vec2(b.x, m.y)).rgb * w3.x * w12.y;
  r += texture(uSrc, vec2(a.x, b.y)).rgb * w0.x * w3.y + texture(uSrc, vec2(m.x, b.y)).rgb * w12.x * w3.y + texture(uSrc, vec2(b.x, b.y)).rgb * w3.x * w3.y;
  return clamp(r, 0.0, 1.0);
}
void main(){
  vec2 fc = vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y); vec2 uv = fc / uOut, t = 1.0 / uOut;
  vec3 c = bic(uv), a = bic(uv + vec2(0, -t.y)), b = bic(uv + vec2(-t.x, 0)), e = bic(uv + vec2(t.x, 0)), f = bic(uv + vec2(0, t.y));
  vec3 mn = min(c, min(min(a, b), min(e, f))), mx = max(c, max(max(a, b), max(e, f)));
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
  vec3 w = amp * (-1.0 / mix(8.0, 5.0, uSharp));
  o = vec4(clamp((c + (a + b + e + f) * w) / (1.0 + 4.0 * w), 0.0, 1.0), 1.0);
}`;

// ---------- Curvas ----------
export function monotoneSpline(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const n = p.length;
  if (n < 2) return x => x;
  const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
  const d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return x => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
const isIdentity = pts => pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 1 && pts[1][1] === 1;

export function buildLut(s) {
  const pc = [s.pcShadows, s.pcDarks, s.pcLights, s.pcHighlights].map(v => v / 100);
  const ident = isIdentity(s.curve.rgb) && isIdentity(s.curve.r) && isIdentity(s.curve.g) && isIdentity(s.curve.b) && pc.every(v => !v);
  if (ident) return null;
  const fm = monotoneSpline(s.curve.rgb), fr = monotoneSpline(s.curve.r), fg = monotoneSpline(s.curve.g), fb = monotoneSpline(s.curve.b);
  const centers = [0.125, 0.375, 0.625, 0.875];
  const data = new Uint8Array(256 * 2 * 4);
  let prev = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let y = x;
    for (let k = 0; k < 4; k++) y += pc[k] * 0.16 * Math.exp(-(((x - centers[k]) / 0.17) ** 2)) * Math.min(1, 4 * x * (1 - x) * 1.6);
    y = Math.max(prev, Math.min(1, Math.max(0, y))); prev = y;
    const m = Math.min(1, Math.max(0, fm(y)));
    data.set([m * 255, m * 255, m * 255, 255], i * 4);
    data.set([fr(x) * 255, fg(x) * 255, fb(x) * 255, 255].map(v => Math.min(255, Math.max(0, v))), (256 + i) * 4);
  }
  return data;
}

// ---------- Conversão das configurações para o shader ----------
function hueRgb(h) { const f = n => { const k = (n + h / 30) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; }
function tint(h, s) { const c = hueRgb(h); const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return c.map(v => (v - l) * (s / 100) * 0.22); }
export function wbGains(t, ti) {
  const r = 2 ** (t / 100 * 0.42), b = 2 ** (-t / 100 * 0.42), g = 2 ** (-ti / 100 * 0.32);
  const n = 0.2126 * r + 0.7152 * g + 0.0722 * b; return [r / n, g / n, b / n];
}
export function orientedSize(W, H, rot) { return rot % 2 ? [H, W] : [W, H]; }
export function straightScale(W, H, deg) {
  const a = Math.abs(deg * Math.PI / 180), c = Math.cos(a), s = Math.sin(a);
  return Math.max((W * c + H * s) / W, (W * s + H * c) / H);
}

export class Engine {
  constructor(canvas, preserve = true, opts = {}) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: preserve, antialias: false, alpha: false });
    if (!gl) throw new Error('Seu navegador não suporta WebGL2.');
    this.gl = gl; this.canvas = canvas;
    this.half = !opts.lowMem && !!gl.getExtension('EXT_color_buffer_float'); // lowMem: 8 bits, metade da memória (celular)
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    this.maxOut = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), vp[0], vp[1], this.maxTex);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.P = { den: this.prog(FS_DENOISE), blur: this.prog(FS_BLUR), down: this.prog(FS_DOWN), main: this.prog(FS_MAIN), up: this.prog(FS_UP) };
    this.lut = this.newTex(256, 2, false);
    this.detailKey = '';
  }
  prog(fs) {
    const gl = this.gl, mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return { p, loc: {} };
  }
  newTex(w, h, float = this.half) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { t, fb, w, h };
  }
  free(x) { if (!x) return; this.gl.deleteTexture(x.t); this.gl.deleteFramebuffer(x.fb); }
  setSource(img, fullShort) {
    const gl = this.gl;
    ['raw', 'den', 'tmp', 'bs', 'bm', 'q', 'blT', 'bl', 'mid'].forEach(k => { this.free(this[k]); this[k] = null; });
    const W = img.width, H = img.height; this.W = W; this.H = H;
    this.fullShort = fullShort || Math.min(W, H);
    this.raw = this.newTex(W, H, false);
    gl.bindTexture(gl.TEXTURE_2D, this.raw.t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    for (const k of ['den', 'tmp', 'bs', 'bm']) this[k] = this.newTex(W, H);
    const qw = Math.max(1, Math.round(W / 4)), qh = Math.max(1, Math.round(H / 4));
    for (const k of ['q', 'blT', 'bl']) this[k] = this.newTex(qw, qh);
    this.detailKey = '';
  }
  use(P) { this.gl.useProgram(P.p); this.cur = P; }
  L(n) { const c = this.cur; if (!(n in c.loc)) c.loc[n] = this.gl.getUniformLocation(c.p, n); return c.loc[n]; }
  f(n, ...v) { const l = this.L(n); if (!l) return; const gl = this.gl; [, gl.uniform1f, gl.uniform2f, gl.uniform3f, gl.uniform4f][v.length].call(gl, l, ...v); }
  i(n, v) { const l = this.L(n); if (l) this.gl.uniform1i(l, v); }
  tex(n, unit, t) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); this.i(n, unit); }
  draw(target, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, w, h);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  blur(src, tmp, dst, sigma) {
    this.use(this.P.blur);
    this.f('uTexel', 1 / src.w, 1 / src.h); this.f('uOut', dst.w, dst.h); this.f('uSigma', Math.max(0.4, sigma));
    this.tex('uSrc', 0, src.t); this.f('uDir', 1, 0); this.draw(tmp, tmp.w, tmp.h);
    this.tex('uSrc', 0, tmp.t); this.f('uDir', 0, 1); this.draw(dst, dst.w, dst.h);
  }
  prepare(s) {
    const key = [s.nrLuma, s.nrColor, s.sharpenRadius].join('|');
    if (key === this.detailKey) return;
    this.detailKey = key;
    const sc = Math.min(this.W, this.H) / this.fullShort; // preview é menor que o original
    const short = Math.min(this.W, this.H);
    this.use(this.P.den);
    this.tex('uSrc', 0, this.raw.t); this.f('uTexel', 1 / this.W, 1 / this.H);
    this.f('uNrL', s.nrLuma / 100); this.f('uNrC', s.nrColor / 100); this.f('uScale', sc);
    this.draw(this.den, this.W, this.H);
    this.blur(this.den, this.tmp, this.bs, s.sharpenRadius * sc);
    this.blur(this.den, this.tmp, this.bm, Math.max(1.2, short * 0.0035));
    this.use(this.P.down); this.tex('uSrc', 0, this.den.t); this.f('uOut', this.q.w, this.q.h); this.draw(this.q, this.q.w, this.q.h);
    this.blur(this.q, this.blT, this.bl, Math.max(2, short / 4 * 0.03));
  }
  outputSize(s, cropMode) {
    const [W, H] = orientedSize(this.W, this.H, s.rot);
    const c = cropMode ? { w: 1, h: 1 } : s.crop;
    return [Math.max(1, Math.round(c.w * W)), Math.max(1, Math.round(c.h * H))];
  }
  render(s, o = {}) {
    const gl = this.gl;
    this.prepare(s);
    const [OW, OH] = orientedSize(this.W, this.H, s.rot);
    let [w, h] = this.outputSize(s, o.cropMode);
    if (o.maxSide) { const k = Math.min(1, o.maxSide / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k)); }
    if (!o.target) { if (this.canvas.width !== w) this.canvas.width = w; if (this.canvas.height !== h) this.canvas.height = h; }
    const lut = buildLut(s);
    if (lut) { gl.bindTexture(gl.TEXTURE_2D, this.lut.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut); }
    this.use(this.P.main);
    this.tex('uSrc', 0, this.den.t); this.tex('uRaw', 1, this.raw.t); this.tex('uBS', 2, this.bs.t); this.tex('uBM', 3, this.bm.t); this.tex('uBL', 4, this.bl.t); this.tex('uLut', 5, this.lut.t);
    const cr = o.cropMode ? { x: 0, y: 0, w: 1, h: 1 } : s.crop;
    this.f('uOut', w, h); this.f('uTexel', 1 / this.W, 1 / this.H); this.f('uOSize', OW, OH);
    this.f('uFlipOut', o.target ? 0 : 1); this.f('uAngle', s.angle * Math.PI / 180); this.f('uSScale', straightScale(OW, OH, s.angle));
    this.f('uCrop', cr.x, cr.y, cr.w, cr.h);
    this.i('uRot', s.rot); this.i('uFlipH', s.flipH ? 1 : 0); this.i('uOriginal', o.original ? 1 : 0); this.i('uUseLut', lut ? 1 : 0);
    const hsl = new Float32Array(24); let useHsl = false;
    for (let k = 0; k < 8; k++) { hsl[k * 3] = s.hue[k] / 100; hsl[k * 3 + 1] = s.sat[k] / 100; hsl[k * 3 + 2] = s.lum[k] / 100; if (s.hue[k] || s.sat[k] || s.lum[k]) useHsl = true; }
    const lh = this.L('uHSL[0]'); if (lh) gl.uniform3fv(lh, hsl);
    this.i('uUseHsl', useHsl ? 1 : 0); this.i('uBW', s.bw ? 1 : 0); this.i('uClip', o.clip ? 1 : 0);
    this.f('uWB', ...wbGains(s.temp, s.tint));
    this.f('uExposure', s.exposure);
    for (const k of ['Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks', 'Texture', 'Clarity', 'Dehaze', 'Vibrance', 'Saturation']) this.f('u' + k, s[k[0].toLowerCase() + k.slice(1)] / 100);
    const cg = s.cg;
    this.f('uCgS', ...tint(cg.sh.h, cg.sh.s)); this.f('uCgM', ...tint(cg.mid.h, cg.mid.s)); this.f('uCgH', ...tint(cg.hi.h, cg.hi.s)); this.f('uCgG', ...tint(cg.glob.h, cg.glob.s).map(v => v * 0.7));
    this.f('uCgL', (cg.sh.l + cg.glob.l) / 100, (cg.mid.l + cg.glob.l) / 100, (cg.hi.l + cg.glob.l) / 100);
    this.f('uCgBlend', s.cgBlend / 100); this.f('uCgBalance', s.cgBalance / 100);
    this.f('uSharpen', s.sharpen / 100 * 1.4); this.f('uSharpMask', s.sharpenMask / 100); this.f('uAi', s.aiDetail / 100);
    this.f('uVig', s.vignette / 100); this.f('uVigMid', s.vigMid / 100); this.f('uVigFeather', s.vigFeather / 100); this.f('uVigRound', s.vigRound / 100);
    this.f('uGrain', s.grain / 100); this.f('uGrainSize', s.grainSize / 100); this.f('uGrainRough', s.grainRough / 100); this.f('uShort', Math.min(w, h) * (this.fullShort / Math.min(this.W, this.H)) * (o.maxSide ? 1 : 1));
    this.draw(o.target || null, w, h);
    return [w, h];
  }
  // libera toda a memória da placa de vídeo na hora (o navegador do celular demora a recolher sozinho)
  destroy() {
    ['raw', 'den', 'tmp', 'bs', 'bm', 'q', 'blT', 'bl', 'mid', 'histT', 'lut'].forEach(k => { this.free(this[k]); this[k] = null; });
    this.canvas.width = this.canvas.height = 1;
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  // histograma: renderiza pequeno e lê os pixels
  histogram(s) {
    const [w, h] = this.outputSize(s, false); const k = Math.min(1, 300 / Math.max(w, h));
    const hw = Math.max(1, Math.round(w * k)), hh = Math.max(1, Math.round(h * k));
    if (!this.histT || this.histT.w !== hw || this.histT.h !== hh) { this.free(this.histT); this.histT = this.newTex(hw, hh, false); }
    this.render(s, { target: this.histT, maxSide: 300 });
    const px = new Uint8Array(hw * hh * 4); const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.histT.fb); gl.readPixels(0, 0, hw, hh, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }
  // exportação: renderiza em resolução total; com super resolução, amplia e refina
  renderExport(s, scale = 1) {
    const [w, h] = this.outputSize(s, false);
    if (scale <= 1.001) { this.render(s); return this.canvas; }
    const ow = Math.round(w * scale), oh = Math.round(h * scale);
    this.free(this.mid); this.mid = this.newTex(w, h, false);
    this.render(s, { target: this.mid });
    this.canvas.width = ow; this.canvas.height = oh;
    this.use(this.P.up);
    this.tex('uSrc', 0, this.mid.t); this.f('uIn', w, h); this.f('uOut', ow, oh); this.f('uSharp', 0.35);
    this.draw(null, ow, oh);
    return this.canvas;
  }
}
