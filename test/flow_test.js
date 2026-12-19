// 환율지기 흐름 시험: 가짜 Apps Script 환경에서 Code.gs를 그대로 실행
// 실행: node test/flow_test.js (app 폴더 위치는 FXHUB_APP 환경변수, 기본 ../app)
const { makeEnv } = require('./gasmock.js');
const assert = require('assert');
const path = require('path');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ── 가짜 외부 API ──
const official = {};            // 'yyyyMMdd' → {USD, JPY(1엔), CNH, EUR}
function eximFor(ymd) {
  const d = new Date(ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6) + 'T12:00:00+09:00');
  const wd = d.getUTCDay();
  if (wd === 0 || wd === 6) return [];
  const o = official[ymd] || { USD: 1400 + (d.getTime() / 864e5 % 30), JPY: 9.3, CNH: 195, EUR: 1500 };
  const f = v => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    { result: 1, cur_unit: 'USD', deal_bas_r: f(o.USD), ttb: f(o.USD * 0.99), tts: f(o.USD * 1.01), cur_nm: '미국 달러' },
    { result: 1, cur_unit: 'JPY(100)', deal_bas_r: f(o.JPY * 100), ttb: f(o.JPY * 99), tts: f(o.JPY * 101), cur_nm: '일본 옌' },
    { result: 1, cur_unit: 'CNH', deal_bas_r: f(o.CNH), ttb: f(o.CNH * 0.99), tts: f(o.CNH * 1.01), cur_nm: '위안화' },
    { result: 1, cur_unit: 'EUR', deal_bas_r: f(o.EUR), ttb: f(o.EUR * 0.99), tts: f(o.EUR * 1.01), cur_nm: '유로' },
  ];
}
let tdPrice = { 'USD/KRW': 1440, 'JPY/KRW': 9.3 };
let tdError = null, eximCalls = 0, tdCalls = 0;
const env = makeEnv({ root: process.env.FXHUB_APP || path.join(__dirname, '..', 'app'), responder: (body, k, h, url) => {
  if (/koreaexim/.test(url)) { eximCalls++; return { body: eximFor(url.match(/searchdate=(\d{8})/)[1]) }; }
  if (/open\.er-api/.test(url)) return { body: { result: 'success', time_last_update_utc: 'x', rates: { USD: 1, KRW: 1440, ARS: 1000, JPY: 155 } } };
  if (/twelvedata/.test(url)) {
    tdCalls++;
    if (tdError) return { body: tdError };
    const syms = decodeURIComponent(url.match(/symbol=([^&]+)/)[1]).split(',');
    if (syms.length === 1) return { body: { price: String(tdPrice[syms[0]]) } };
    const o = {}; syms.forEach(s => o[s] = { price: String(tdPrice[s]) }); return { body: o };
  }
  if (/ntfy/.test(url)) return { body: { id: 'x' } };
  return { code: 404, body: { message: 'unknown ' + url } };
} });
env.run(`var __NOW = Date.now(); var RealDate = Date;
Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(__NOW); } static now() { return __NOW; } };`);
const at = iso => env.run('__NOW = ' + new Date(iso).getTime());
const ntfys = () => env.fetches.filter(f => /ntfy/.test(f.url)).map(f => f.body);
const J = r => JSON.parse(r.getContent());

// ── 1. 설치 ──
at('2026-12-17T10:00:00+09:00');                        // 목요일
env.props.KOREAEXIM_API_KEY = 'ex'; env.props.TWELVEDATA_KEY = 'td'; env.props.NTFY_TOPIC = 'fx-topic';
env.run('setup()');
const key = env.run('readSettings_(true).viewKey');
ok(key.length === 32, 'VIEW_KEY 생성');
['설정', '일별환율', '장중시세', '알림로그', '연계', 'Claude비용', '크레딧충전', '오류로그'].forEach(t => ok(env.sheet(t), '탭 ' + t));
env.run('installTriggers()');
ok(env.triggers.length === 5 && env.triggers.filter(t => t.fn === 'dailyCollect').length === 3, '트리거 5개');
const chk = env.run('checkKeys()');
ok(chk[0].includes('정상') && chk[1].includes('ARS') && chk[2].includes('USD 1,440.00') && chk[2].includes('JPY 930.00'), 'checkKeys ' + chk.join(' | '));

