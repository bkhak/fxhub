// 환율지기 위젯 시험: Code.gs(가짜 Apps Script)로 실제 ?api=widget 응답을 만들고, 위젯 스크립트를 가짜 Scriptable에서 크기별로 실행
// 실행: node test/widget_test.js  → 미리보기 HTML은 /tmp/fxhub-widget-preview.html
const { makeEnv } = require('./gasmock.js');
const { run, page } = require('./scriptable-mock.js');
const assert = require('assert');
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'widget', 'fxhub-widget.js'), 'utf8');

// ── 가짜 외부 API: 부드럽게 움직이는 환율 ──
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
const official = {};
function eximFor(ymd) {
  const d = new Date(ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6) + 'T12:00:00+09:00');
  if ([0, 6].includes(d.getUTCDay())) return [];
  if (!official[ymd]) {
    const k = d.getTime() / 864e5 - 20000;                 // 날짜마다 정해진 부드러운 값
    official[ymd] = { USD: 1385 + 14 * Math.sin(k / 7) + 6 * Math.sin(k / 2.3), JPY: 9.4 - 0.12 * Math.sin(k / 9) + 0.03 * Math.sin(k / 2),
      CNH: 194 + 2.2 * Math.sin(k / 8) + 0.6 * Math.sin(k / 1.7), EUR: 1600 + 20 * Math.sin(k / 6) + 7 * Math.sin(k / 2.1) };
  }
  const o = official[ymd], f = v => v.toFixed(2);
  return [
    { result: 1, cur_unit: 'USD', deal_bas_r: f(o.USD), ttb: f(o.USD * 0.99), tts: f(o.USD * 1.01) },
    { result: 1, cur_unit: 'JPY(100)', deal_bas_r: f(o.JPY * 100), ttb: f(o.JPY * 99), tts: f(o.JPY * 101) },
    { result: 1, cur_unit: 'CNH', deal_bas_r: f(o.CNH), ttb: f(o.CNH * 0.99), tts: f(o.CNH * 1.01) },
    { result: 1, cur_unit: 'EUR', deal_bas_r: f(o.EUR), ttb: f(o.EUR * 0.99), tts: f(o.EUR * 1.01) },
  ];
}
let td = { 'USD/KRW': 1440, 'JPY/KRW': 9.3 };
const gas = makeEnv({ root: path.join(__dirname, '..', 'app'), responder: (body, k, h, url) => {
  if (/koreaexim/.test(url)) return { body: eximFor(url.match(/searchdate=(\d{8})/)[1]) };
  if (/open\.er-api/.test(url)) return { body: { result: 'success', time_last_update_utc: 'x', rates: { USD: 1, KRW: 1440, ARS: 1000, JPY: 155 } } };
  if (/twelvedata/.test(url)) { const syms = decodeURIComponent(url.match(/symbol=([^&]+)/)[1]).split(','); const o = {}; syms.forEach(s => o[s] = { price: String(td[s]) }); return { body: syms.length === 1 ? { price: String(td[syms[0]]) } : o }; }
  if (/ntfy/.test(url)) return { body: { id: 'x' } };
  return { code: 404, body: {} };
} });
gas.run(`var __NOW = Date.now(); var RealDate = Date;
Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(__NOW); } static now() { return __NOW; } };`);
const at = iso => gas.run('__NOW = ' + new Date(iso).getTime());

at('2026-12-17T10:00:00+09:00');
gas.props.KOREAEXIM_API_KEY = 'ex'; gas.props.TWELVEDATA_KEY = 'td'; gas.props.NTFY_TOPIC = 't';
gas.run('setup()');
const KEY = gas.run('readSettings_(true).viewKey');
gas.run('backfillHistory()');
at('2026-12-18T11:30:00+09:00'); gas.run('dailyCollect()');
const base = gas.run("rateOn_(dailyIndex_(true), 'USD', '2026-12-18', true)")[1];
const jbase = gas.run("rateOn_(dailyIndex_(true), 'JPY', '2026-12-18', true)")[1];
// 전날 15:00부터 24시간 남짓 10분마다 장중 시세 (달러는 오름세, 엔화는 내림세)
let t = new Date('2026-12-17T15:00:00+09:00').getTime(); let u = base, j = jbase;
while (t <= new Date('2026-12-18T15:20:00+09:00').getTime()) {
  u += rnd() * 2.2 + 0.08; j += rnd() * 0.012 - 0.0011; td = { 'USD/KRW': +u.toFixed(2), 'JPY/KRW': +j.toFixed(4) };
  gas.run('__NOW = ' + t); gas.run('intradayTick()'); t += 600000;
}
gas.run(`saveAlertSettings('${KEY}', { alertCurs: ['USD','JPY'], threshold: 1, step: 0.5, targets: { USD: { low: '', high: 1420 }, JPY: { low: 900, high: '' } }, quiet: '23:00-07:00', summary: true })`);
const widgetJSON = () => JSON.parse(gas.get({ api: 'widget', k: KEY }).getContent());
const latestJSON = () => JSON.parse(gas.get({ api: 'latest', k: KEY }).getContent());

