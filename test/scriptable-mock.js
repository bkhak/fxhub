// 가짜 Scriptable 환경: 위젯 스크립트를 크기별로 실행하고, 쓰지 않는 API 이름을 쓰면 오류로 잡음. 결과를 HTML로 그려 미리보기.
'use strict';
const fs = require('fs');
const strict = (name, obj, props, methods) => new Proxy(obj, {
  get(t, k) {
    if (k === '__raw') return t;
    if (typeof k === 'symbol' || ['then', 'toJSON', 'inspect', '_', 'kind', 'children'].includes(k)) return t[k];
    if (methods.includes(k)) return t[k].bind(t);
    if (props.includes(k)) return t[k];
    throw new Error(`${name}에 없는 멤버: ${String(k)}`);
  },
  set(t, k, v) { if (!props.includes(k)) throw new Error(`${name}에 없는 속성: ${String(k)}`); t[k] = v; return true; },
});
const rgba = (hex, a) => (a == null || a >= 1 ? hex : `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`);
class Color { constructor(hex, a) { this.hex = rgba(hex, a); this.dark = this.hex; } static dynamic(l, d) { const c = new Color('#000000'); c.hex = l.hex; c.dark = d.hex; return c; } }
// 이미지: 앱 아이콘(PNG 데이터)과 SF Symbols — 미리보기에서는 PNG는 그대로, 심볼은 비슷한 글자로 그림
const SYM = { 'house.fill': '⌂', 'briefcase.fill': '▣', scissors: '✂', 'car.fill': '🚗', 'heart.fill': '♥', 'checkmark.circle.fill': '✓' };
const Data = { fromBase64String: (b) => ({ b64: b }) };
const Image = { fromData: (d) => ({ png: d.b64 }) };
const SFSymbol = { named: (n) => (n in SYM ? strict('SFSymbol', { name: n, image: { sym: n }, applyFont() {} }, ['name', 'image'], ['applyFont']) : null) };
function mkImage(img) { if (!img || !(img.png || img.sym || img.svg)) throw new Error('addImage에 이미지가 아님'); const o = { _: { kind: 'image', img }, imageSize: null, tintColor: null, cornerRadius: 0, imageOpacity: 1 };
  return strict('WidgetImage', o, ['imageSize', 'tintColor', 'cornerRadius', 'imageOpacity', 'resizable', 'containerRelativeShape', 'url'], []); }