// ── 2. 1년 채우기 ──
const bf = env.run('backfillHistory()');
ok(bf.done, '1년 채우기 완료');
const idx = env.run('dailyIndex_(true)');
ok(idx.USD.length > 250 && idx.USD.length < 265, '영업일만 약 260일: ' + idx.USD.length);
ok(Math.abs(idx.JPY[0][1] - 9.3) < 1e-6, '엔화는 1엔당으로 저장');
ok(idx.CNY && idx.CNY.length === idx.USD.length, 'CNH → CNY');
ok(!idx.ARS, 'ARS는 과거 없음');
ok(idx.USD.every((r, i) => !i || r[0] > idx.USD[i - 1][0]), '날짜 오름차순');

// ── 3. 금요일 고시 수집 + 급변(고시 기준) ──
official['20261217'] = { USD: 1438.1, JPY: 9.36, CNH: 199, EUR: 1520 };
official['20261218'] = { USD: 1453.0, JPY: 9.35, CNH: 199.4, EUR: 1521.7 };   // +1.04%
at('2026-12-17T11:30:00+09:00'); env.run('dailyCollect()');
let sent0 = ntfys().length;
at('2026-12-18T10:00:00+09:00');
env.run('dailyCollect()');                                 // 고시 전(실제로는 빈 응답이지만 여기선 값이 옴) — 한 번만 저장되는지 아래서 확인
const before = env.sheet('일별환율').getLastRow();
env.run('dailyCollect()');
ok(env.sheet('일별환율').getLastRow() === before, '같은 날 두 번 저장 안 함');
let msgs = ntfys().slice(sent0);
ok(msgs.some(m => /미국 달러 급등 \+1\.04%/.test(m.title) && /오늘 고시/.test(m.message)), '고시 기준 급변 알림: ' + JSON.stringify(msgs.map(m => m.title)));
ok(msgs.some(m => /오늘의 환율/.test(m.title) && /USD 1,453\.00 \(\+1\.04%\)/.test(m.message) && /JPY\(100\) 935\.00/.test(m.message)), '매일 요약');
ok(!msgs.some(m => /엔 급/.test(m.title)), '엔화는 기준 미만');
const ars = env.run("rateOn_(dailyIndex_(true), 'ARS', '2026-12-18', false)");
ok(ars && Math.abs(ars[1] - 1.44) < 1e-9 && /시장/.test(ars[4]), 'ARS 시장 환율 1.44');

// ── 4. 장중 급변 (전일 1438.1 기준) ──
sent0 = ntfys().length;
tdPrice = { 'USD/KRW': 1453.5, 'JPY/KRW': 9.36 };       // +1.07% — 이미 고시로 알린 방향 → 다시 안 보냄
at('2026-12-18T13:10:00+09:00'); env.run('intradayTick()');
ok(ntfys().length === sent0, '같은 단계 중복 없음');
tdPrice['USD/KRW'] = 1460.0;                              // +1.52% → 2단계
at('2026-12-18T13:20:00+09:00'); env.run('intradayTick()');
msgs = ntfys().slice(sent0);
ok(msgs.length === 1 && /급등 \+1\.52%/.test(msgs[0].title) && msgs[0].sequence_id === 'fx-surge-USD', '2단계 알림 ' + JSON.stringify(msgs));
tdPrice['JPY/KRW'] = 9.20;                                // 9.36 대비 -1.71%
at('2026-12-18T13:30:00+09:00'); env.run('intradayTick()');
msgs = ntfys().slice(sent0 + 1);
ok(msgs.length === 1 && /일본 엔 급락 -1\.71%/.test(msgs[0].title) && /100엔 920\.00원/.test(msgs[0].message), '엔화 급락 ' + JSON.stringify(msgs));
ok(env.sheet('장중시세').getLastRow() === 1 + 6, '장중 시세 6줄');

// 목표 환율: 하한 1,455 → 1,452에서 알림, 다시 내려가도 한 번만, 되돌아갔다 오면 다시
env.run(`saveAlertSettings('${key}', { alertCurs: ['USD','JPY'], threshold: 1, step: 0.5, targets: { USD: { low: 1455, high: '' }, JPY: { low: '', high: '' } }, quiet: '23:00-07:00', summary: true })`);
sent0 = ntfys().length;
tdPrice['USD/KRW'] = 1452;
at('2026-12-18T13:40:00+09:00'); env.run('intradayTick()');
at('2026-12-18T13:50:00+09:00'); env.run('intradayTick()');
msgs = ntfys().slice(sent0);
ok(msgs.length === 1 && /목표 환율 하한 도달/.test(msgs[0].title) && /충전 적기/.test(msgs[0].message), '목표 하한 1번 ' + JSON.stringify(msgs));
tdPrice['USD/KRW'] = 1460; at('2026-12-18T14:00:00+09:00'); env.run('intradayTick()');
tdPrice['USD/KRW'] = 1450; at('2026-12-18T14:10:00+09:00'); env.run('intradayTick()');
ok(ntfys().slice(sent0).filter(m => /목표/.test(m.title)).length === 2, '되돌아갔다 다시 내려오면 재알림');