let n = 0; const ok = async (name, f) => { await f(); n++; console.log('  ✓', name); };
const texts = (node, out = []) => { node = node.__raw || node; if (node.kind === 'spacer' || (node._ && node._.kind === 'image')) return out; if (node._ && node._.kind === 'text') { out.push(String(node.text)); return out; } node.children.forEach(c => texts(c, out)); return out; };
const EXEC = 'https://script.google.com/macros/s/AKfycbx-REAL_id/exec';
let online = true, mode = 'widget';
const mkEnv = (o = {}) => Object.assign({ requests: [], files: {}, alerts: [], answers: [], keychain: {},
  respond: (url) => { if (!online) throw new Error('offline'); const k = decodeURIComponent((url.match(/k=([^&]+)/) || [])[1] || ''); if (k !== KEY) return { ok: false, error: '앱 키가 올바르지 않습니다' }; return mode === 'old' ? latestJSON() : widgetJSON(); } }, o);

(async () => {
  at('2026-12-18T15:25:00+09:00');
  await ok('Code.gs ?api=widget: 추이·목표 포함, ?api=latest는 그대로', async () => {
    const d = widgetJSON().data;
    assert.ok(d.rates.length === 5);
    assert.ok(d.daily.USD.length === 30 && d.daily.EUR.length === 30, 'daily 30');
    assert.ok(d.intra.USD.length >= 20 && d.intra.USD.length <= 49, 'intra ' + d.intra.USD.length);
    assert.strictEqual(d.targets.USD.high, 1420);
    const l = latestJSON().data; assert.ok(!l.daily && !l.intra);
    assert.ok(JSON.stringify(d).length < 20000, '응답 크기 ' + JSON.stringify(d).length);
  });
  const shared = { keychain: {}, files: {} };
  await ok('연결 전 위젯: 안내', async () => {
    const w = await run(code, mkEnv({ widget: true, family: 'medium' }));
    assert.ok(texts(w).includes('연결이 필요해요'));
  });
  await ok('앱에서 실행: 복사한 앱 주소로 연결', async () => {
    const env = mkEnv({ widget: false, clipboard: `${EXEC}?k=${KEY}`, answers: [0, -1], keychain: shared.keychain, files: shared.files });
    await run(code, env);
    assert.strictEqual(shared.keychain['fxhub.url'], EXEC);
    assert.ok(env.requests[0].startsWith(EXEC + '?api=widget&k='));
  });
  const previews = {};
  for (const fam of ['small', 'medium', 'large', 'accessoryRectangular', 'accessoryCircular', 'accessoryInline']) {
    await ok('위젯 그리기: ' + fam, async () => {
      const w = await run(code, mkEnv({ widget: true, family: fam, keychain: shared.keychain, files: shared.files }));
      const tx = texts(w);
      if (fam !== 'accessoryCircular') assert.ok(tx.some(x => /1,4\d\d\.\d\d/.test(x)), '달러 값: ' + tx.join('|'));
      if (!fam.startsWith('accessory')) { assert.ok(w.url.startsWith('https://bkhak.github.io/fxhub/#k=')); assert.ok(w.backgroundImage && w.backgroundImage.svg.includes('<path')); }
      previews[fam] = page(w, fam, true);
    });
  }
  await ok('중간 위젯 시세판: 엔화 100엔 단위·4개 통화', async () => {
    const w = await run(code, mkEnv({ widget: true, family: 'medium', keychain: shared.keychain, files: shared.files }));
    const tx = texts(w);
    ['JPY', 'CNY', 'EUR', 'ARS'].forEach(c => assert.ok(tx.includes(c), c));
    assert.ok(tx.some(x => /^9\d\d\.\d\d$/.test(x)), '엔화 100엔당 ' + tx.join('|'));
    assert.ok(tx.some(x => x.startsWith('24시간')), '장중 그래프 라벨');
  });
  await ok('Parameter JPY: 엔화를 크게', async () => {
    const w = await run(code, mkEnv({ widget: true, family: 'medium', param: 'jpy', keychain: shared.keychain, files: shared.files }));
    const tx = texts(w);
    assert.ok(tx[1].startsWith('JPY 100'), tx.join('|'));
    assert.ok(tx.includes('USD'));
    previews.jpy = page(w, 'medium', true);
  });
  await ok('큰 위젯: 목표선·30일 범위', async () => {
    const w = await run(code, mkEnv({ widget: true, family: 'large', keychain: shared.keychain, files: shared.files }));
    const tx = texts(w);
    assert.ok(tx.includes('목표 1,420'), tx.join('|'));
    assert.ok(tx.some(x => x.startsWith('30일 ')));
    assert.ok(w.backgroundImage.svg.includes('rgba(255,194,74'), '목표선 ' + texts(w).slice(0, 6).join('|'));
  });
  await ok('하락하면 남색 배경', async () => {
    td = { 'USD/KRW': +(base * 0.985).toFixed(2), 'JPY/KRW': j }; at('2026-12-18T15:30:00+09:00'); gas.run('intradayTick()'); gas.run("CacheService.getScriptCache().remove('intra_last')");
    gas.run("CacheService.getScriptCache().put('intra_last', JSON.stringify(lastIntra_()), 600)");
    const w = await run(code, mkEnv({ widget: true, family: 'small', keychain: shared.keychain, files: shared.files }));
    assert.ok(texts(w).some(x => x.startsWith('▼')), texts(w).join('|'));
    assert.ok(w.backgroundImage.svg.includes('#0b2547'));
    previews.down = page(w, 'small', true);
  });
  await ok('예전 Code.gs(추이 없음): 숫자만 표시', async () => {
    mode = 'old';
    const w = await run(code, mkEnv({ widget: true, family: 'large', keychain: shared.keychain, files: {} }));
    assert.ok(texts(w).some(x => /^1,\d{3}\.\d\d$/.test(x)));
    mode = 'widget';
  });
  await ok('오프라인: 마지막 값 표시', async () => {
    online = false;
    const w = await run(code, mkEnv({ widget: true, family: 'medium', keychain: shared.keychain, files: shared.files }));
    assert.ok(texts(w).some(x => x.startsWith('오프라인')));
    online = true;
  });
  await ok('다른 앱 주소·틀린 키 안내', async () => {
    const env = mkEnv({ widget: true, family: 'small', keychain: { 'fxhub.url': EXEC, 'fxhub.key': 'wrongkey123' } });
    const w = await run(code, env);
    assert.ok(texts(w).includes('불러오지 못했어요'));
    const env2 = mkEnv({ widget: true, family: 'small', keychain: { 'fxhub.url': EXEC, 'fxhub.key': KEY }, respond: () => ({ ok: true, data: { categories: [] } }) });
    assert.ok(texts(await run(code, env2)).some(x => x.includes('가계부 주소')));
  });
  const box = (label, h) => `<figure style="margin:0 22px 22px 0;display:inline-block;vertical-align:top"><figcaption style="color:#9aa;font:13px sans-serif;margin-bottom:6px">${label}</figcaption>${h}</figure>`;
  const lock = h => `<div style="background:linear-gradient(#3a4a6a,#1b2333);padding:12px;border-radius:14px;display:inline-block">${h}</div>`;
  fs.writeFileSync('/tmp/fxhub-widget-preview.html', `<!doctype html><meta charset="utf-8"><body style="background:#5a6b4c;margin:0;padding:24px;width:1180px">
${box('중간 (달러 상승)', previews.medium)}${box('작게', previews.small)}${box('작게 (하락 시)', previews.down)}<br>
${box('크게', previews.large)}${box('중간 · Parameter JPY', previews.jpy)}<br>
${box('잠금 화면', lock(`<div style="display:flex;gap:16px;align-items:center">${previews.accessoryRectangular}${previews.accessoryCircular}${previews.accessoryInline}</div>`))}</body>`);
  console.log('통과 ' + n + '개');
})().catch(e => { console.error('실패:', e.stack || e); process.exit(1); });
