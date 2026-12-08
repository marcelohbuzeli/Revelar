// Revelar — configurações, presets e compatibilidade com Lightroom (.xmp / .lrtemplate)

const id = () => [[0, 0], [1, 1]];
export const DEF = {
  temp: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
  texture: 0, clarity: 0, dehaze: 0, vibrance: 0, saturation: 0,
  curve: { rgb: id(), r: id(), g: id(), b: id() }, pcHighlights: 0, pcLights: 0, pcDarks: 0, pcShadows: 0,
  hue: Array(8).fill(0), sat: Array(8).fill(0), lum: Array(8).fill(0), bw: false,
  cg: { sh: { h: 0, s: 0, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 0, s: 0, l: 0 }, glob: { h: 0, s: 0, l: 0 } }, cgBlend: 50, cgBalance: 0,
  sharpen: 0, sharpenRadius: 1, sharpenMask: 0, nrLuma: 0, nrColor: 0, aiDetail: 0,
  vignette: 0, vigMid: 50, vigFeather: 50, vigRound: 0, grain: 0, grainSize: 25, grainRough: 50,
  crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'orig', angle: 0, rot: 0, flipH: false,
};
export const defaults = () => structuredClone(DEF);

export const GROUPS = {
  wb: { name: 'Balanço de branco', keys: ['temp', 'tint'] },
  tone: { name: 'Tom', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
  presence: { name: 'Presença', keys: ['texture', 'clarity', 'dehaze', 'vibrance', 'saturation'] },
  curve: { name: 'Curva de tons', keys: ['curve', 'pcHighlights', 'pcLights', 'pcDarks', 'pcShadows'] },
  hsl: { name: 'Mistura de cores / P&B', keys: ['hue', 'sat', 'lum', 'bw'] },
  grading: { name: 'Gradação de cores', keys: ['cg', 'cgBlend', 'cgBalance'] },
  detail: { name: 'Detalhe (nitidez e ruído)', keys: ['sharpen', 'sharpenRadius', 'sharpenMask', 'nrLuma', 'nrColor', 'aiDetail'] },
  effects: { name: 'Efeitos (vinheta e granulação)', keys: ['vignette', 'vigMid', 'vigFeather', 'vigRound', 'grain', 'grainSize', 'grainRough'] },
  crop: { name: 'Recorte e geometria', keys: ['crop', 'aspect', 'angle', 'rot', 'flipH'] },
};
export const LOOK = ['wb', 'tone', 'presence', 'curve', 'hsl', 'grading', 'effects'];

export function pick(s, groups) {
  const out = {};
  for (const g of groups) for (const k of GROUPS[g].keys) out[k] = structuredClone(s[k]);
  return out;
}
export function applyPreset(cur, preset) {
  const s = structuredClone(cur);
  const d = defaults();
  for (const g of preset.groups || LOOK) for (const k of GROUPS[g].keys) s[k] = structuredClone(d[k]);
  for (const [k, v] of Object.entries(preset.settings)) if (k in d) s[k] = structuredClone(v);
  return s;
}
export function groupsOf(settings) {
  return Object.keys(GROUPS).filter(g => GROUPS[g].keys.some(k => k in settings));
}

// presets de visual: só mexem no balanço de branco se definirem temperatura/matiz
const P = (name, group, settings) => ({ id: 'b-' + name, name, group, settings, builtin: true, groups: LOOK.filter(g => g !== 'wb' || 'temp' in settings || 'tint' in settings) });
const H = (arr) => { const a = Array(8).fill(0); for (const [i, v] of Object.entries(arr)) a[i] = v; return a; };
// índices HSL: 0 vermelho, 1 laranja, 2 amarelo, 3 verde, 4 água, 5 azul, 6 roxo, 7 magenta
export const BUILTIN = [
  P('Natural vívido', 'Cor', { contrast: 12, highlights: -20, shadows: 15, clarity: 8, vibrance: 28, saturation: 3 }),
  P('Limpo (Instagram)', 'Cor', { exposure: 0.2, highlights: -30, shadows: 25, whites: 10, blacks: -5, clarity: 5, vibrance: 15, temp: 3 }),
  P('Retrato suave', 'Retrato', { highlights: -15, shadows: 10, texture: -18, clarity: -6, vibrance: 8, saturation: -4, temp: 4, hue: H({ 1: -4 }), lum: H({ 1: 10 }), sat: H({ 1: -6 }) }),
  P('Pele luminosa', 'Retrato', { exposure: 0.15, highlights: -25, shadows: 12, whites: 6, texture: -10, vibrance: 6, lum: H({ 0: 6, 1: 14, 2: 6 }), sat: H({ 1: -8 }), cg: { sh: { h: 0, s: 0, l: 0 }, mid: { h: 30, s: 8, l: 0 }, hi: { h: 40, s: 6, l: 0 }, glob: { h: 0, s: 0, l: 0 } } }),
  P('Filme quente', 'Filme', { temp: 14, contrast: 8, saturation: -10, curve: { rgb: [[0, 0.06], [0.25, 0.24], [0.75, 0.78], [1, 0.96]], r: id(), g: id(), b: id() }, grain: 22, grainSize: 30, vignette: -14, cg: { sh: { h: 190, s: 12, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 40, s: 15, l: 0 }, glob: { h: 0, s: 0, l: 0 } } }),
  P('Matte', 'Filme', { contrast: -8, saturation: -14, clarity: 5, curve: { rgb: [[0, 0.1], [0.5, 0.5], [1, 0.94]], r: id(), g: id(), b: id() } }),
  P('Teal & Orange', 'Cinema', { contrast: 15, highlights: -15, hue: H({ 1: -5, 4: 10, 5: -12 }), sat: H({ 1: 15, 3: -25, 5: 12 }), cg: { sh: { h: 195, s: 22, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 35, s: 16, l: 0 }, glob: { h: 0, s: 0, l: 0 } } }),
  P('Moody', 'Cinema', { exposure: -0.3, contrast: 20, highlights: -40, shadows: -8, blacks: -10, clarity: 14, vibrance: 6, saturation: -20, sat: H({ 3: -30, 2: -15 }), lum: H({ 3: -20 }), vignette: -25 }),
  P('Dourado (pôr do sol)', 'Cor', { temp: 24, tint: 5, vibrance: 10, highlights: -15, cg: { sh: { h: 0, s: 0, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 40, s: 20, l: 0 }, glob: { h: 0, s: 0, l: 0 } } }),
  P('Frio editorial', 'Cor', { temp: -18, contrast: 10, saturation: -8, whites: 8, cg: { sh: { h: 220, s: 15, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 0, s: 0, l: 0 }, glob: { h: 0, s: 0, l: 0 } } }),
  P('P&B clássico', 'Preto e branco', { bw: true, contrast: 25, clarity: 15, lum: H({ 1: 10, 5: -20 }) }),
  P('P&B alto contraste', 'Preto e branco', { bw: true, contrast: 50, blacks: -20, whites: 20, clarity: 25, grain: 15 }),
  P('P&B suave', 'Preto e branco', { bw: true, contrast: -10, highlights: -20, curve: { rgb: [[0, 0.08], [0.5, 0.52], [1, 0.95]], r: id(), g: id(), b: id() } }),
];

// ---------- Lightroom: importação ----------
const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const MAP = {
  Exposure2012: 'exposure', Exposure: 'exposure', Contrast2012: 'contrast', Highlights2012: 'highlights', Shadows2012: 'shadows',
  Whites2012: 'whites', Blacks2012: 'blacks', Texture: 'texture', Clarity2012: 'clarity', Clarity: 'clarity', Dehaze: 'dehaze',
  Vibrance: 'vibrance', Saturation: 'saturation', IncrementalTemperature: 'temp', IncrementalTint: 'tint',
  ParametricShadows: 'pcShadows', ParametricDarks: 'pcDarks', ParametricLights: 'pcLights', ParametricHighlights: 'pcHighlights',
  Sharpness: 'sharpen', SharpenRadius: 'sharpenRadius', SharpenEdgeMasking: 'sharpenMask', LuminanceSmoothing: 'nrLuma', ColorNoiseReduction: 'nrColor',
  PostCropVignetteAmount: 'vignette', PostCropVignetteMidpoint: 'vigMid', PostCropVignetteFeather: 'vigFeather', PostCropVignetteRoundness: 'vigRound',
  GrainAmount: 'grain', GrainSize: 'grainSize', GrainFrequency: 'grainRough', ColorGradeBlending: 'cgBlend', ColorGradeBalance: 'cgBalance', SplitToningBalance: 'cgBalance',
};
const clampN = (v, a, b) => Math.max(a, Math.min(b, v));

function fromKeyValues(kv, curves = {}) {
  const s = {};
  const num = k => (k in kv ? parseFloat(String(kv[k]).replace('+', '')) : undefined);
  for (const [lk, ok] of Object.entries(MAP)) { const v = num(lk); if (v !== undefined && !isNaN(v)) s[ok] = v; }
  if (s.sharpen !== undefined) s.sharpen = clampN(s.sharpen, 0, 150);
  if (s.grainRough !== undefined) s.grainRough = clampN(s.grainRough, 0, 100);
  // temperatura absoluta (Kelvin) de presets de RAW → aproximação relativa
  if (s.temp === undefined && num('Temperature') !== undefined) s.temp = clampN((num('Temperature') - 5500) / 35, -100, 100);
  if (s.tint === undefined && num('Tint') !== undefined) s.tint = clampN(num('Tint') / 1.5, -100, 100);
  const h = [], sa = [], l = []; let anyHsl = false;
  BANDS.forEach((b, i) => {
    const a = num('HueAdjustment' + b), c = num('SaturationAdjustment' + b), d = num('LuminanceAdjustment' + b), g = num('GrayMixer' + b);
    h[i] = a || 0; sa[i] = c || 0; l[i] = d !== undefined ? d : (g || 0);
    if (a !== undefined || c !== undefined || d !== undefined || g !== undefined) anyHsl = true;
  });
  if (anyHsl) { s.hue = h; s.sat = sa; s.lum = l; }
  const gray = kv.ConvertToGrayscale; if (gray !== undefined) s.bw = String(gray).toLowerCase() === 'true';
  const cg = { sh: { h: 0, s: 0, l: 0 }, mid: { h: 0, s: 0, l: 0 }, hi: { h: 0, s: 0, l: 0 }, glob: { h: 0, s: 0, l: 0 } }; let anyCg = false;
  for (const [lr, k] of [['Shadow', 'sh'], ['Midtone', 'mid'], ['Highlight', 'hi'], ['Global', 'glob']]) {
    for (const [p, q] of [['Hue', 'h'], ['Sat', 's'], ['Lum', 'l']]) { const v = num(`ColorGrade${lr}${p}`); if (v !== undefined) { cg[k][q] = v; anyCg = true; } }
  }
  if (!anyCg) for (const [lr, k] of [['Shadow', 'sh'], ['Highlight', 'hi']]) {
    const hh = num(`SplitToning${lr}Hue`), ss = num(`SplitToning${lr}Saturation`);
    if (hh !== undefined || ss !== undefined) { cg[k].h = hh || 0; cg[k].s = ss || 0; anyCg = true; }
  }
  if (anyCg) s.cg = cg;
  if (s.cgBalance !== undefined && kv.ColorGradeBalance === undefined && kv.SplitToningBalance !== undefined) s.cgBalance = num('SplitToningBalance');
  const toPts = arr => arr && arr.length >= 2 ? arr.map(([x, y]) => [x / 255, y / 255]) : null;
  const cv = { rgb: toPts(curves.ToneCurvePV2012), r: toPts(curves.ToneCurvePV2012Red), g: toPts(curves.ToneCurvePV2012Green), b: toPts(curves.ToneCurvePV2012Blue) };
  if (cv.rgb || cv.r || cv.g || cv.b) s.curve = { rgb: cv.rgb || id(), r: cv.r || id(), g: cv.g || id(), b: cv.b || id() };
  return s;
}

export function parseXmp(text, fileName) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XMP inválido');
  const NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
  const kv = {}, curves = {};
  for (const el of doc.getElementsByTagNameNS('*', 'Description')) {
    for (const a of el.attributes) if (a.namespaceURI === NS) kv[a.localName] = a.value;
    for (const ch of el.children) if (ch.namespaceURI === NS) {
      const lis = [...ch.getElementsByTagNameNS('*', 'li')];
      if (/^ToneCurvePV2012/.test(ch.localName)) curves[ch.localName] = lis.map(li => li.textContent.split(',').map(Number));
      else if (ch.localName === 'Name') kv.__name = lis[0]?.textContent || ch.textContent;
      else if (ch.localName === 'Group') kv.__group = lis[0]?.textContent || ch.textContent;
      else if (!ch.children.length) kv[ch.localName] = ch.textContent;
    }
  }
  const settings = fromKeyValues(kv, curves);
  if (!Object.keys(settings).length) throw new Error('Nenhum ajuste reconhecido neste preset');
  return { name: (kv.__name || kv.Name || fileName.replace(/\.[^.]+$/, '')).trim(), group: kv.__group || 'Importados', settings, groups: groupsOf(settings) };
}