// 다음 날짜: 급변 단계 초기화 / 주말에는 장중 건너뜀
const tdBefore = tdCalls;
at('2026-12-19T12:00:00+09:00'); env.run('intradayTick()');   // 토요일 12시
ok(tdCalls === tdBefore, '토요일 장중 건너뜀');
at('2026-12-19T06:30:00+09:00'); env.run('intradayTick()');   // 토 06:30은 아직 열림
ok(tdCalls === tdBefore + 1, '토요일 07시 전은 확인');
ok(env.run('alertState_().surge.USD_up') === undefined, '날짜 바뀌면 단계 초기화');

// 조용한 시간 우선순위
at('2026-12-18T23:30:00+09:00');
ok(env.run('quietNow_(readSettings_())') === true, '23:30 조용한 시간');
at('2026-12-18T14:30:00+09:00');
ok(env.run('quietNow_(readSettings_())') === false, '14:30 아님');
ok(env.run('surgeStep_(0.99, 1, 0.5)') === 0 && env.run('surgeStep_(1.0, 1, 0.5)') === 1 && env.run('surgeStep_(-2.01, 1, 0.5)') === 3, 'surgeStep_');

// Twelve Data 오류 → 오류로그, 알림 없음
tdError = { code: 429, message: 'You have run out of API credits for the current minute.', status: 'error' };
sent0 = ntfys().length;
at('2026-12-18T14:40:00+09:00'); env.run('intradayTick()');
ok(ntfys().length === sent0 && env.sheet('오류로그').getLastRow() >= 2, 'Twelve Data 오류 기록');
tdError = null;

// ── 5. 웹 API ──
at('2026-12-19T15:00:00+09:00');                          // 토요일
ok(J(env.get({ api: 'rate', cur: 'USD', k: 'nope' })).ok === false, '잘못된 키 거절');
const links = env.run(`addApp('${key}', '거래수첩', '')`);
const appKey = links.apps[0].key;
ok(/^fx_[0-9a-f]{20}$/.test(appKey), '앱 키 발급');
let r = J(env.get({ api: 'rate', cur: 'USD', date: '20261219', k: appKey }));
ok(r.ok && r.rate === 1453 && r.date === '2026-12-18' && r.exact === false && r.src === '수출입은행' && r.tts > r.rate, '토요일 → 금요일 고시 ' + JSON.stringify(r));
r = J(env.get({ api: 'rate', cur: 'jpy', date: '2026-12-17', k: appKey }));
ok(r.ok && Math.abs(r.rate - 9.36) < 1e-9 && r.unit === 100 && r.exact, '엔화 1엔당 + unit 100');
r = J(env.get({ api: 'rate', cur: 'CNH', k: appKey }));
ok(r.ok && r.cur === 'CNY', 'CNH 요청 → CNY');
r = J(env.get({ api: 'convert', cur: 'ARS', amt: '15000', date: '20261218', fee: '1.5', k: appKey }));
ok(r.ok && r.krw === Math.round(15000 * 1.44 * 1.015) && /ARS 15,000\.00 × 1\.4400원 \+ 수수료 1\.5%/.test(r.note), 'ARS 환산 ' + JSON.stringify(r));
r = J(env.get({ api: 'convert', cur: 'USD', amt: '4.17', date: '2026-12-18', kind: 'tts', k: appKey }));
ok(r.ok && r.krw === Math.round(4.17 * 1453 * 1.01), '송금 보낼 때 환율');
r = J(env.get({ api: 'rate', cur: 'USD', date: '2020-01-02', k: appKey }));
ok(r.ok && r.date === env.run('dailyIndex_().USD[0][0]'), '설치 전 날짜 → 가장 오래된 값');
r = J(env.get({ api: 'rate', cur: 'THB', k: appKey }));
ok(r.ok === false, '받지 않는 통화(THB)는 er에 없으면 실패');
r = J(env.get({ api: 'latest', k: appKey }));
ok(r.ok && r.data.rates.length === 5 && r.data.rates[0].cur === 'USD' && r.data.rates[0].live > 0, 'latest');
r = J(env.get({ api: 'usage', app: '거래수첩', month: '2026-12', usd: '0.84', calls: '31', k: appKey }));
ok(r.ok && r.krw > 1100 && r.krw < 1300, 'Claude 비용 보고 ' + JSON.stringify(r));
J(env.get({ api: 'usage', app: '거래수첩', month: '2026-12', usd: '0.90', calls: '33', k: appKey }));
ok(env.sheet('Claude비용').getLastRow() === 2 && env.sheet('Claude비용').getRange(2, 3).getValue() === 0.9, '같은 달·앱은 덮어씀');
ok(J(env.get({ api: 'usage', month: '12월', usd: 1, k: appKey })).ok === false, 'month 형식 오류');
ok(J(env.get({ api: 'app', k: key })).app.title === '환율지기', 'api=app');
ok(J(env.get({ api: 'app', k: appKey })).ok === false, 'api=app은 VIEW_KEY만');
ok(/접근 키/.test(env.get({}).getContent()), '키 없이 화면 거절');
const page = env.get({ k: key });
ok(page.getContent().includes("const KEY = '" + key + "'") && page.xfo === 'ALLOWALL', '화면 + iframe 허용');

