// 환율지기 iOS 위젯 — Scriptable 앱용 스크립트 (v1, 2026-12-20)
// 다른 세 위젯(가계부·때맞춤·810동)의 '카드+목록' 모양과 달리, 시세 전광판처럼 그렸습니다.
//  · 배경: 달러가 오르면 붉은 밤색, 내리면 남색으로 바뀌는 그라데이션 (라이트·다크 모드 공통)
//  · 추이 그래프를 배경에 깔고 그 위에 숫자를 얹음 (24시간 장중, 없으면 최근 30영업일)
//  · 숫자는 고정폭 글꼴, 오르면 빨강 ▲ · 내리면 파랑 ▼ (국내 시세판 관례)
//
// 처음 한 번
//  1. 환율지기 Code.gs를 v1.1로 바꾸고 배포 › 배포 관리 › 연필 › 새 버전 › 배포 (위젯용 추이 자료가 v1.1부터 나옴)
//  2. Scriptable 앱에서 이 스크립트를 실행 → 웹 앱 주소(…/exec)와 접근 키(설정 탭 VIEW_KEY) 입력
//  3. 홈 화면 길게 누르기 › 편집 › 위젯 추가 › Scriptable › 크기 고르기 → 위젯 길게 누르기 › 위젯 편집 › Script: 이 스크립트
//  4. (선택) 위젯 편집의 Parameter에 JPY 라고 쓰면 엔화를 크게 보여 줌 (EUR·CNY·ARS도 가능)
// 데이터: 웹 앱의 ?api=widget. 새로고침은 15분 뒤로 요청하지만 실제 시각은 iOS가 정해요.

const APP_NAME = '환율지기';
// 위젯을 누르면 사파리로 여는 GitHub Pages 시작 페이지 (주소가 다르면 여기만 고치세요)
const START_PAGE = 'https://bkhak.github.io/fxhub/';
const KC = { url: 'fxhub.url', key: 'fxhub.key' };
const NEED = 'rates';
const CACHE_FILE = 'fxhub-widget.json';