// 그리기(DrawContext): 명령을 SVG로 기록
class Point { constructor(x, y) { this.x = x; this.y = y; } }
class Rect { constructor(x, y, w, h) { this.x = x; this.y = y; this.width = w; this.height = h; } }
class Path { constructor() { this.d = ''; } move(p) { this.d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`; } addLine(p) { this.d += `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`; } closeSubpath() { this.d += 'Z'; } }
const fillOf = c => (c ? c.hex : '#000');
class DrawContext {
  constructor() { const o = { ops: [], size: null, opaque: true, respectScreenScale: false, fill: null, stroke: null, lw: 1, path: null,
    setFillColor(c) { this.fill = c; }, setStrokeColor(c) { this.stroke = c; }, setLineWidth(n) { this.lw = n; }, addPath(p) { this.path = p; },
    fillPath() { this.ops.push(`<path d="${this.path.d}" fill="${fillOf(this.fill)}"/>`); },
    strokePath() { this.ops.push(`<path d="${this.path.d}" fill="none" stroke="${fillOf(this.stroke)}" stroke-width="${this.lw}" stroke-linejoin="round" stroke-linecap="round"/>`); },
    fillRect(r) { this.ops.push(`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${fillOf(this.fill)}"/>`); },
    fillEllipse(r) { if (!(r instanceof Rect)) throw new Error('fillEllipse에 Rect가 아님'); this.ops.push(`<ellipse cx="${r.x + r.width / 2}" cy="${r.y + r.height / 2}" rx="${r.width / 2}" ry="${r.height / 2}" fill="${fillOf(this.fill)}"/>`); },
    getImage() { if (!this.size) throw new Error('size 없음'); return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${this.size.width}" height="${this.size.height}" viewBox="0 0 ${this.size.width} ${this.size.height}">${this.ops.join('')}</svg>`, w: this.size.width, h: this.size.height }; } };
    return strict('DrawContext', o, ['ops', 'size', 'opaque', 'respectScreenScale', 'fill', 'stroke', 'lw', 'path'], ['setFillColor', 'setStrokeColor', 'setLineWidth', 'addPath', 'fillPath', 'strokePath', 'fillRect', 'fillEllipse', 'getImage']); }
}
class LinearGradient { constructor() { return strict('LinearGradient', { colors: [], locations: [], startPoint: null, endPoint: null }, ['colors', 'locations', 'startPoint', 'endPoint'], []); } }
const svgUrl = im => `url('data:image/svg+xml;utf8,${encodeURIComponent(im.svg)}')`;
class Size { constructor(w, h) { this.width = w; this.height = h; } }
const FONT_NAMES = ['systemFont', 'ultraLightSystemFont', 'thinSystemFont', 'lightSystemFont', 'regularSystemFont', 'mediumSystemFont', 'semiboldSystemFont', 'boldSystemFont', 'heavySystemFont', 'blackSystemFont', 'italicSystemFont',
  'ultraLightRoundedSystemFont', 'thinRoundedSystemFont', 'lightRoundedSystemFont', 'regularRoundedSystemFont', 'mediumRoundedSystemFont', 'semiboldRoundedSystemFont', 'boldRoundedSystemFont', 'heavyRoundedSystemFont', 'blackRoundedSystemFont',
  ...['ultraLight', 'thin', 'light', 'regular', 'medium', 'semibold', 'bold', 'heavy', 'black'].map(w => w + 'MonospacedSystemFont')];
const WEIGHT = { systemFont: 400, semiboldSystemFont: 600, boldSystemFont: 700, heavyRoundedSystemFont: 800, mediumSystemFont: 500,
  mediumMonospacedSystemFont: 500, semiboldMonospacedSystemFont: 600, boldMonospacedSystemFont: 700, blackMonospacedSystemFont: 900 };
const Font = new Proxy({}, { get: (t, k) => { if (!FONT_NAMES.includes(k)) throw new Error('Font에 없는 함수: ' + k); return (size) => ({ name: k, size, weight: WEIGHT[k] || 400 }); } });
const CONTAINER_M = ['addText', 'addDate', 'addImage', 'addSpacer', 'addStack', 'setPadding', 'useDefaultPadding'];
function mkText(s) { const o = { _: { kind: 'text', s }, text: s, textColor: null, font: null, textOpacity: 1, lineLimit: 0, minimumScaleFactor: 1, url: null, align: 'left',
  leftAlignText() { this.align = 'left'; }, centerAlignText() { this.align = 'center'; }, rightAlignText() { this.align = 'right'; } };
  return strict('WidgetText', o, ['text', 'textColor', 'font', 'textOpacity', 'lineLimit', 'minimumScaleFactor', 'url', 'shadowColor', 'shadowRadius', 'shadowOffset', 'align'], ['leftAlignText', 'centerAlignText', 'rightAlignText']); }
function container(o) {
  o.children = [];
  o.addText = function (s) { const t = mkText(s); this.children.push(t); return t; };
  o.addSpacer = function (n) { const sp = { kind: 'spacer', length: n }; this.children.push(sp); return sp; };
  o.addStack = function () { const st = mkStack(); this.children.push(st); return st; };
  o.addImage = function (img) { const i = mkImage(img); this.children.push(i); return i; };
  o.addDate = function () { throw new Error('시험에서 안 씀'); };
  o.setPadding = function (t, l, b, r) { this.padding = [t, l, b, r]; };
  o.useDefaultPadding = function () { this.padding = null; };
  return o;
}
function mkStack() {
  const o = container({ kind: 'stack', dir: 'row', align: 'center', spacing: 0, size: null, backgroundColor: null, cornerRadius: 0, url: null, padding: null,
    layoutHorizontally() { this.dir = 'row'; }, layoutVertically() { this.dir = 'col'; },
    topAlignContent() { this.align = 'start'; }, centerAlignContent() { this.align = 'center'; }, bottomAlignContent() { this.align = 'end'; } });
  return strict('WidgetStack', o, ['kind', 'dir', 'align', 'spacing', 'size', 'backgroundColor', 'cornerRadius', 'url', 'padding', 'children', 'borderWidth', 'borderColor', 'backgroundImage', 'backgroundGradient'],
    [...CONTAINER_M, 'layoutHorizontally', 'layoutVertically', 'topAlignContent', 'centerAlignContent', 'bottomAlignContent']);
}
let lastWidget = null;
class ListWidget {
  constructor() {
    const o = container({ kind: 'widget', dir: 'col', backgroundColor: null, url: null, refreshAfterDate: null, spacing: 0, padding: null, addAccessoryWidgetBackground: false,
      presentSmall() { lastWidget = this; return Promise.resolve(); }, presentMedium() { lastWidget = this; return Promise.resolve(); }, presentLarge() { lastWidget = this; return Promise.resolve(); } });
    return strict('ListWidget', o, ['kind', 'dir', 'backgroundColor', 'url', 'refreshAfterDate', 'spacing', 'padding', 'addAccessoryWidgetBackground', 'children', 'backgroundImage', 'backgroundGradient'],
      [...CONTAINER_M, 'presentSmall', 'presentMedium', 'presentLarge']);
  }
}
async function run(code, env) {
  lastWidget = null;
  const store = env.keychain || {};
  const g = {
    Color, Size, Font, ListWidget, Data, Image, SFSymbol, DrawContext, Path, Point, Rect, LinearGradient,
    config: { runsInWidget: env.widget, runsInApp: !env.widget, widgetFamily: env.family },
    args: { widgetParameter: env.param || null },
    Keychain: { contains: k => k in store, get: k => store[k], set: (k, v) => { store[k] = v; }, remove: k => { delete store[k]; } },
    Pasteboard: { paste: () => env.clipboard || '' },
    Request: class { constructor(url) { this.url = url; this.timeoutInterval = 60; env.requests.push(url); } async loadJSON() { return env.respond(this.url); } },
    FileManager: { local: () => ({ documentsDirectory: () => '/docs', joinPath: (a, b) => a + '/' + b, writeString: (p, s) => { env.files[p] = s; }, readString: p => env.files[p], fileExists: p => p in env.files }) },
    Alert: class { constructor() { this.actions = []; this.fields = []; } addTextField(ph, v) { this.fields.push(v || ''); } addAction(a) { this.actions.push(a); } addCancelAction() {} async presentAlert() { env.alerts.push({ title: this.title, message: this.message, actions: this.actions, fields: this.fields }); return env.answers.length ? env.answers.shift() : -1; } textFieldValue(i) { return env.fieldOverride != null ? env.fieldOverride : this.fields[i]; } },
    Script: { setWidget: w => { lastWidget = w; }, complete: () => {}, name: () => '환율지기 위젯' },
  };
  const fn = new Function(...Object.keys(g), '"use strict"; return (async () => {\n' + code + '\n})();');
  await fn(...Object.values(g));
  return lastWidget;
}
// ---- HTML 미리보기 (대략적인 배치) ----
const SIZES = { small: [158, 158], medium: [338, 158], large: [338, 354], accessoryRectangular: [158, 70], accessoryCircular: [70, 70], accessoryInline: [240, 22] };
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function html(node, dark, lock) {
  node = node.__raw || node;
  const col = c => (c ? (dark ? c.dark : c.hex) : (lock ? '#fff' : (dark ? '#f2f2f2' : '#191919')));
  if (node.kind === 'spacer') return node.length == null ? '<div style="flex:1 1 0;min-width:0;min-height:0"></div>' : `<div style="flex:0 0 ${node.length}px"></div>`;
  const n = node;
  if (n._ && n._.kind === 'image') {
    const sz = n.imageSize || { width: 16, height: 16 }; const im = n._.img;
    if (im.svg) return `<img src="data:image/svg+xml;utf8,${encodeURIComponent(im.svg)}" style="width:${sz.width}px;height:${sz.height}px;flex:0 0 auto">`;
    if (im.png) return `<img src="data:image/png;base64,${im.png}" style="width:${sz.width}px;height:${sz.height}px;flex:0 0 auto">`;
    return `<div style="width:${sz.width}px;height:${sz.height}px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;font-size:${sz.height * 0.95}px;line-height:1;color:${col(n.tintColor)}">${SYM[im.sym]}</div>`;
  }
  if (n._ && n._.kind === 'text') {
    const f = n.font || { size: 14, weight: 400 };
    const clamp = n.lineLimit === 1 ? 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' : `display:-webkit-box;-webkit-line-clamp:${n.lineLimit || 9};-webkit-box-orient:vertical;overflow:hidden;`;
    return `<div style="font-size:${f.size}px;font-weight:${f.weight};line-height:1.2;color:${col(n.textColor)};text-align:${n.align};${clamp}${f.name.includes('Rounded') ? 'font-family:ui-rounded,-apple-system,sans-serif;' : ''}${f.name.includes('Monospaced') ? "font-family:'DejaVu Sans Mono','Noto Sans Mono',monospace,'Noto Sans CJK KR','Noto Color Emoji';letter-spacing:-0.02em;" : ''}opacity:${n.textOpacity};min-width:0">${esc(n.text)}</div>`;
  }
  const dir = n.dir === 'row' ? 'row' : 'column';
  const al = { start: 'flex-start', center: 'center', end: 'flex-end' }[n.align] || (dir === 'row' ? 'center' : 'stretch');
  const sz = n.size ? `${n.size.width ? `width:${n.size.width}px;flex:0 0 ${n.size.width}px;` : ''}${n.size.height ? `height:${n.size.height}px;` : ''}` : '';
  const pad = n.padding ? `padding:${n.padding[0]}px ${n.padding[3]}px ${n.padding[2]}px ${n.padding[1]}px;` : '';
  const inner = n.children.map(c => html(c, dark, lock)).join('');
  const st = `display:flex;flex-direction:${dir};align-items:${dir === 'column' ? 'stretch' : al};gap:${n.spacing || 0}px;${sz}${pad}${n.backgroundColor ? `background:${col(n.backgroundColor)};` : ''}${n.cornerRadius ? `border-radius:${n.cornerRadius}px;` : ''}${n.borderWidth ? `border:${n.borderWidth}px solid ${col(n.borderColor)};` : ''}min-width:0;`;
  if (n.kind === 'widget') return inner;
  return `<div style="${st}${dir === 'row' ? '' : 'flex:' + (n.size && n.size.width ? '0 0 auto' : '1 1 auto') + ';'}">${inner}</div>`;
}
function page(widget, family, dark) {
  widget = widget.__raw || widget;
  const [w, h] = SIZES[family]; const lock = family.startsWith('accessory');
  const bg = lock ? (family === 'accessoryCircular' && widget.addAccessoryWidgetBackground ? (widget.backgroundImage ? `center/100% 100% no-repeat ${svgUrl(widget.backgroundImage)}, rgba(255,255,255,.18)` : 'rgba(255,255,255,.18)') : 'transparent') : (widget.backgroundImage ? `center/100% 100% no-repeat ${svgUrl(widget.backgroundImage)}` : widget.backgroundGradient ? `linear-gradient(${widget.backgroundGradient.colors.map(c => c.hex).join(',')})` : (dark ? widget.backgroundColor.dark : widget.backgroundColor.hex));
  const pad = widget.padding ? `${widget.padding[0]}px ${widget.padding[3]}px ${widget.padding[2]}px ${widget.padding[1]}px` : (lock ? '0' : '16px');
  return `<div style="width:${w}px;height:${h}px;box-sizing:border-box;padding:${pad};border-radius:${lock ? (family === 'accessoryCircular' ? '50%' : '10px') : '22px'};background:${bg};display:flex;flex-direction:column;justify-content:${lock ? 'center' : 'flex-start'};overflow:hidden;font-family:-apple-system,'Apple SD Gothic Neo','Noto Sans CJK KR',sans-serif;${family === 'accessoryCircular' ? 'align-items:center;' : ''}">${html(widget, dark, lock)}</div>`;
}
module.exports = { run, page };