// ── 6. 화면 함수 ──
const home = env.run(`getHome('${key}')`);
ok(home.summary.rates[0].cur === 'USD' && home.intra.USD.length > 3 && home.alerts.length > 0 && home.app.title === '환율지기', 'getHome');
ok(home.status.keys.td && home.status.triggers.length === 5, '상태');
const ch = env.run(`getChart('${key}', 'USD', 365)`);
ok(ch.pts.length > 250 && ch.hi[1] >= ch.lo[1] && ch.target.low === 1455, 'getChart');
let c = env.run(`calc('${key}', { dir: 'toKrw', cur: 'USD', amt: '20', date: '2026-12-18', fee: '', kind: 'base' })`);
ok(c.krw === 29060, '계산기 외화→원화 ' + c.krw);
c = env.run(`calc('${key}', { dir: 'toFx', cur: 'JPY', amt: '100000', date: '2026-12-18', fee: '', kind: 'base' })`);
ok(Math.abs(c.fx - 100000 / 9.35) < 0.01, '계산기 원화→엔');
assert.throws(() => env.run(`saveAlertSettings('${key}', { alertCurs: ['USD'], threshold: 1, step: 0.5, targets: { USD: { low: 1500, high: 1400 } }, quiet: '' })`), /하한/); n++;
assert.throws(() => env.run(`saveAlertSettings('${key}', { alertCurs: ['USD'], threshold: 0, step: 0.5, targets: {}, quiet: '' })`), /급변 기준/); n++;
const s2 = env.run(`saveAlertSettings('${key}', { alertCurs: ['USD'], threshold: 1.0, step: 0.5, targets: { USD: { low: '1,400', high: '' }, JPY: { low: '', high: '' } }, quiet: '', summary: false })`);
ok(s2.targets.USD.low === 1400 && s2.alertCurs.join() === 'USD' && s2.summary === false && s2.quiet === '', '설정 저장');
env.run(`addCharge('${key}', { date: '2026-12-18', usd: '20', krw: '', memo: '' })`);
const L = env.run(`getLinks('${key}')`);
ok(L.charges[0].krw === 29060 && L.costs.length === 1 && L.execUrl, '충전 기록·연계');
ok(L.apps[0].calls >= 1, '호출 수 반영: ' + L.apps[0].calls);
env.run(`deleteCharge('${key}', '${L.charges[0].id}')`);
ok(env.sheet('크레딧충전').getLastRow() === 1, '충전 삭제');
const app = env.run(`saveApp('${key}', { title: '환율', icon: 'won', color: '#13795b', img: '' })`);
ok(app.title === '환율' && app.icon === 'won', '앱 모양 저장');
assert.throws(() => env.run(`saveApp('${key}', { title: 'x', icon: 'zzz', color: '#000000' })`), /아이콘/); n++;
assert.throws(() => env.run(`getHome('wrong')`), /접근 키/); n++;
env.run(`removeApp('${key}', '거래수첩')`);
ok(J(env.get({ api: 'rate', cur: 'USD', k: appKey })).ok === false, '앱 삭제하면 키 무효');

// ── 7. 정리 ──
at('2027-03-30T07:00:00+09:00');
env.run('morningTidy()');
ok(env.sheet('장중시세').getLastRow() === 1, '90일 지난 장중 시세 삭제');

console.log('통과 ' + n + '개');