/* ---------- 연결 정보(키체인) ---------- */
function parseLink(text) {
  text = String(text || '').trim();
  const execRe = /https:\/\/script\.google\.com\/(?:a\/macros\/[^/\s]+|macros)\/s\/[\w-]+\/exec/;
  const m = text.match(execRe);
  const k = text.match(/[?&#]k=([A-Za-z0-9_-]{8,64})/);
  return { url: m ? m[0] : '', key: k ? k[1] : '' };
}
function loadConn() {
  if (!Keychain.contains(KC.url) || !Keychain.contains(KC.key)) return null;
  return { url: Keychain.get(KC.url), key: Keychain.get(KC.key) };
}
function saveConn(c) { Keychain.set(KC.url, c.url); Keychain.set(KC.key, c.key); }
async function say(title, message) { const a = new Alert(); a.title = title; a.message = message; a.addAction('확인'); await a.presentAlert(); }
async function connect() {
  const found = parseLink(Pasteboard.paste() || '');
  const a = new Alert();
  a.title = APP_NAME + ' 연결';
  a.message = '웹 앱 주소(…/exec)와 접근 키를 넣으세요. 앱 주소(…/exec?k=접근키)를 복사해 두면 두 칸이 저절로 채워져요. 접근 키는 구글 시트 설정 탭의 VIEW_KEY 값이에요.';
  a.addTextField('웹 앱 주소 (…/exec)', found.url);
  a.addTextField('접근 키', found.key);
  a.addAction('연결');
  a.addCancelAction('취소');
  if (await a.presentAlert() === -1) return null;
  const typed = parseLink(a.textFieldValue(0) + ' ?k=' + a.textFieldValue(1).trim());
  if (!typed.url || !typed.key) { await say('주소나 키가 맞지 않아요', '웹 앱 주소는 https://script.google.com/…/exec 모양이고, 접근 키는 영문·숫자 8자 이상이에요.'); return null; }
  let d;
  try { d = await fetchSummary(typed); } catch (e) { await say('연결하지 못했어요', String(e.message || e)); return null; }
  saveConn(typed);
  if (!d.daily) await say('연결은 됐어요', 'Code.gs가 예전 버전이라 그래프 없이 숫자만 보여요. Code.gs를 v1.1로 바꾸고 새 버전으로 배포하면 그래프가 나와요.');
  return typed;
}

/* ---------- 데이터 (마지막 성공 값은 기기에 저장해 오프라인에서도 표시) ---------- */
async function fetchSummary(c) {
  const req = new Request(c.url + '?api=widget&k=' + encodeURIComponent(c.key));
  req.timeoutInterval = 25;
  let j;
  try { j = await req.loadJSON(); } catch (e) { throw new Error('웹 앱에 연결하지 못했어요. Code.gs를 새 버전으로 배포했는지, 액세스 권한이 모든 사용자인지 확인하세요.'); }
  if (!j || !j.ok) throw new Error((j && j.error) || '웹 앱 응답이 올바르지 않아요. Code.gs를 새 버전으로 배포했는지 확인하세요.');
  const d = j.data || {};
  if (!Array.isArray(d[NEED])) {
    const other = Array.isArray(d.prices) ? '우리동(810동)' : Array.isArray(d.categories) ? '가계부' : Array.isArray(d.tasks) ? '때맞춤' : '';
    throw new Error(other ? '넣은 웹 앱 주소는 ' + other + ' 주소예요. Scriptable에서 이 스크립트를 실행해 \'연결 다시 하기\'로 ' + APP_NAME + ' 웹 앱 주소와 접근 키를 넣어 주세요.'
      : '웹 앱이 위젯 자료를 보내지 않았어요. ' + APP_NAME + ' Code.gs를 새 파일로 바꾸고 새 버전으로 배포했는지 확인하세요.');
  }
  return d;
}
async function getData(c) {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
  try {
    const data = await fetchSummary(c);
    fm.writeString(path, JSON.stringify({ data, at: Date.now() }));
    return { data, at: Date.now(), stale: false };
  } catch (e) {
    if (fm.fileExists(path)) { const d = JSON.parse(fm.readString(path)); if (d.data && Array.isArray(d.data[NEED])) return { data: d.data, at: d.at, stale: true, error: String(e.message || e) }; }
    throw e;
  }
}

/* ---------- 색·글꼴 (전광판 테마: 모드와 상관없이 어두운 배경) ---------- */
const hex = (h, a) => new Color(h, a == null ? 1 : a);
const MOOD = {   // 배경 위·아래 색, 강조색
  up: { top: '#3b0f1c', bot: '#0e0609', acc: '#ff5468', word: '상승' },
  down: { top: '#0b2547', bot: '#05090f', acc: '#47a3ff', word: '하락' },
  flat: { top: '#1e2530', bot: '#0a0c10', acc: '#c9d1dc', word: '보합' },
};
const INK = '#f4f6f8';                                    // 글자: 흰색, 보조는 투명도로
const AMBER = '#ffc24a';                                    // 목표 환율 선
const UP = '#ff5468', DOWN = '#47a3ff', FLAT = '#aab4c0';
const FLAG = { USD: '🇺🇸', JPY: '🇯🇵', CNY: '🇨🇳', EUR: '🇪🇺', ARS: '🇦🇷' };
const SHORT = { USD: '달러', JPY: '엔', CNY: '위안', EUR: '유로', ARS: '페소' };
const SIGN = { USD: '$', JPY: '¥', CNY: '元', EUR: '€', ARS: '$' };
const mono = (size, w) => (w === 'black' ? Font.blackMonospacedSystemFont(size) : w === 'bold' ? Font.boldMonospacedSystemFont(size)
  : w === 'semibold' ? Font.semiboldMonospacedSystemFont(size) : Font.mediumMonospacedSystemFont(size));
function text(parent, s, font, color, opacity) {
  const t = parent.addText(String(s));
  t.font = font; t.textColor = hex(color || INK); t.lineLimit = 1;
  if (opacity != null) t.textOpacity = opacity;
  return t;
}
const pad2 = (n) => String(n).padStart(2, '0');
const hhmm = (t) => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const md = (iso) => (iso ? Number(iso.slice(5, 7)) + '.' + Number(iso.slice(8, 10)) : '');
function num(v, dec) {
  const s = Math.abs(v).toFixed(dec).split('.');
  return (v < 0 ? '-' : '') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (s[1] ? '.' + s[1] : '');
}
const decOf = (v) => (v >= 10 ? 2 : 3);
const tone = (pct) => (pct == null || Math.abs(pct) < 0.005 ? 'flat' : pct > 0 ? 'up' : 'down');
const toneColor = (pct) => ({ up: UP, down: DOWN, flat: FLAT })[tone(pct)];
const arrow = (pct) => ({ up: '▲', down: '▼', flat: '–' })[tone(pct)];
const pctText = (pct) => (pct == null ? '–' : arrow(pct) + ' ' + Math.abs(pct).toFixed(2) + '%');

/* ---------- 자료 정리: 통화마다 표시값·변화·그래프 ---------- */
function prep(d, param) {
  const list = d.rates.filter((r) => r.rate > 0).map((r) => {
    const u = r.unit || 1;
    const liveAge = r.liveAt ? (Date.now() - new Date(String(r.liveAt).replace(' ', 'T') + ':00+09:00').getTime()) / 3600000 : 99;
    const useLive = r.live > 0 && r.livePct != null && liveAge < 72;
    const v = (useLive ? r.live : r.rate) * u;
    const pct = useLive ? r.livePct : r.pct;
    const base = pct == null ? null : v / (1 + pct / 100);
    const intra = (d.intra && d.intra[r.cur]) || [];
    const daily = (d.daily && d.daily[r.cur]) || [];
    const useIntra = intra.length >= 4;
    const series = (useIntra ? intra : daily).map((x) => x * u);
    const tg = d.targets && d.targets[r.cur];
    return {
      cur: r.cur, name: r.name, unit: u, v, pct, diff: base == null ? null : v - base, base,
      when: useLive ? (String(r.liveAt).slice(0, 10) === d.today ? '실시간 ' + String(r.liveAt).slice(11, 16) : '장중 ' + md(String(r.liveAt).slice(0, 10)) + ' ' + String(r.liveAt).slice(11, 16)) : '고시 ' + md(r.date),
      series, span: useIntra ? '24시간' : '30일', daily: daily.map((x) => x * u),
      targets: tg ? [tg.low, tg.high].filter((x) => x > 0) : [],   // 목표 환율은 표시 단위(엔화 100엔)로 저장돼 있음
    };
  });
  const want = String(param || '').toUpperCase().replace('엔', 'JPY').replace('유로', 'EUR').replace('위안', 'CNY').replace('페소', 'ARS').replace('달러', 'USD').trim();
  const hero = list.find((x) => x.cur === want) || list.find((x) => x.cur === 'USD') || list[0];
  return { list, hero, rest: list.filter((x) => x !== hero), mood: MOOD[tone(hero ? hero.pct : null)], today: d.today };
}

/* ---------- 그리기: 배경(그라데이션+그래프)을 한 장의 이미지로 ---------- */
const BOX = { small: [170, 170], medium: [364, 170], large: [364, 382] };
function mixHex(a, b, t) {
  const p = (h, i) => parseInt(h.slice(i, i + 2), 16);
  const c = (i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0');
  return '#' + c(1) + c(3) + c(5);
}
// 선 그래프 (rect 안에 그림). opts: fill, base(점선 기준값), targets, dot, width
function drawChart(dc, series, rect, color, opts) {
  opts = opts || {};
  if (!series || series.length < 2) return null;
  const extra = (opts.targets || []).concat(opts.base != null ? [opts.base] : []);
  let lo = Math.min(...series), hi = Math.max(...series);
  extra.forEach((x) => { if (x >= lo - (hi - lo) * 0.6 && x <= hi + (hi - lo) * 0.6) { lo = Math.min(lo, x); hi = Math.max(hi, x); } });
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const padY = (hi - lo) * 0.12; lo -= padY; hi += padY;
  const X = (i) => rect.x + (rect.width * i) / (series.length - 1);
  const Y = (v) => rect.y + rect.height - ((v - lo) / (hi - lo)) * rect.height;
  if (opts.fill) {                                         // 아래로 갈수록 옅어지는 면 (띠를 겹쳐 흉내)
    for (let k = 0; k < 6; k++) {
      const p = new Path();
      const drop = (rect.height * k) / 6;
      p.move(new Point(X(0), Math.min(rect.y + rect.height, Y(series[0]) + drop)));
      series.forEach((v, i) => p.addLine(new Point(X(i), Math.min(rect.y + rect.height, Y(v) + drop))));
      p.addLine(new Point(X(series.length - 1), rect.y + rect.height));
      p.addLine(new Point(X(0), rect.y + rect.height));
      p.closeSubpath();
      dc.addPath(p); dc.setFillColor(hex(color, 0.07)); dc.fillPath();
    }
  }
  const dash = (v, c, alpha) => {                         // 가로 점선
    if (v == null || v < lo || v > hi) return;
    dc.setFillColor(hex(c, alpha));
    for (let x = rect.x; x < rect.x + rect.width; x += 7) dc.fillRect(new Rect(x, Y(v) - 0.5, 3.5, 1));
  };
  dash(opts.base, '#ffffff', 0.35);
  (opts.targets || []).forEach((t) => dash(t, AMBER, 0.8));
  const line = new Path();
  line.move(new Point(X(0), Y(series[0])));
  series.forEach((v, i) => { if (i) line.addLine(new Point(X(i), Y(v))); });
  dc.addPath(line); dc.setStrokeColor(hex(color)); dc.setLineWidth(opts.width || 2); dc.strokePath();
  if (opts.dot) {
    const lx = X(series.length - 1), ly = Y(series[series.length - 1]);
    dc.setFillColor(hex(color, 0.25)); dc.fillEllipse(new Rect(lx - 7, ly - 7, 14, 14));
    dc.setFillColor(hex(color)); dc.fillEllipse(new Rect(lx - 3.5, ly - 3.5, 7, 7));
  }
  return { lo, hi, Y };
}
function newCanvas(w, h) {
  const dc = new DrawContext(); dc.size = new Size(w, h); dc.opaque = false; dc.respectScreenScale = true;
  return dc;
}
function backdrop(family, p) {
  const [w, h] = BOX[family];
  const dc = newCanvas(w, h);
  dc.opaque = true;
  const bands = 24;                                        // 위→아래 그라데이션
  for (let i = 0; i < bands; i++) { dc.setFillColor(hex(mixHex(p.mood.top, p.mood.bot, i / (bands - 1)))); dc.fillRect(new Rect(0, (h * i) / bands, w, h / bands + 1)); }
  dc.setFillColor(hex('#ffffff', 0.05));                   // 전광판 느낌의 가는 가로줄
  for (let y = 18; y < h; y += 18) dc.fillRect(new Rect(0, y, w, 0.5));
  const hero = p.hero;
  const color = toneColor(hero.pct);
  if (family === 'small') drawChart(dc, hero.series, new Rect(0, h * 0.56, w - 9, h * 0.38), color, { fill: true, base: hero.base, dot: true });
  else if (family === 'medium') {
    drawChart(dc, hero.series, new Rect(0, h * 0.55, w * 0.52, h * 0.41), color, { fill: true, base: hero.base, dot: true });
    dc.setFillColor(hex('#ffffff', 0.12)); dc.fillRect(new Rect(w * 0.545, 14, 0.75, h - 28));
  } else drawChart(dc, hero.series, new Rect(0, h * 0.335, w - 9, h * 0.15), color, { fill: true, base: hero.base, dot: true, targets: hero.targets, width: 2.4 });
  return dc.getImage();
}
function spark(series, w, h, color, base) {               // 줄마다 붙는 작은 그래프
  const dc = newCanvas(w, h);
  drawChart(dc, series, new Rect(1, 2, w - 6, h - 4), color, { base, width: 1.6, dot: false });
  if (series && series.length > 1 && base == null) { dc.setFillColor(hex(color)); dc.fillEllipse(lastDot(series, w, h)); }
  return dc.getImage();
}
function lastDot(series, w, h) {
  let lo = Math.min(...series), hi = Math.max(...series); if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const pY = (hi - lo) * 0.12; lo -= pY; hi += pY;
  const y = 2 + (h - 4) - ((series[series.length - 1] - lo) / (hi - lo)) * (h - 4);
  return new Rect(w - 7.5, y - 2.5, 5, 5);
}
function rangeBar(lo, hi, v, targets, w) {                // 30일 최저~최고 막대 + 현재 위치
  const h = 14, dc = newCanvas(w, h);
  const X = (x) => 4 + ((x - lo) / (hi - lo || 1)) * (w - 8);
  dc.setFillColor(hex('#ffffff', 0.16)); dc.fillRect(new Rect(4, 6, w - 8, 2));
  targets.forEach((t) => { if (t >= lo && t <= hi) { dc.setFillColor(hex(AMBER)); dc.fillRect(new Rect(X(t) - 1, 2, 2, 10)); } });
  dc.setFillColor(hex('#ffffff')); dc.fillEllipse(new Rect(Math.max(0, Math.min(w - 10, X(v) - 5)), 2, 10, 10));
  return dc.getImage();
}

/* ---------- 조각 ---------- */
function tag(parent, s, color) {                          // 테두리만 있는 작은 꼬리표
  const t = parent.addStack(); t.setPadding(1, 5, 1, 5); t.cornerRadius = 4; t.borderWidth = 1; t.borderColor = hex(color, 0.55);
  text(t, s, mono(9, 'semibold'), color);
  return t;
}
function heroBlock(parent, x, size) {
  const head = parent.addStack(); head.layoutHorizontally(); head.centerAlignContent(); head.spacing = 5;
  text(head, FLAG[x.cur] || '', Font.systemFont(size.label));
  text(head, x.cur + (x.unit > 1 ? ' ' + x.unit : '') + ' · KRW', mono(size.label, 'bold'), INK, 0.75);
  head.addSpacer();
  if (size.tag) tag(head, x.when.split(' ')[0] === '실시간' ? 'LIVE' : x.when.split(' ')[0], toneColor(x.pct));
  parent.addSpacer(size.gap);
  const v = text(parent, num(x.v, decOf(x.v)), mono(size.big, 'black'), INK);
  v.minimumScaleFactor = 0.55;
  parent.addSpacer(2);
  const d = parent.addStack(); d.layoutHorizontally(); d.centerAlignContent(); d.spacing = 6;
  text(d, pctText(x.pct), mono(size.delta, 'bold'), toneColor(x.pct));
  if (x.diff != null && size.diff) text(d, (x.diff > 0 ? '+' : '') + num(x.diff, 2), mono(size.delta, 'medium'), toneColor(x.pct), 0.8);
}
function wideRow(parent, x) {                             // 큰 위젯: 한 줄 시세 + 30일 그래프
  const r = parent.addStack(); r.layoutHorizontally(); r.centerAlignContent(); r.spacing = 6;
  text(r, FLAG[x.cur] || '', Font.systemFont(13));
  const lab = r.addStack(); lab.layoutHorizontally(); lab.bottomAlignContent(); lab.spacing = 3; lab.size = new Size(66, 0);
  text(lab, x.cur, mono(13, 'bold'), INK);
  text(lab, SHORT[x.cur] + (x.unit > 1 ? x.unit : ''), Font.mediumSystemFont(9.5), INK, 0.5);
  lab.addSpacer();
  if (x.daily.length > 1) { const im = r.addImage(spark(x.daily, 60, 18, toneColor(x.pct), null)); im.imageSize = new Size(60, 18); }
  r.addSpacer();
  const vt = text(r, num(x.v, decOf(x.v)), mono(13, 'semibold'), INK); vt.minimumScaleFactor = 0.7;
  const pc = r.addStack(); pc.size = new Size(54, 0); pc.addSpacer(); text(pc, pctText(x.pct), mono(10.5, 'semibold'), toneColor(x.pct));
  return r;
}
function boardRow(parent, x, o) {
  const r = parent.addStack(); r.layoutHorizontally(); r.centerAlignContent(); r.spacing = 6;
  text(r, FLAG[x.cur] || '', Font.systemFont(o.size - 1));
  const lab = r.addStack(); lab.layoutVertically(); lab.size = new Size(o.labW, 0);
  text(lab, x.cur, mono(o.size, 'bold'), INK);
  if (o.sub) text(lab, SHORT[x.cur] + (x.unit > 1 ? ' ' + x.unit : ''), Font.mediumSystemFont(o.size - 3.5), INK, 0.5);
  if (o.spark) { const im = r.addImage(spark(x.daily, o.spark[0], o.spark[1], toneColor(x.pct), null)); im.imageSize = new Size(o.spark[0], o.spark[1]); }
  r.addSpacer();
  const nums = r.addStack(); nums.layoutVertically();
  const a = nums.addStack(); a.addSpacer(); const vt = text(a, num(x.v, decOf(x.v)), mono(o.size, 'semibold'), INK); vt.minimumScaleFactor = 0.7;
  const b = nums.addStack(); b.addSpacer(); text(b, pctText(x.pct), mono(o.size - 3, 'semibold'), toneColor(x.pct));
  return r;
}
function hairline(parent) {
  const l = parent.addStack(); l.layoutHorizontally(); l.size = new Size(0, 0.5); l.backgroundColor = hex('#ffffff', 0.14); l.addSpacer();
}

/* ---------- 크기별 화면 ---------- */
function small(w, p) {
  w.setPadding(13, 14, 10, 14);
  heroBlock(w, p.hero, { label: 11, big: 27, delta: 12, gap: 6, tag: false, diff: false });
  w.addSpacer();
  const f = w.addStack(); f.layoutHorizontally();
  text(f, p.hero.span, mono(9, 'semibold'), INK, 0.55); f.addSpacer(); text(f, p.hero.when, mono(9, 'semibold'), INK, 0.55);
}
function medium(w, p, res) {
  w.setPadding(13, 14, 10, 14);
  const row = w.addStack(); row.layoutHorizontally(); row.topAlignContent();
  const L = row.addStack(); L.layoutVertically(); L.size = new Size(160, 0);
  heroBlock(L, p.hero, { label: 11, big: 28, delta: 12, gap: 6, tag: false, diff: true });
  L.addSpacer();
  const f = L.addStack(); f.layoutHorizontally();
  text(f, p.hero.span + ' · ' + p.hero.when, mono(9, 'semibold'), INK, 0.55);
  row.addSpacer(20);
  const R = row.addStack(); R.layoutVertically();
  const rows = p.rest.slice(0, 4);
  rows.forEach((x, i) => { if (i) { R.addSpacer(3); hairline(R); R.addSpacer(3); } boardRow(R, x, { size: 12, labW: 34, sub: false }); });
  R.addSpacer();
  if (res.stale) { const s = R.addStack(); s.addSpacer(); text(s, '오프라인 ' + hhmm(res.at), mono(8, 'semibold'), AMBER); }
}
function large(w, p, res) {
  w.setPadding(14, 16, 12, 16);
  const h = w.addStack(); h.layoutHorizontally(); h.centerAlignContent(); h.spacing = 6;
  text(h, '₩', mono(13, 'black'), p.mood.acc);
  text(h, APP_NAME, Font.boldSystemFont(13), INK);
  h.addSpacer();
  tag(h, p.hero.when, toneColor(p.hero.pct));
  w.addSpacer(8);
  const top = w.addStack(); top.layoutHorizontally(); top.bottomAlignContent();
  const hb = top.addStack(); hb.layoutVertically();
  heroBlock(hb, p.hero, { label: 12, big: 34, delta: 13, gap: 4, tag: false, diff: true });
  w.addSpacer();                                           // 이 빈칸에 배경 그래프가 보임
  const x = p.hero;
  const legend = w.addStack(); legend.layoutHorizontally(); legend.centerAlignContent();
  text(legend, x.span + (x.base != null ? ' · 점선 = 전일 ' + num(x.base, decOf(x.base)) : ''), mono(9, 'semibold'), INK, 0.55);
  legend.addSpacer();
  if (x.targets.length) text(legend, '목표 ' + x.targets.map((t) => num(t, 0)).join(' / '), mono(9, 'semibold'), AMBER);
  w.addSpacer(6);
  hairline(w); w.addSpacer(4);
  const rows = p.rest.slice(0, 4);
  rows.forEach((r, i) => { if (i) { w.addSpacer(4); hairline(w); w.addSpacer(4); } wideRow(w, r); });
  w.addSpacer(8);
  const d = x.daily;
  const f = w.addStack(); f.layoutHorizontally(); f.centerAlignContent(); f.spacing = 6;
  if (d.length > 2) {
    const lo = Math.min(...d, x.v), hi = Math.max(...d, x.v);
    text(f, '30일 ' + num(lo, 0), mono(9, 'semibold'), INK, 0.6);
    const im = f.addImage(rangeBar(lo, hi, x.v, x.targets, 120)); im.imageSize = new Size(120, 14);
    text(f, num(hi, 0), mono(9, 'semibold'), INK, 0.6);
  }
  f.addSpacer();
  text(f, (res.stale ? '오프라인 · ' : '') + hhmm(res.at), mono(9, 'semibold'), res.stale ? AMBER : INK, res.stale ? 1 : 0.55);
}
// 잠금 화면 (iOS가 단색으로 칠함)
function lockRect(w, p) {
  const x = p.hero;
  const a = w.addStack(); a.layoutHorizontally(); a.centerAlignContent();
  text(a, x.cur + ' ' + SHORT[x.cur], Font.semiboldSystemFont(12)); a.addSpacer(); text(a, pctText(x.pct), mono(12, 'bold'));
  const v = text(w, num(x.v, decOf(x.v)), mono(22, 'black')); v.minimumScaleFactor = 0.6;
  if (x.series.length > 1) { const im = w.addImage(spark(x.series, 150, 14, '#ffffff', x.base)); im.imageSize = new Size(150, 14); }
}
function lockCircle(w, p) {
  w.addAccessoryWidgetBackground = true;
  const x = p.hero, d = x.daily.concat([x.v]);
  const lo = Math.min(...d), hi = Math.max(...d);
  const r = hi > lo ? (x.v - lo) / (hi - lo) : 0.5;        // 30일 범위에서 지금 위치 (링)
  const dc = newCanvas(72, 72);
  const ring = (from, to, alpha) => { for (let a = from; a <= to + 1e-9; a += 0.04) { const t = Math.PI * 0.75 + a * Math.PI * 1.5; dc.setFillColor(hex('#ffffff', alpha)); dc.fillEllipse(new Rect(36 + Math.cos(t) * 31 - 2.2, 36 + Math.sin(t) * 31 - 2.2, 4.4, 4.4)); } };
  ring(0, 1, 0.25); ring(0, r, 1);
  w.backgroundImage = dc.getImage();
  const s = w.addStack(); s.layoutVertically(); s.centerAlignContent();
  const a = text(s, x.cur, mono(9, 'bold')); a.centerAlignText();
  const b = text(s, x.pct == null ? '–' : (x.pct > 0 ? '+' : '') + x.pct.toFixed(1), mono(14, 'black')); b.centerAlignText(); b.minimumScaleFactor = 0.6;
}
function lockInline(w, p) { const x = p.hero; text(w, (SIGN[x.cur] || '') + num(x.v, decOf(x.v)) + ' ' + pctText(x.pct), mono(13, 'semibold')); }

function messageWidget(title, msg) {
  const w = new ListWidget();
  const g = new LinearGradient(); g.colors = [hex(MOOD.flat.top), hex(MOOD.flat.bot)]; g.locations = [0, 1];
  w.backgroundGradient = g;
  const h = w.addStack(); h.layoutHorizontally(); h.spacing = 5;
  text(h, '₩', mono(13, 'black'), AMBER); text(h, APP_NAME, Font.boldSystemFont(13));
  w.addSpacer(6);
  const t = text(w, title, Font.boldSystemFont(15)); t.lineLimit = 2;
  w.addSpacer(2);
  const m = text(w, msg, Font.systemFont(12), INK, 0.7); m.lineLimit = 4;
  w.url = 'scriptable:///run/' + encodeURIComponent(Script.name());
  return w;
}

async function buildWidget(family, conn) {
  let res;
  try { res = await getData(conn); } catch (e) { return messageWidget('불러오지 못했어요', String(e.message || e)); }
  const p = prep(res.data, args.widgetParameter);
  if (!p.hero) return messageWidget('아직 환율이 없어요', '환율지기 시트에서 setup과 첫 수집이 끝났는지 확인하세요.');
  const w = new ListWidget();
  const lock = String(family).indexOf('accessory') === 0;
  const fam = family === 'extraLarge' ? 'large' : family;
  if (!lock) w.backgroundImage = backdrop(BOX[fam] ? fam : 'medium', p);
  if (fam === 'small') small(w, p);
  else if (fam === 'large') large(w, p, res);
  else if (family === 'accessoryRectangular') lockRect(w, p);
  else if (family === 'accessoryCircular') lockCircle(w, p);
  else if (family === 'accessoryInline') lockInline(w, p);
  else medium(w, p, res);
  w.url = START_PAGE + '#k=' + encodeURIComponent(conn.key);   // 누르면 사파리에서 환율지기 시작 페이지(GitHub) 열기
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);  // 15분 뒤 새로고침 요청 (실제 시각은 iOS가 정함)
  return w;
}

async function main() {
  let conn = loadConn();
  if (config.runsInWidget) {
    Script.setWidget(conn ? await buildWidget(config.widgetFamily, conn)
      : messageWidget('연결이 필요해요', 'Scriptable 앱에서 이 스크립트를 한 번 실행해 웹 앱 주소와 접근 키를 넣으세요.'));
    return;
  }
  if (!conn) { conn = await connect(); if (!conn) return; }
  const a = new Alert();
  a.title = APP_NAME + ' 위젯';
  a.message = '연결됨. 홈 화면에 Scriptable 위젯을 추가하고 Script에서 이 스크립트를 고르세요. Parameter에 JPY를 쓰면 엔화가 크게 나와요.';
  ['중간 위젯 미리보기', '작은 위젯 미리보기', '큰 위젯 미리보기', '연결 다시 하기'].forEach((x) => a.addAction(x));
  a.addCancelAction('닫기');
  const i = await a.presentAlert();
  if (i === 3) { await connect(); return; }
  if (i < 0) return;
  const fam = ['medium', 'small', 'large'][i];
  const w = await buildWidget(fam, conn);
  if (fam === 'small') await w.presentSmall(); else if (fam === 'large') await w.presentLarge(); else await w.presentMedium();
}

await main();
Script.complete();