export function parseLrtemplate(text, fileName) {
  const kv = {}; const re = /\b([A-Za-z0-9]+)\s*=\s*("?)([-+]?[\d.]+|true|false)\2\s*,/g; let m;
  while ((m = re.exec(text))) kv[m[1]] = m[3];
  const curves = {}; const cm = /ToneCurvePV2012\s*=\s*\{([^}]*)\}/.exec(text);
  if (cm) { const n = cm[1].match(/[-\d.]+/g).map(Number); const pts = []; for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]); curves.ToneCurvePV2012 = pts; }
  const nm = /title\s*=\s*(?:ZSTR\s*)?"([^"]+)"/.exec(text);
  const settings = fromKeyValues(kv, curves);
  if (!Object.keys(settings).length) throw new Error('Nenhum ajuste reconhecido neste preset');
  return { name: nm ? nm[1] : fileName.replace(/\.[^.]+$/, ''), group: 'Importados', settings, groups: groupsOf(settings) };
}

// ---------- Lightroom: exportação (.xmp compatível) ----------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sign = v => (v > 0 ? '+' : '') + (Math.round(v * 100) / 100);
export function toXmp(preset) {
  const s = preset.settings, at = [];
  const rev = Object.fromEntries(Object.entries(MAP).filter(([k]) => !['Exposure', 'Clarity', 'SplitToningBalance'].includes(k)).map(([a, b]) => [b, a]));
  for (const [k, v] of Object.entries(s)) if (rev[k] && typeof v === 'number') at.push(`crs:${rev[k]}="${['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'clarity', 'vibrance', 'saturation', 'dehaze', 'texture', 'temp', 'tint'].includes(k) ? sign(v) : v}"`);
  if (s.hue || s.sat || s.lum) BANDS.forEach((b, i) => at.push(`crs:HueAdjustment${b}="${s.hue?.[i] || 0}"`, `crs:SaturationAdjustment${b}="${s.sat?.[i] || 0}"`, `crs:LuminanceAdjustment${b}="${s.lum?.[i] || 0}"`));
  if ('bw' in s) at.push(`crs:ConvertToGrayscale="${s.bw ? 'True' : 'False'}"`);
  if (s.cg) for (const [lr, k] of [['Shadow', 'sh'], ['Midtone', 'mid'], ['Highlight', 'hi'], ['Global', 'glob']]) at.push(`crs:ColorGrade${lr}Hue="${Math.round(s.cg[k].h)}"`, `crs:ColorGrade${lr}Sat="${Math.round(s.cg[k].s)}"`, `crs:ColorGrade${lr}Lum="${Math.round(s.cg[k].l)}"`);
  const seq = (name, pts) => `<crs:${name}><rdf:Seq>${pts.map(([x, y]) => `<rdf:li>${Math.round(x * 255)}, ${Math.round(y * 255)}</rdf:li>`).join('')}</rdf:Seq></crs:${name}>`;
  const curves = s.curve ? [seq('ToneCurvePV2012', s.curve.rgb), seq('ToneCurvePV2012Red', s.curve.r), seq('ToneCurvePV2012Green', s.curve.g), seq('ToneCurvePV2012Blue', s.curve.b)].join('\n   ') : '';
  const uuid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Revelar">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal" crs:Cluster="" crs:UUID="${uuid}" crs:SupportsAmount="False" crs:SupportsColor="True" crs:SupportsMonochrome="True"
   crs:SupportsHighDynamicRange="True" crs:SupportsNormalDynamicRange="True" crs:SupportsSceneReferred="True" crs:SupportsOutputReferred="True"
   crs:CameraModelRestriction="" crs:Copyright="" crs:ContactInfo="" crs:Version="15.0" crs:ProcessVersion="11.0" crs:HasSettings="True"
   ${at.join('\n   ')}>
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">${esc(preset.name)}</rdf:li></rdf:Alt></crs:Name>
   <crs:ShortName><rdf:Alt><rdf:li xml:lang="x-default"/></rdf:Alt></crs:ShortName>
   <crs:SortName><rdf:Alt><rdf:li xml:lang="x-default"/></rdf:Alt></crs:SortName>
   <crs:Group><rdf:Alt><rdf:li xml:lang="x-default">${esc(preset.group || 'Revelar')}</rdf:li></rdf:Alt></crs:Group>
   <crs:Description><rdf:Alt><rdf:li xml:lang="x-default"/></rdf:Alt></crs:Description>
   ${curves}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
}
