/**
 * FxHub.gs — 환율지기 연계용 공통 코드 (다른 앱의 Apps Script 프로젝트에 이 파일을 그대로 추가)
 * v1, 2026-12-19
 *
 * 스크립트 속성 2개를 넣으면 환율지기 환율을 쓰고, 없거나 연결이 안 되면 null을 돌려줘 기존 방식으로 넘어갑니다.
 *   FX_HUB_URL   환율지기 웹앱 주소 (…/exec)
 *   FX_HUB_KEY   환율지기 › 연계 탭에서 발급한 이 앱의 키
 *
 * 쓰는 법
 *   fxHubRate_('USD', new Date())            → { rate: 1452.3(1달러당), date: '2026-12-19', src: '수출입은행', ... } 또는 null
 *   fxHubRate_('JPY', '2026-12-12')          → 1엔당 값 (표시할 때 ×100)
 *   fxHubConvert_('ARS', 15000, date, 1.5)   → { krw: 21540, rate, note: 'ARS 15,000 × 1.4123원 + 수수료 1.5% (…)' } 또는 null
 *   fxHubUsd_()                              → 오늘 달러 환율 숫자 또는 null (AI 비용 표시용)
 *   fxHubReportUsage_('거래수첩', '2026-12', 0.84, 31)   → 이 앱의 그 달 Claude 사용액(USD 누적)을 환율지기에 보고
 */

var FXHUB_TZ = 'Asia/Seoul';

function fxHubConf_() {
  var p = PropertiesService.getScriptProperties();
  var url = String(p.getProperty('FX_HUB_URL') || '').trim(), key = String(p.getProperty('FX_HUB_KEY') || '').trim();
  return url && key ? { url: url, key: key } : null;
}

function fxHubGet_(params) {
  var c = fxHubConf_();
  if (!c) return null;
  params.k = c.key;
  var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  try {
    var res = UrlFetchApp.fetch(c.url + (c.url.indexOf('?') >= 0 ? '&' : '?') + q, { muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) return null;
    var j = JSON.parse(res.getContentText());
    return j && j.ok ? j : null;
  } catch (e) { return null; }
}

function fxHubYmd_(date) {
  if (date instanceof Date) return Utilities.formatDate(date, FXHUB_TZ, 'yyyy-MM-dd');
  return String(date || '').trim() || Utilities.formatDate(new Date(), FXHUB_TZ, 'yyyy-MM-dd');
}

/** 날짜 환율(1단위 원화). 지난 날짜는 6시간, 오늘은 30분 캐시 */
function fxHubRate_(cur, date) {
  cur = String(cur || '').toUpperCase();
  if (!cur) return null;
  var d = fxHubYmd_(date);
  var today = Utilities.formatDate(new Date(), FXHUB_TZ, 'yyyy-MM-dd');
  var ck = 'fxhub_' + cur + '_' + d, cache = CacheService.getScriptCache();
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  var j = fxHubGet_({ api: 'rate', cur: cur, date: d });
  if (!j || !(j.rate > 0)) return null;
  var out = { cur: j.cur, rate: j.rate, date: j.date, src: '환율지기·' + j.src, ttb: j.ttb || null, tts: j.tts || null };
  cache.put(ck, JSON.stringify(out), d < today ? 21600 : 1800);
  return out;
}

/** 외화 → 원화 (fee: 수수료 %) */
function fxHubConvert_(cur, amt, date, fee) {
  var r = fxHubRate_(cur, date);
  if (!r) return null;
  var f = Number(fee) || 0, a = Number(amt) || 0;
  var krw = Math.round(a * r.rate * (1 + f / 100));
  var shown = r.rate * (cur === 'JPY' ? 100 : 1);
  var note = cur + ' ' + a.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' × ' +
    (cur === 'JPY' ? '100엔 ' : '') + shown.toLocaleString('ko-KR', { maximumFractionDigits: shown >= 100 ? 2 : 4 }) + '원' +
    (f ? ' + 수수료 ' + f + '%' : '') + ' (' + r.src + ' ' + r.date.slice(5).replace('-', '/') + ' 기준)';
  return { krw: krw, rate: r.rate, date: r.date, src: r.src, note: note };
}

/** 오늘 달러 환율 숫자 (AI 비용 원화 표시용) */
function fxHubUsd_() {
  var r = fxHubRate_('USD', new Date());
  return r ? r.rate : null;
}

/** Claude 비용 보고: month = 'yyyy-MM', usd = 그 달 누적 사용액. 실패해도 앱 동작에는 영향 없음 */
function fxHubReportUsage_(app, month, usd, calls) {
  var j = fxHubGet_({ api: 'usage', app: app, month: month, usd: Math.round(Number(usd) * 10000) / 10000, calls: Number(calls) || 0 });
  return !!j;
}
