/**
 * 환율지기 — Code.gs (v1.1, 2026-12-20: 위젯용 ?api=widget에 추이 자료 추가)
 * 구글 시트에 붙은 Apps Script. 환율 수집 + 달러·엔화 급변 알림(ntfy) + 다른 앱용 환산 API + 웹앱 화면(Index.html).
 * 시작 페이지(GitHub Pages, web/index.html)로 홈 화면 아이콘·이름을 앱 안 '앱 모양'에서 바꿈 (우리동 앱과 같은 방식).
 *
 * 스크립트 속성(키)
 *   KOREAEXIM_API_KEY   한국수출입은행 현재환율 API 인증키 (가계부와 같은 키 사용 가능)
 *   TWELVEDATA_KEY      Twelve Data API 키 (무료 Basic: 분당 8회·하루 800회) — 달러·엔화 장중 시세
 *   NTFY_TOPIC          ntfy 주제 이름 (길고 무작위로)
 *   NTFY_TOKEN          (선택) ntfy 접근 토큰
 *
 * 데이터 소스
 *   일별 공식: 수출입은행 AP01 매매기준율·송금 받을 때(TTB)·보낼 때(TTS), 영업일 11시 무렵 고시
 *   ARS 등 미고시 통화: open.er-api.com 시장 환율(하루 1회 갱신, 키 없음)
 *   장중(급변 감지): Twelve Data /price USD/KRW·JPY/KRW, 10분 간격
 */

const TZ = 'Asia/Seoul';
const SHEET = { SET: '설정', DAILY: '일별환율', INTRA: '장중시세', ALERT: '알림로그', APPS: '연계', COST: 'Claude비용', CHARGE: '크레딧충전', ERR: '오류로그' };
const KEY_NAMES = ['KOREAEXIM_API_KEY', 'TWELVEDATA_KEY', 'NTFY_TOPIC', 'NTFY_TOKEN'];

/** 통화 정보: unit = 화면 표시 단위(엔화 100엔), exim = 수출입은행 코드, td = Twelve Data 기호 */
const CUR_INFO = {
  USD: { name: '미국 달러', unit: 1, exim: 'USD', td: 'USD/KRW', flag: '🇺🇸' },
  JPY: { name: '일본 엔', unit: 100, exim: 'JPY', td: 'JPY/KRW', flag: '🇯🇵' },
  CNY: { name: '중국 위안', unit: 1, exim: 'CNH', td: 'CNY/KRW', flag: '🇨🇳' },
  EUR: { name: '유로', unit: 1, exim: 'EUR', td: 'EUR/KRW', flag: '🇪🇺' },
  ARS: { name: '아르헨티나 페소', unit: 1, exim: '', td: '', flag: '🇦🇷' },
};
const INTRA_CURS = ['USD', 'JPY'];             // 장중 시세를 받는 통화 (Twelve Data 호출: 2개 × 6회/시간 × 24 = 하루 288회)
const APP_ICONS = ['exchange', 'won', 'dollar', 'chart', 'globe', 'bell'];

const DAILY_HEADERS = ['날짜', '통화', '기준율(1단위)', '송금받을때(TTB)', '송금보낼때(TTS)', '출처', '수집시각'];
const INTRA_HEADERS = ['시각', '통화', '시세(1단위)'];
const ALERT_HEADERS = ['시각', '종류', '통화', '환율(표시단위)', '전일 대비(%)', '내용', '발송'];
const APPS_HEADERS = ['앱', '키', '메모', '마지막 호출', '호출 수'];
const COST_HEADERS = ['월', '앱', 'USD', '호출 수', '적용 환율', '원화', '보고 시각'];
const CHARGE_HEADERS = ['날짜', 'USD', '적용 환율', '원화(실제 결제)', '메모', 'ID'];

const SETTINGS_DEFAULT = [
  ['VIEW_KEY', '', '앱 접근 키 (setup이 자동 생성, 시작 페이지 주소 #k= 값)'],
  ['수집 통화', 'USD,JPY,CNY,EUR,ARS', '쉼표로 구분'],
  ['급변 알림 통화', 'USD,JPY', '장중 시세로 감지 (USD, JPY만 가능)'],
  ['급변 기준(%)', 1.0, '전 영업일 매매기준율 대비 이만큼 움직이면 알림'],
  ['추가 알림 간격(%p)', 0.5, '같은 날 더 움직이면 이 간격마다 다시 알림 (예: 1.0 → 1.5 → 2.0%)'],
  ['목표 USD 하한', '', '이 값 이하로 내려가면 알림 (원/달러, 빈칸이면 끔)'],
  ['목표 USD 상한', '', '이 값 이상으로 오르면 알림 (원/달러, 빈칸이면 끔)'],
  ['목표 JPY 하한', '', '100엔 기준, 빈칸이면 끔'],
  ['목표 JPY 상한', '', '100엔 기준, 빈칸이면 끔'],
  ['조용한 시간', '23:00-07:00', '이 시간에는 알림을 조용히(우선순위 낮음) 보냄, 빈칸이면 끔'],
  ['매일 요약', '켜기', '켜기 / 끄기 — 고시 환율 수집 뒤 5개 통화 요약 1건'],
  ['계산기 수수료(%)', 0, '계산기 기본 수수료'],
  ['ntfy 서버', 'https://ntfy.sh', ''],
  ['앱 이름', '환율지기', '홈 화면 이름'],
  ['앱 아이콘', 'exchange', APP_ICONS.join(' / ')],
  ['앱 색', '#0e4d64', '아이콘 바탕색'],
  ['앱 사진', '', '직접 올린 아이콘 사진 (앱 › 연계 › 앱 모양에서 올림)'],
];

/* ───────────────────────── 1. 설치 ───────────────────────── */

/** 처음 한 번 실행: 탭 만들기, 접근 키 생성 */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  const set = ensureSheet_(SHEET.SET, ['항목', '값', '설명']);
  const have = {};
  if (set.getLastRow() > 1) set.getRange(2, 1, set.getLastRow() - 1, 1).getValues().forEach(function (r) { have[String(r[0]).trim()] = true; });
  const add = SETTINGS_DEFAULT.filter(function (r) { return !have[r[0]]; });
  if (add.length) set.getRange(set.getLastRow() + 1, 1, add.length, 3).setValues(add);
  set.getRange('B:B').setNumberFormat('@');
  if (!readSettings_(true).viewKey) setSetting_('VIEW_KEY', Utilities.getUuid().replace(/-/g, ''));

  ensureSheet_(SHEET.DAILY, DAILY_HEADERS).getRange('A:B').setNumberFormat('@');
  ensureSheet_(SHEET.INTRA, INTRA_HEADERS).getRange('A:B').setNumberFormat('@');
  ensureSheet_(SHEET.ALERT, ALERT_HEADERS);
  ensureSheet_(SHEET.APPS, APPS_HEADERS).getRange('B:B').setNumberFormat('@');
  ensureSheet_(SHEET.COST, COST_HEADERS).getRange('A:B').setNumberFormat('@');
  ensureSheet_(SHEET.CHARGE, CHARGE_HEADERS).getRange('A:A').setNumberFormat('@');
  ensureSheet_(SHEET.ERR, ['시각', '어디서', '내용']);

  const s = readSettings_(true);
  Logger.log('VIEW_KEY = ' + s.viewKey);
  Logger.log('다음 순서: 스크립트 속성(KOREAEXIM_API_KEY, TWELVEDATA_KEY, NTFY_TOPIC) → checkKeys → backfillHistory → installTriggers → 웹앱 배포');
}

function ensureSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 트리거: 일별 수집 11:30·13:00·15:00(재시도), 장중 10분, 아침 정리 07:00 */
function installTriggers() {
  const mine = ['dailyCollect', 'intradayTick', 'morningTidy'];
  ScriptApp.getProjectTriggers().forEach(function (t) { if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyCollect').timeBased().everyDays(1).atHour(11).nearMinute(30).inTimezone(TZ).create();
  ScriptApp.newTrigger('dailyCollect').timeBased().everyDays(1).atHour(13).nearMinute(0).inTimezone(TZ).create();
  ScriptApp.newTrigger('dailyCollect').timeBased().everyDays(1).atHour(15).nearMinute(0).inTimezone(TZ).create();
  ScriptApp.newTrigger('intradayTick').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('morningTidy').timeBased().everyDays(1).atHour(7).nearMinute(0).inTimezone(TZ).create();
  Logger.log('트리거 5개를 만들었습니다 (11:30·13:00·15:00 일별 수집, 10분 장중, 07:00 정리).');
}

/** 편집기에서 실행: 키 3개가 실제로 되는지 확인 */
function checkKeys() {
  const p = PropertiesService.getScriptProperties();
  const out = [];
  const ex = p.getProperty('KOREAEXIM_API_KEY') ? eximFetch_(lastWeekday_()) : { err: '키 없음' };
  out.push('수출입은행: ' + (ex.err ? '실패 — ' + ex.err : '정상 (' + Object.keys(ex.map).length + '개 통화, USD ' + (ex.map.USD ? ex.map.USD.rate : '-') + ')'));
  const er = erFetch_();
  out.push('open.er-api: ' + (er.err ? '실패 — ' + er.err : '정상 (ARS ' + (er.rates.ARS ? fmtRate_('ARS', er.rates.ARS) : '-') + '원)'));
  const td = p.getProperty('TWELVEDATA_KEY') ? tdFetch_(INTRA_CURS) : { err: '키 없음' };
  out.push('Twelve Data: ' + (td.err ? '실패 — ' + td.err : '정상 (' + INTRA_CURS.map(function (c) { return c + ' ' + (td.prices[c] ? fmtRate_(c, td.prices[c]) : '-'); }).join(', ') + ')'));
  out.push('ntfy 주제: ' + (p.getProperty('NTFY_TOPIC') ? '있음' : '없음 — 알림이 가지 않습니다'));
  Logger.log(out.join('\n'));
  return out;
}

/* ───────────────────────── 2. 설정 ───────────────────────── */

function readSettings_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const hit = cache.get('settings'); if (hit) return JSON.parse(hit); }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.SET);
  const m = {};
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { m[String(r[0]).trim()] = r[1]; });
  const num = function (k, d) { const v = Number(String(m[k] === undefined ? '' : m[k]).replace(/,/g, '')); return m[k] !== '' && m[k] !== undefined && isFinite(v) ? v : d; };
  const opt = function (k) { const v = num(k, NaN); return isFinite(v) && v > 0 ? v : null; };
  const list = function (k, d) { return String(m[k] === undefined || m[k] === '' ? d : m[k]).toUpperCase().split(/[,\s]+/).filter(function (c) { return CUR_INFO[c]; }); };
  const s = {
    viewKey: String(m['VIEW_KEY'] || '').trim(),
    curs: list('수집 통화', 'USD,JPY,CNY,EUR,ARS'),
    alertCurs: list('급변 알림 통화', 'USD,JPY').filter(function (c) { return INTRA_CURS.indexOf(c) >= 0; }),
    threshold: num('급변 기준(%)', 1.0),
    step: Math.max(0.1, num('추가 알림 간격(%p)', 0.5)),
    targets: { USD: { low: opt('목표 USD 하한'), high: opt('목표 USD 상한') }, JPY: { low: opt('목표 JPY 하한'), high: opt('목표 JPY 상한') } },
    quiet: String(m['조용한 시간'] === undefined ? '23:00-07:00' : m['조용한 시간']).trim(),
    summary: String(m['매일 요약'] || '켜기').trim() !== '끄기',
    fee: num('계산기 수수료(%)', 0),
    ntfyServer: String(m['ntfy 서버'] || 'https://ntfy.sh').trim().replace(/\/+$/, ''),
    app: {
      title: String(m['앱 이름'] || '환율지기').trim().slice(0, 20),
      icon: APP_ICONS.indexOf(String(m['앱 아이콘']).trim()) >= 0 ? String(m['앱 아이콘']).trim() : 'exchange',
      color: /^#[0-9a-fA-F]{6}$/.test(String(m['앱 색']).trim()) ? String(m['앱 색']).trim() : '#0e4d64',
      img: /^data:image\/(png|jpeg);base64,/.test(String(m['앱 사진'] || '')) ? String(m['앱 사진']) : '',
    },
  };
  if (s.curs.indexOf('USD') < 0) s.curs.unshift('USD');
  cache.put('settings', JSON.stringify(s), 300);
  return s;
}

function setSetting_(key, value) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.SET);
  const n = sh.getLastRow();
  const keys = n > 1 ? sh.getRange(2, 1, n - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
  const i = keys.indexOf(key);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(value);
  else sh.appendRow([key, value, '']);
  CacheService.getScriptCache().remove('settings');
}

/* ───────────────────────── 3. 외부 API ───────────────────────── */

/** 수출입은행 AP01 → { map: {USD:{rate,ttb,tts}, JPY:{rate(1엔당)...}, CNY(CNH)...}, err } — 휴일·고시 전이면 map이 비어 있음 */
function eximFetch_(ymd) {
  const key = String(PropertiesService.getScriptProperties().getProperty('KOREAEXIM_API_KEY') || '').trim();
  if (!key) return { map: {}, err: 'KOREAEXIM_API_KEY 없음' };
  let res;
  try {
    res = UrlFetchApp.fetch('https://oapi.koreaexim.go.kr/site/program/financial/exchangeJSON?authkey=' + encodeURIComponent(key) +
      '&searchdate=' + ymd + '&data=AP01', { muteHttpExceptions: true, followRedirects: true });
  } catch (e) { return { map: {}, err: '연결 실패: ' + String(e && e.message || e).slice(0, 80) }; }
  if (res.getResponseCode() !== 200) return { map: {}, err: 'HTTP ' + res.getResponseCode() };
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { return { map: {}, err: '응답을 읽지 못함' }; }
  return parseExim_(data);
}

function parseExim_(data) {
  if (!Array.isArray(data)) return { map: {}, err: '응답 형식 오류' };
  if (data.length && Number(data[0].result) !== 1) {
    return { map: {}, err: { 2: '데이터 코드 오류', 3: '인증키 오류', 4: '하루 요청 한도 초과' }[Number(data[0].result)] || ('결과 코드 ' + data[0].result) };
  }
  const n = function (v) { return Number(String(v || '').replace(/,/g, '')) || 0; };
  const byExim = {};
  data.forEach(function (x) {
    let u = String(x.cur_unit || '').trim().toUpperCase(), div = 1;
    const mm = u.match(/^([A-Z]{3})\s*\((\d+)\)/);
    if (mm) { u = mm[1]; div = Number(mm[2]) || 1; }
    const r = n(x.deal_bas_r) / div;
    if (/^[A-Z]{3}$/.test(u) && r > 0) byExim[u] = { rate: r, ttb: n(x.ttb) / div, tts: n(x.tts) / div };
  });
  const map = {};
  Object.keys(CUR_INFO).forEach(function (c) {
    const ex = CUR_INFO[c].exim;
    if (ex && byExim[ex]) map[c] = byExim[ex];
    else if (c === 'CNY' && byExim.CNY) map[c] = byExim.CNY;
  });
  return { map: map, err: '' };
}

/** open.er-api.com (USD 기준) → { rates: {KRW, ARS, ...}, updated, err } */
function erFetch_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('er_latest');
  if (hit) return JSON.parse(hit);
  let out;
  try {
    const res = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/USD', { muteHttpExceptions: true });
    const j = JSON.parse(res.getContentText());
    if (res.getResponseCode() === 200 && j && j.result === 'success' && j.rates && j.rates.KRW) {
      out = { rates: j.rates, updated: String(j.time_last_update_utc || ''), err: '' };
      cache.put('er_latest', JSON.stringify(out), 3 * 3600);
    } else out = { rates: {}, err: 'HTTP ' + res.getResponseCode() + ' ' + String(j && (j['error-type'] || j.result) || '') };
  } catch (e) { out = { rates: {}, err: '연결 실패: ' + String(e && e.message || e).slice(0, 80) }; }
  return out;
}
/** 원화 환율(1단위) = KRW / 통화 (USD 기준 표에서) */
function erKrw_(rates, cur) { return rates && rates.KRW && rates[cur] ? rates.KRW / rates[cur] : 0; }

/** Twelve Data /price 묶음 요청 → { prices: {USD: 1452.3, JPY: 9.35}, err } */
function tdFetch_(curs) {
  const key = String(PropertiesService.getScriptProperties().getProperty('TWELVEDATA_KEY') || '').trim();
  if (!key) return { prices: {}, err: 'TWELVEDATA_KEY 없음' };
  const syms = curs.map(function (c) { return CUR_INFO[c].td; }).filter(String);
  let res, j;
  try {
    res = UrlFetchApp.fetch('https://api.twelvedata.com/price?symbol=' + encodeURIComponent(syms.join(',')) + '&apikey=' + encodeURIComponent(key), { muteHttpExceptions: true });
    j = JSON.parse(res.getContentText());
  } catch (e) { return { prices: {}, err: '연결 실패: ' + String(e && e.message || e).slice(0, 80) }; }
  return parseTd_(j, curs);
}

function parseTd_(j, curs) {
  if (!j || typeof j !== 'object') return { prices: {}, err: '응답 형식 오류' };
  if (j.status === 'error' || j.code) return { prices: {}, err: (j.code ? j.code + ' ' : '') + String(j.message || '오류').slice(0, 120) };
  const prices = {}, errs = [];
  curs.forEach(function (c) {
    const sym = CUR_INFO[c].td;
    const node = curs.length === 1 ? j : j[sym];        // 한 종목이면 {price}, 여러 종목이면 {"USD/KRW":{price}}
    const p = node && Number(node.price);
    if (p > 0) prices[c] = p;
    else errs.push(c + ': ' + String(node && node.message || '값 없음').slice(0, 60));
  });
  return { prices: prices, err: Object.keys(prices).length ? '' : errs.join(' / ') };
}

/* ───────────────────────── 4. 일별 수집 ───────────────────────── */

/**
 * 트리거(11:30·13:00·15:00): 오늘 고시 환율이 아직 없으면 수출입은행에서 받고, ARS 등은 open.er-api 값으로 저장.
 * 오늘 처음 고시가 들어오면 전일 대비 급변 확인 + 매일 요약.
 */
function dailyCollect() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const s = readSettings_(true);
    const today = ymd_(new Date());
    const idx = dailyIndex_(true);
    const have = function (c) { const a = idx[c] || []; return a.length && a[a.length - 1][0] === today; };
    const rows = [];
    let newOfficial = false;

    const needExim = s.curs.some(function (c) { return CUR_INFO[c].exim && !have(c); });
    if (needExim && isWeekday_(new Date())) {
      const ex = eximFetch_(today.replace(/-/g, ''));
      if (ex.err) logErr_('수출입은행', ex.err);
      s.curs.forEach(function (c) {
        const r = ex.map[c];
        if (r && !have(c)) { rows.push([today, c, r.rate, r.ttb || '', r.tts || '', '수출입은행', nowStr_()]); newOfficial = true; }
      });
    }
    // 수출입은행이 고시하지 않는 통화(ARS) — 매일 시장 환율, 수출입은행 장애 시 다른 통화도 보조값
    const needEr = s.curs.filter(function (c) { return !have(c) && !rows.some(function (r) { return r[1] === c; }) && (!CUR_INFO[c].exim || Number(Utilities.formatDate(new Date(), TZ, 'H')) >= 15); });
    const er = needEr.length ? erFetch_() : null;
    if (er && er.err) logErr_('open.er-api', er.err);
    needEr.forEach(function (c) {
      if (CUR_INFO[c].exim && !isWeekday_(new Date())) return;      // 주말에는 고시 통화 보조값을 넣지 않음
      const v = er ? erKrw_(er.rates, c) : 0;
      if (v > 0) rows.push([today, c, v, '', '', CUR_INFO[c].exim ? '보조(open.er-api)' : '시장(open.er-api)', nowStr_()]);
    });
    if (rows.length) appendDaily_(rows);
    if (newOfficial) {
      checkDailyAlerts_(s, today);
      if (s.summary) sendDailySummary_(s, today);
    }
  } finally { lock.releaseLock(); }
}

function appendDaily_(rows) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.DAILY);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, DAILY_HEADERS.length).setValues(rows);
  CacheService.getScriptCache().remove('daily_idx');
}

/**
 * 일별 환율 색인 {USD: [[날짜, 기준율, ttb, tts, 출처], ...날짜 오름차순]} — 같은 날짜가 여러 번이면 마지막 값
 * 10분 캐시. (약 5통화 × 1년 = 1,800줄, 50KB 안팎)
 */
function dailyIndex_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const hit = cache.get('daily_idx'); if (hit) return JSON.parse(hit); }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.DAILY);
  const idx = {};
  if (sh && sh.getLastRow() > 1) {
    const by = {};
    sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(function (r) {
      const d = normDate_(r[0]), c = String(r[1]).trim().toUpperCase(), v = Number(r[2]);
      if (!d || !CUR_INFO[c] || !(v > 0)) return;
      (by[c] = by[c] || {})[d] = [d, round_(v, 6), Number(r[3]) || 0, Number(r[4]) || 0, String(r[5] || '')];
    });
    Object.keys(by).forEach(function (c) { idx[c] = Object.keys(by[c]).sort().map(function (d) { return by[c][d]; }); });
  }
  try { cache.put('daily_idx', JSON.stringify(idx), 600); } catch (e) { /* 100KB 초과 시 캐시 생략 */ }
  return idx;
}

/** 날짜(yyyy-MM-dd) 이하 가장 가까운 일별 값. before=true면 그 날짜 미만 */
function rateOn_(idx, cur, d, before) {
  const a = idx[cur] || [];
  for (let i = a.length - 1; i >= 0; i--) { if (before ? a[i][0] < d : a[i][0] <= d) return a[i]; }
  return null;
}

/**
 * 편집기에서 실행: 수출입은행에서 최근 1년 일별 환율 채우기 (차트·1년 최고/최저용)
 * 6분 실행 제한 때문에 나눠서 진행 — 끝날 때까지 여러 번 실행하면 이어서 채움 (하루 한도 1,000회 안쪽)
 */
function backfillHistory() {
  const props = PropertiesService.getScriptProperties();
  const s = readSettings_(true);
  const idx = dailyIndex_(true);
  const start = Date.now();
  let day = Number(props.getProperty('backfill_day') || 1), added = 0, done = false;
  const rows = [];
  while (Date.now() - start < 4.5 * 60 * 1000) {
    if (day > 365) { done = true; break; }
    const dt = new Date(Date.now() - day * 86400000);
    const d = ymd_(dt);
    if (isWeekday_(dt) && !(idx.USD || []).some(function (r) { return r[0] === d; })) {
      const ex = eximFetch_(d.replace(/-/g, ''));
      if (ex.err) { logErr_('backfill', d + ' ' + ex.err); if (/한도|인증키/.test(ex.err)) break; }
      s.curs.forEach(function (c) { const r = ex.map[c]; if (r) rows.push([d, c, r.rate, r.ttb || '', r.tts || '', '수출입은행', nowStr_()]); });
      Utilities.sleep(150);
    }
    day++;
    if (rows.length >= 200) { appendDaily_(rows.splice(0)); }
  }
  if (rows.length) appendDaily_(rows);
  added = day;
  if (done) { props.deleteProperty('backfill_day'); sortDaily_(); Logger.log('1년 채우기를 마쳤습니다.'); }
  else { props.setProperty('backfill_day', String(day)); Logger.log(day + '일 전까지 채웠습니다. 한 번 더 실행해 이어서 채워 주세요.'); }
  return { done: done, day: added };
}

function sortDaily_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.DAILY);
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, DAILY_HEADERS.length).sort([{ column: 1, ascending: true }, { column: 2, ascending: true }]);
  CacheService.getScriptCache().remove('daily_idx');
}

/* ───────────────────────── 5. 장중 시세·급변 알림 ───────────────────────── */

/** 트리거(10분): 달러·엔화 장중 시세 저장 + 급변·목표 환율 확인. 주말(토 07시~월 07시)은 외환시장이 닫혀 건너뜀 */
function intradayTick() {
  const now = new Date();
  if (!marketOpen_(now)) return;
  try { flushCalls_(); } catch (e) { /* 호출 수 반영 실패는 무시 */ }
  if (!PropertiesService.getScriptProperties().getProperty('TWELVEDATA_KEY')) return;
  const td = tdFetch_(INTRA_CURS);
  if (td.err) { logErr_('Twelve Data', td.err); return; }
  const t = Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm');
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.INTRA);
  const rows = Object.keys(td.prices).map(function (c) { return [t, c, td.prices[c]]; });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
  CacheService.getScriptCache().put('intra_last', JSON.stringify({ t: t, p: td.prices }), 3600);
  checkIntraAlerts_(readSettings_(), td.prices, now);
}

function marketOpen_(d) {
  const wd = Number(Utilities.formatDate(d, TZ, 'u')), h = Number(Utilities.formatDate(d, TZ, 'H'));   // u: 1=월 … 7=일
  if (wd === 7) return false;
  if (wd === 6 && h >= 7) return false;
  if (wd === 1 && h < 7) return false;
  return true;
}

/**
 * 급변 판단(순수 함수, 시험용): 기준 대비 변동률이 기준(%) 이상이면 단계 계산.
 * 단계 1 = 기준 도달, 이후 간격(%p)마다 +1. 이미 알린 단계보다 커졌을 때만 알림.
 */
function surgeStep_(pct, threshold, step) {
  const a = Math.abs(pct);
  if (a + 1e-9 < threshold) return 0;
  return Math.floor((a - threshold) / step + 1e-9) + 1;
}

/** 알림 상태: 날짜가 바뀌면 급변 단계 초기화, 목표 환율 상태는 유지 */
function alertState_() {
  const p = PropertiesService.getScriptProperties();
  let st = {};
  try { st = JSON.parse(p.getProperty('alert_state') || '{}'); } catch (e) { st = {}; }
  const today = ymd_(new Date());
  if (st.date !== today) { st.date = today; st.surge = {}; }
  st.surge = st.surge || {}; st.target = st.target || {};
  return st;
}
function saveAlertState_(st) { PropertiesService.getScriptProperties().setProperty('alert_state', JSON.stringify(st)); }

function checkIntraAlerts_(s, prices, now) {
  const idx = dailyIndex_();
  const today = ymd_(now);
  const st = alertState_();
  let dirty = false;
  INTRA_CURS.forEach(function (c) {
    const p = prices[c];
    if (!(p > 0)) return;
    // 1) 급변: 전 영업일 매매기준율 대비
    if (s.alertCurs.indexOf(c) >= 0) {
      const base = rateOn_(idx, c, today, true);
      if (base) {
        const pct = (p - base[1]) / base[1] * 100;
        const k = c + (pct >= 0 ? '_up' : '_down');
        const stp = surgeStep_(pct, s.threshold, s.step);
        if (stp > (st.surge[k] || 0)) {
          st.surge[k] = stp; dirty = true;
          sendAlert_(s, '급변', c, p, pct, base);
        }
      }
    }
    // 2) 목표 환율 (도달하면 1번, 0.2% 되돌아가면 다시 켜짐)
    const tg = s.targets[c] || {};
    const unitP = p * CUR_INFO[c].unit;
    const ts = st.target[c] = st.target[c] || {};
    if (tg.low) {
      if (unitP <= tg.low && !ts.low) { ts.low = true; dirty = true; sendTarget_(s, c, p, 'low', tg.low); }
      else if (ts.low && unitP > tg.low * 1.002) { ts.low = false; dirty = true; }
    } else if (ts.low) { ts.low = false; dirty = true; }
    if (tg.high) {
      if (unitP >= tg.high && !ts.high) { ts.high = true; dirty = true; sendTarget_(s, c, p, 'high', tg.high); }
      else if (ts.high && unitP < tg.high * 0.998) { ts.high = false; dirty = true; }
    } else if (ts.high) { ts.high = false; dirty = true; }
  });
  if (dirty) saveAlertState_(st);
}

/** 고시 환율이 들어왔을 때: 장중 알림이 아직 없었던 방향이면 고시 기준으로 알림 (Twelve Data 장애 대비) */
function checkDailyAlerts_(s, today) {
  const idx = dailyIndex_(true);
  const st = alertState_();
  let dirty = false;
  s.alertCurs.forEach(function (c) {
    const cur = rateOn_(idx, c, today, false), base = rateOn_(idx, c, today, true);
    if (!cur || cur[0] !== today || !base) return;
    const pct = (cur[1] - base[1]) / base[1] * 100;
    const k = c + (pct >= 0 ? '_up' : '_down');
    const stp = surgeStep_(pct, s.threshold, s.step);
    if (stp > 0 && !(st.surge[k] > 0)) { st.surge[k] = stp; dirty = true; sendAlert_(s, '급변(고시)', c, cur[1], pct, base); }
  });
  if (dirty) saveAlertState_(st);
}

function sendAlert_(s, kind, c, p, pct, base) {
  const up = pct >= 0, info = CUR_INFO[c];
  const unitLbl = info.unit === 100 ? '100엔' : '';
  const title = info.name + ' ' + (up ? '급등' : '급락') + ' ' + (up ? '+' : '') + pct.toFixed(2) + '%';
  const msg = (unitLbl ? unitLbl + ' ' : '') + fmtRate_(c, p) + '원 · 전일(' + base[0].slice(5).replace('-', '/') + ' 고시) ' + fmtRate_(c, base[1]) + '원 대비 ' +
    (up ? '+' : '') + fmtNum_((p - base[1]) * info.unit, 2) + '원' + (kind === '급변(고시)' ? '\n오늘 고시 환율 기준' : '');
  const ok = ntfy_(s, { title: title, message: msg, tags: [up ? 'chart_with_upwards_trend' : 'chart_with_downwards_trend'], priority: quietNow_(s) ? 2 : 4, sequence_id: 'fx-surge-' + c });
  logAlert_(kind, c, p * info.unit, pct, title + ' / ' + msg.split('\n')[0], ok);
}

function sendTarget_(s, c, p, side, line) {
  const info = CUR_INFO[c];
  const unitP = p * info.unit;
  const title = info.name + ' 목표 환율 ' + (side === 'low' ? '하한' : '상한') + ' 도달';
  const msg = (info.unit === 100 ? '100엔 ' : '') + fmtRate_(c, p) + '원 — ' + (side === 'low' ? '하한 ' + fmtNum_(line, 2) + '원 이하' + (c === 'USD' ? ' · 크레딧 충전 적기' : '') : '상한 ' + fmtNum_(line, 2) + '원 이상');
  const ok = ntfy_(s, { title: title, message: msg, tags: ['dart'], priority: 4, sequence_id: 'fx-target-' + c + '-' + side });
  logAlert_('목표 환율', c, unitP, '', title + ' / ' + msg, ok);
}

function sendDailySummary_(s, today) {
  const idx = dailyIndex_();
  const lines = s.curs.map(function (c) {
    const cur = rateOn_(idx, c, today, false), base = rateOn_(idx, c, today, true);
    if (!cur) return null;
    const info = CUR_INFO[c];
    const pct = base ? (cur[1] - base[1]) / base[1] * 100 : null;
    return c + (info.unit === 100 ? '(100)' : '') + ' ' + fmtRate_(c, cur[1]) + (pct === null ? '' : ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%)') + (cur[0] !== today ? ' · ' + cur[0].slice(5) : '');
  }).filter(Boolean);
  if (!lines.length) return;
  const ok = ntfy_(s, { title: '오늘의 환율 ' + today.slice(5).replace('-', '/'), message: lines.join('\n'), tags: ['money_with_wings'], priority: 2, sequence_id: 'fx-daily' });
  logAlert_('매일 요약', '', '', '', lines.join(' · '), ok);
}

function quietNow_(s) {
  const m = String(s.quiet || '').match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return false;
  const now = Number(Utilities.formatDate(new Date(), TZ, 'H')) * 60 + Number(Utilities.formatDate(new Date(), TZ, 'm'));
  const a = Number(m[1]) * 60 + Number(m[2]), b = Number(m[3]) * 60 + Number(m[4]);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

function ntfy_(s, payload) {
  const p = PropertiesService.getScriptProperties();
  const topic = String(p.getProperty('NTFY_TOPIC') || '').trim();
  if (!topic) return false;
  payload.topic = topic;
  const token = String(p.getProperty('NTFY_TOKEN') || '').trim();
  const opts = { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(payload) };
  if (token) opts.headers = { Authorization: 'Bearer ' + token };
  let why = '';
  for (let i = 0; i < 3; i++) {
    try {
      const res = UrlFetchApp.fetch(s.ntfyServer + '/', opts);
      const code = res.getResponseCode();
      if (code >= 200 && code < 300) return true;
      why = 'HTTP ' + code;
      if (code !== 429 && code < 500) break;
    } catch (e) { why = String(e && e.message || e).slice(0, 60); }
    Utilities.sleep(1500 * (i + 1));
  }
  logErr_('ntfy', why);
  return false;
}

function logAlert_(kind, c, rate, pct, text, ok) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.ALERT);
  sh.appendRow([nowStr_(), kind, c, rate === '' ? '' : round_(rate, 4), pct === '' ? '' : round_(pct, 2), text, ok ? '보냄' : '실패']);
}

function logErr_(where, msg) {
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.ERR);
    // 같은 오류가 1시간 안에 반복되면 한 번만
    const c = CacheService.getScriptCache(), k = 'err_' + Utilities.base64Encode(where + msg).slice(0, 200);
    if (c.get(k)) return;
    c.put(k, '1', 3600);
    sh.appendRow([nowStr_(), where, String(msg).slice(0, 300)]);
  } catch (e) { /* 무시 */ }
}

/** 트리거(07:00): 장중 시세 90일, 오류로그 500줄, 알림로그 1,000줄만 남김 */
function morningTidy() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cut = Utilities.formatDate(new Date(Date.now() - 90 * 86400000), TZ, 'yyyy-MM-dd');
  const sh = ss.getSheetByName(SHEET.INTRA);
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    const ts = sh.getRange(2, 1, n, 1).getValues();
    let k = 0;
    while (k < n && String(ts[k][0]).slice(0, 10) < cut) k++;
    if (k > 0) sh.deleteRows(2, k);
  }
  [[SHEET.ERR, 500], [SHEET.ALERT, 1000]].forEach(function (x) {
    const t = ss.getSheetByName(x[0]), m = t.getLastRow() - 1;
    if (m > x[1]) t.deleteRows(2, m - x[1]);
  });
}

/* ───────────────────────── 6. 환산 (다른 앱용) ───────────────────────── */

/**
 * 날짜의 환율 (1단위 원화). date 없으면 오늘. 그 날 고시가 없으면(휴일·고시 전) 직전 값.
 * 일별 표에 없으면 오늘 값은 실시간으로 보충(open.er-api).
 */
function rateFor_(cur, date) {
  cur = String(cur || '').toUpperCase();
  if (cur === 'CNH') cur = 'CNY';
  if (cur === 'KRW') return { cur: 'KRW', rate: 1, unit: 1, date: date || ymd_(new Date()), src: '원화', exact: true };
  const d = normDate_(date) || ymd_(new Date());
  const idx = dailyIndex_();
  let r = rateOn_(idx, cur, d, false);
  if (!r && (idx[cur] || []).length && d < idx[cur][0][0]) r = idx[cur][0];      // 설치 전 날짜 → 가장 오래된 값
  if (r) return { cur: cur, rate: r[1], unit: CUR_INFO[cur] ? CUR_INFO[cur].unit : 1, date: r[0], src: r[4], ttb: r[2] || null, tts: r[3] || null, exact: r[0] === d };
  const er = erFetch_();                                                           // 수집 대상이 아닌 통화도 시장 환율로
  const v = erKrw_(er.rates, cur);
  if (v > 0) return { cur: cur, rate: round_(v, 6), unit: CUR_INFO[cur] ? CUR_INFO[cur].unit : 1, date: ymd_(new Date()), src: '시장(open.er-api)', exact: d === ymd_(new Date()) };
  return null;
}

/** 외화 → 원화. kind: base(매매기준율) | tts(송금 보낼 때) | ttb(송금 받을 때). fee %는 더함 */
function convert_(cur, amt, date, fee, kind) {
  const r = rateFor_(cur, date);
  if (!r) return null;
  const a = Number(String(amt).replace(/,/g, '')) || 0;
  let rate = r.rate;
  if (kind === 'tts' && r.tts) rate = r.tts;
  if (kind === 'ttb' && r.ttb) rate = r.ttb;
  const f = Number(fee) || 0;
  const krw = Math.round(a * rate * (1 + f / 100));
  const note = r.cur + ' ' + fmtNum_(a, 2) + ' × ' + fmtRate_(r.cur, rate) + '원' + (f ? ' + 수수료 ' + f + '%' : '') + ' (' + r.src + ' ' + r.date.slice(5).replace('-', '/') + ' 기준)';
  return { cur: r.cur, amt: a, rate: rate, krw: krw, date: r.date, src: r.src, exact: r.exact, note: note };
}

/** 앱 키 확인 → 앱 이름 (VIEW_KEY면 '환율지기') */
function appForKey_(k) {
  k = String(k || '').trim();
  if (!k) return '';
  const s = readSettings_();
  if (k === s.viewKey) return '환율지기';
  const apps = readApps_();
  for (let i = 0; i < apps.length; i++) if (apps[i].key === k) return apps[i].name;
  return '';
}

function readApps_() {
  const c = CacheService.getScriptCache(), hit = c.get('apps');
  if (hit) return JSON.parse(hit);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.APPS);
  const out = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues()
    .filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
    .map(function (r) { return { name: String(r[0]).trim(), key: String(r[1]).trim(), memo: String(r[2] || ''), last: r[3] instanceof Date ? Utilities.formatDate(r[3], TZ, 'yyyy-MM-dd HH:mm') : String(r[3] || ''), calls: Number(r[4]) || 0 }; }) : [];
  c.put('apps', JSON.stringify(out), 600);
  return out;
}

/** 앱별 호출 수: 캐시에 모았다가 10분마다(장중 트리거 때) 시트에 반영 — 호출마다 시트를 쓰지 않음 */
function countCall_(app) {
  if (!app || app === '환율지기') return;
  const c = CacheService.getScriptCache();
  let m = {};
  try { m = JSON.parse(c.get('call_counts') || '{}'); } catch (e) { m = {}; }
  m[app] = (m[app] || 0) + 1;
  m['@' + app] = nowStr_();
  c.put('call_counts', JSON.stringify(m), 21600);
  if (!c.get('call_flush')) { c.put('call_flush', '1', 600); flushCalls_(); }
}
function flushCalls_() {
  const c = CacheService.getScriptCache();
  let m = {};
  try { m = JSON.parse(c.get('call_counts') || '{}'); } catch (e) { return; }
  if (!Object.keys(m).length) return;
  c.remove('call_counts');
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.APPS);
  if (!sh || sh.getLastRow() < 2) return;
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  vals.forEach(function (r) {
    const a = String(r[0]).trim();
    if (m[a]) { r[3] = m['@' + a]; r[4] = (Number(r[4]) || 0) + m[a]; }
  });
  sh.getRange(2, 1, vals.length, 5).setValues(vals);
  c.remove('apps');
}

/** Claude 비용 보고 (앱별·월별 누적 USD를 덮어씀) → 그 달 평균 매매기준율로 원화 환산 */
function reportUsage_(app, month, usd, calls) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) throw new Error('month는 2026-12 형식');
  const u = Number(usd);
  if (!(u >= 0) || u > 100000) throw new Error('usd 값이 올바르지 않습니다');
  const rate = monthAvgUsd_(month);
  const krw = Math.round(u * rate);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.COST);
    const n = sh.getLastRow();
    const vals = n > 1 ? sh.getRange(2, 1, n - 1, 2).getValues() : [];
    let row = -1;
    for (let i = 0; i < vals.length; i++) if (normMonth_(vals[i][0]) === month && String(vals[i][1]) === app) { row = i + 2; break; }
    const data = [month, app, round_(u, 4), Number(calls) || '', round_(rate, 2), krw, nowStr_()];
    if (row > 0) sh.getRange(row, 1, 1, data.length).setValues([data]);
    else sh.appendRow(data);
  } finally { lock.releaseLock(); }
  return { month: month, app: app, usd: u, rate: round_(rate, 2), krw: krw };
}

function monthAvgUsd_(month) {
  const a = (dailyIndex_().USD || []).filter(function (r) { return r[0].slice(0, 7) === month; });
  if (a.length) return a.reduce(function (t, r) { return t + r[1]; }, 0) / a.length;
  const r = rateFor_('USD', month + '-28');
  return r ? r.rate : 0;
}

/* ───────────────────────── 7. 웹앱 ───────────────────────── */

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/**
 * GET 주소 형식
 *   ?api=app&k=VIEW_KEY                          시작 페이지용 앱 이름·아이콘
 *   ?api=rate&cur=USD&date=20261219&k=앱키        날짜 환율 (date 없으면 오늘)
 *   ?api=convert&cur=ARS&amt=15000&date=..&fee=1.5&kind=base|tts|ttb&k=앱키
 *   ?api=latest&k=앱키                            수집 통화 전체 최신값 + 장중 시세
 *   ?api=widget&k=VIEW_KEY                        위 내용 + 최근 30영업일·24시간 추이·목표 환율 (Scriptable 위젯)
 *   ?api=usage&app=거래수첩&month=2026-12&usd=0.84&calls=31&k=앱키   Claude 비용 보고
 *   ?k=VIEW_KEY                                   앱 화면
 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  const s = readSettings_();
  const api = String(p.api || '');
  if (api === 'app') return json_(p.k && p.k === s.viewKey ? { ok: true, app: s.app } : { ok: false, error: '접근 키가 올바르지 않습니다' });
  if (api) {
    const app = appForKey_(p.k);
    if (!app) return json_({ ok: false, error: '앱 키가 올바르지 않습니다 (환율지기 › 연계 탭에서 발급)' });
    try {
      countCall_(app);
      if (api === 'rate') {
        const r = rateFor_(p.cur, p.date);
        return json_(r ? Object.assign({ ok: true }, r) : { ok: false, error: '환율을 찾지 못했습니다: ' + p.cur });
      }
      if (api === 'convert') {
        const r = convert_(p.cur, p.amt, p.date, p.fee, p.kind);
        return json_(r ? Object.assign({ ok: true }, r) : { ok: false, error: '환율을 찾지 못했습니다: ' + p.cur });
      }
      if (api === 'latest') return json_({ ok: true, data: latestSummary_(s) });
      if (api === 'widget') return json_({ ok: true, data: widgetSummary_(s) });
      if (api === 'usage') return json_(Object.assign({ ok: true }, reportUsage_(String(p.app || app).slice(0, 30), String(p.month || ''), p.usd, p.calls)));
      return json_({ ok: false, error: '알 수 없는 api: ' + api });
    } catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); }
  }
  if (!p.k || p.k !== s.viewKey) return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:24px">앱 주소에 접근 키(?k=...)가 필요합니다.</p>');
  const t = HtmlService.createTemplateFromFile('Index');
  t.viewKey = s.viewKey;
  return t.evaluate()
    .setTitle(s.app.title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function latestSummary_(s) {
  const idx = dailyIndex_();
  const today = ymd_(new Date());
  let intra = null;
  try { intra = JSON.parse(CacheService.getScriptCache().get('intra_last') || 'null'); } catch (e) { intra = null; }
  if (!intra) intra = lastIntra_();
  return {
    today: today,
    rates: s.curs.map(function (c) {
      const cur = rateOn_(idx, c, today, false);
      if (!cur) return { cur: c, name: CUR_INFO[c].name, unit: CUR_INFO[c].unit };
      const prev = rateOn_(idx, c, cur[0], true);
      const live = intra && intra.p && intra.p[c] ? intra.p[c] : null;
      const liveBase = rateOn_(idx, c, today, true);
      return { cur: c, name: CUR_INFO[c].name, unit: CUR_INFO[c].unit, rate: cur[1], date: cur[0], src: cur[4], ttb: cur[2] || null, tts: cur[3] || null,
        prev: prev ? prev[1] : null, prevDate: prev ? prev[0] : null, pct: prev ? round_((cur[1] - prev[1]) / prev[1] * 100, 3) : null,
        live: live, liveAt: live ? intra.t : null, livePct: live && liveBase ? round_((live - liveBase[1]) / liveBase[1] * 100, 3) : null };
    }),
  };
}

/**
 * 위젯용 요약: latestSummary_ + 통화별 최근 30영업일 기준율(daily), 달러·엔화 최근 24시간 장중(intra, 최대 48점), 목표 환율
 * 값은 모두 1단위(엔화는 1엔당) — 위젯이 unit을 곱해 표시
 */
function widgetSummary_(s) {
  const out = latestSummary_(s);
  const idx = dailyIndex_();
  out.daily = {};
  s.curs.forEach(function (c) { out.daily[c] = (idx[c] || []).slice(-30).map(function (r) { return r[1]; }); });
  out.intra = {};
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.INTRA);
  const n = sh ? sh.getLastRow() - 1 : 0;
  if (n > 0) {
    const vals = sh.getRange(Math.max(2, n - 300), 1, Math.min(n, 301), 3).getValues();
    const lastT = String(vals[vals.length - 1][0]);
    const cut = Utilities.formatDate(new Date(new Date(lastT.replace(' ', 'T') + ':00+09:00').getTime() - 24 * 3600000), TZ, 'yyyy-MM-dd HH:mm');
    const by = {};
    vals.forEach(function (r) { const t = String(r[0]), c = String(r[1]); if (t > cut && INTRA_CURS.indexOf(c) >= 0 && Number(r[2]) > 0) (by[c] = by[c] || []).push(Number(r[2])); });
    Object.keys(by).forEach(function (c) {
      const a = by[c], step = Math.max(1, Math.ceil(a.length / 48)), o = [];
      for (let i = 0; i < a.length; i += step) o.push(a[i]);
      if (o[o.length - 1] !== a[a.length - 1]) o.push(a[a.length - 1]);
      out.intra[c] = o;
    });
  }
  out.targets = s.targets;
  return out;
}

function lastIntra_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.INTRA);
  const n = sh ? sh.getLastRow() - 1 : 0;
  if (n < 1) return null;
  const vals = sh.getRange(Math.max(2, n - 9), 1, Math.min(n, 10), 3).getValues();
  const out = { t: '', p: {} };
  vals.forEach(function (r) { out.t = String(r[0]); out.p[String(r[1])] = Number(r[2]); });
  return out;
}

/* ── 화면(google.script.run)이 부르는 함수: 첫 인자는 접근 키 ── */

function checkKey_(key) {
  const s = readSettings_();
  if (!key || key !== s.viewKey) throw new Error('접근 키가 올바르지 않습니다');
  return s;
}

/** 홈: 최신 환율, 오늘 장중 추이(달러·엔화), 최근 알림, 상태 */
function getHome(key) {
  const s = checkKey_(key);
  const sum = latestSummary_(s);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const today = ymd_(new Date());
  // 최근 24시간 장중 시세 (주말·새벽에도 선이 보이게)
  const ish = ss.getSheetByName(SHEET.INTRA), n = ish.getLastRow() - 1;
  const intra = { USD: [], JPY: [] };
  if (n > 0) {
    const vals = ish.getRange(Math.max(2, n - 300), 1, Math.min(n, 301), 3).getValues();
    const lastT = String(vals[vals.length - 1][0]);
    const cut = Utilities.formatDate(new Date(new Date(lastT.replace(' ', 'T') + ':00+09:00').getTime() - 24 * 3600000), TZ, 'yyyy-MM-dd HH:mm');
    vals.forEach(function (r) { const t = String(r[0]); if (t > cut && intra[r[1]]) intra[r[1]].push([t.slice(11, 16), Number(r[2])]); });
    intra.day = lastT.slice(0, 10);
  }
  const ash = ss.getSheetByName(SHEET.ALERT), an = ash.getLastRow() - 1;
  const alerts = an > 0 ? ash.getRange(Math.max(2, an - 5), 1, Math.min(an, 6), 7).getValues().reverse()
    .map(function (r) { return { t: r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'MM-dd HH:mm') : String(r[0]).slice(5, 16), kind: String(r[1]), cur: String(r[2]), text: String(r[5]), ok: r[6] === '보냄' }; }) : [];
  return { summary: sum, intra: intra, alerts: alerts, status: statusInfo_(s), settings: alertSettingsOut_(s), today: today, app: s.app };
}

function statusInfo_(s) {
  const p = PropertiesService.getScriptProperties();
  const idx = dailyIndex_();
  const usd = idx.USD || [];
  return {
    keys: { exim: !!p.getProperty('KOREAEXIM_API_KEY'), td: !!p.getProperty('TWELVEDATA_KEY'), ntfy: !!p.getProperty('NTFY_TOPIC') },
    triggers: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }),
    days: usd.length, first: usd.length ? usd[0][0] : '', last: usd.length ? usd[usd.length - 1][0] : '',
    backfill: p.getProperty('backfill_day') ? Number(p.getProperty('backfill_day')) : 0,
  };
}

/** 차트: 통화별 일별 값 (days: 30, 90, 365) + 1년 최고·최저 + 목표선 */
function getChart(key, cur, days) {
  const s = checkKey_(key);
  cur = CUR_INFO[cur] ? cur : 'USD';
  days = [30, 90, 365].indexOf(Number(days)) >= 0 ? Number(days) : 90;
  const from = ymd_(new Date(Date.now() - days * 86400000));
  const yr = ymd_(new Date(Date.now() - 365 * 86400000));
  const a = dailyIndex_()[cur] || [];
  const pts = a.filter(function (r) { return r[0] >= from; }).map(function (r) { return [r[0], r[1]]; });
  const year = a.filter(function (r) { return r[0] >= yr; });
  let hi = null, lo = null;
  year.forEach(function (r) { if (!hi || r[1] > hi[1]) hi = r; if (!lo || r[1] < lo[1]) lo = r; });
  const avg20 = a.slice(-20).reduce(function (t, r) { return t + r[1]; }, 0) / Math.max(1, Math.min(20, a.length));
  return { cur: cur, unit: CUR_INFO[cur].unit, name: CUR_INFO[cur].name, days: days, pts: pts,
    hi: hi ? [hi[0], hi[1]] : null, lo: lo ? [lo[0], lo[1]] : null, avg20: a.length ? avg20 : null, target: s.targets[cur] || null };
}

function alertSettingsOut_(s) {
  return { alertCurs: s.alertCurs, threshold: s.threshold, step: s.step, targets: s.targets, quiet: s.quiet, summary: s.summary, fee: s.fee, curs: s.curs };
}

/** 알림 설정 저장 (급변 기준·통화·목표 환율·조용한 시간·요약) */
function saveAlertSettings(key, o) {
  checkKey_(key);
  o = o || {};
  const th = Number(o.threshold), stp = Number(o.step);
  if (!(th >= 0.1 && th <= 10)) throw new Error('급변 기준은 0.1~10% 사이로 넣어 주세요');
  if (!(stp >= 0.1 && stp <= 10)) throw new Error('추가 알림 간격은 0.1~10%p 사이로 넣어 주세요');
  const curs = (o.alertCurs || []).filter(function (c) { return INTRA_CURS.indexOf(c) >= 0; });
  const t = function (v) { if (v === '' || v === null || v === undefined) return ''; const n = Number(String(v).replace(/,/g, '')); if (!(n > 0)) throw new Error('목표 환율은 숫자로 넣어 주세요'); return n; };
  const tg = o.targets || {};
  const usdL = t(tg.USD && tg.USD.low), usdH = t(tg.USD && tg.USD.high), jpyL = t(tg.JPY && tg.JPY.low), jpyH = t(tg.JPY && tg.JPY.high);
  if (usdL && usdH && usdL >= usdH) throw new Error('달러 하한은 상한보다 작아야 합니다');
  if (jpyL && jpyH && jpyL >= jpyH) throw new Error('엔화 하한은 상한보다 작아야 합니다');
  const q = String(o.quiet || '').trim();
  if (q && !/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(q)) throw new Error('조용한 시간은 23:00-07:00 형식으로 넣어 주세요');
  setSetting_('급변 알림 통화', curs.join(','));
  setSetting_('급변 기준(%)', th);
  setSetting_('추가 알림 간격(%p)', stp);
  setSetting_('목표 USD 하한', usdL); setSetting_('목표 USD 상한', usdH);
  setSetting_('목표 JPY 하한', jpyL); setSetting_('목표 JPY 상한', jpyH);
  setSetting_('조용한 시간', q);
  setSetting_('매일 요약', o.summary ? '켜기' : '끄기');
  if (o.fee !== undefined && o.fee !== '') setSetting_('계산기 수수료(%)', Number(o.fee) || 0);
  const s = readSettings_(true);
  // 목표선을 바꾸면 도달 상태를 다시 계산하도록 초기화
  const st = alertState_(); st.target = {}; saveAlertState_(st);
  return alertSettingsOut_(s);
}

function testAlert(key) {
  const s = checkKey_(key);
  const ok = ntfy_(s, { title: s.app.title + ' 테스트 알림', message: '이 알림이 보이면 연결이 정상입니다.', tags: ['white_check_mark'], priority: 3 });
  logAlert_('테스트', '', '', '', '테스트 알림', ok);
  if (!ok) throw new Error('보내지 못했습니다. 스크립트 속성 NTFY_TOPIC과 오류로그 탭을 확인해 주세요');
  return true;
}

/** 지금 수집: 일별(오늘 고시 없을 때) + 장중 1회 */
function collectNow(key) {
  checkKey_(key);
  dailyCollect();
  intradayTick();
  return getHome(key);
}

/** 계산기 */
function calc(key, o) {
  checkKey_(key);
  o = o || {};
  const amt = Number(String(o.amt || '').replace(/,/g, ''));
  if (!(amt > 0)) throw new Error('금액을 넣어 주세요');
  if (o.dir === 'toFx') {                                       // 원화 → 외화
    const r = rateFor_(o.cur, o.date);
    if (!r) throw new Error('환율을 찾지 못했습니다');
    let rate = r.rate;
    if (o.kind === 'tts' && r.tts) rate = r.tts;
    if (o.kind === 'ttb' && r.ttb) rate = r.ttb;
    const f = Number(o.fee) || 0;
    const fx = amt / (rate * (1 + f / 100));
    return { dir: 'toFx', cur: r.cur, krw: amt, fx: round_(fx, 4), rate: rate, date: r.date, src: r.src, exact: r.exact,
      note: fmtNum_(amt, 0) + '원 ÷ ' + fmtRate_(r.cur, rate) + '원' + (f ? ' (수수료 ' + f + '% 포함)' : '') + ' · ' + r.src + ' ' + r.date.slice(5).replace('-', '/') + ' 기준' };
  }
  const c = convert_(o.cur, amt, o.date, o.fee, o.kind);
  if (!c) throw new Error('환율을 찾지 못했습니다');
  return Object.assign({ dir: 'toKrw' }, c);
}

/** 연계 탭: 앱 키 목록, Claude 비용(월·앱), 크레딧 충전 기록, 웹앱 주소 */
function getLinks(key) {
  const s = checkKey_(key);
  flushCalls_();
  CacheService.getScriptCache().remove('apps');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const csh = ss.getSheetByName(SHEET.COST), cn = csh.getLastRow() - 1;
  const costs = cn > 0 ? csh.getRange(2, 1, cn, 7).getValues().map(function (r) { return { month: normMonth_(r[0]), app: String(r[1]), usd: Number(r[2]) || 0, calls: Number(r[3]) || 0, rate: Number(r[4]) || 0, krw: Number(r[5]) || 0 }; }) : [];
  const gsh = ss.getSheetByName(SHEET.CHARGE), gn = gsh.getLastRow() - 1;
  const charges = gn > 0 ? gsh.getRange(2, 1, gn, 6).getValues().map(function (r) { return { date: normDate_(r[0]), usd: Number(r[1]) || 0, rate: Number(r[2]) || 0, krw: Number(r[3]) || 0, memo: String(r[4] || ''), id: String(r[5] || '') }; }).reverse() : [];
  return { apps: readApps_(), costs: costs, charges: charges, execUrl: ScriptApp.getService().getUrl() || '', app: s.app };
}

function addApp(key, name, memo) {
  checkKey_(key);
  name = String(name || '').trim().slice(0, 30);
  if (!name) throw new Error('앱 이름을 넣어 주세요');
  if (readApps_().some(function (a) { return a.name === name; })) throw new Error('같은 이름의 앱이 있습니다');
  const k = 'fx_' + Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.APPS).appendRow([name, k, String(memo || '').slice(0, 60), '', 0]);
  CacheService.getScriptCache().remove('apps');
  return getLinks(key);
}

function removeApp(key, name) {
  checkKey_(key);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.APPS);
  const n = sh.getLastRow();
  if (n > 1) {
    const names = sh.getRange(2, 1, n - 1, 1).getValues().map(function (r) { return String(r[0]).trim(); });
    const i = names.indexOf(String(name));
    if (i >= 0) sh.deleteRow(i + 2);
  }
  CacheService.getScriptCache().remove('apps');
  return getLinks(key);
}

/** 크레딧 충전 기록: 날짜·USD, 실제 결제 원화(선택) */
function addCharge(key, o) {
  checkKey_(key);
  o = o || {};
  const d = normDate_(o.date);
  const usd = Number(String(o.usd || '').replace(/,/g, ''));
  if (!d) throw new Error('날짜를 넣어 주세요');
  if (!(usd > 0)) throw new Error('충전 금액(USD)을 넣어 주세요');
  const r = rateFor_('USD', d);
  const krw = Number(String(o.krw || '').replace(/,/g, '')) || (r ? Math.round(usd * r.rate) : '');
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.CHARGE)
    .appendRow([d, usd, r ? round_(r.rate, 2) : '', krw, String(o.memo || '').slice(0, 60), Utilities.getUuid().slice(0, 8)]);
  return getLinks(key);
}

function deleteCharge(key, id) {
  checkKey_(key);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.CHARGE);
  const n = sh.getLastRow();
  if (n > 1) {
    const ids = sh.getRange(2, 6, n - 1, 1).getValues().map(function (r) { return String(r[0]); });
    const i = ids.indexOf(String(id));
    if (i >= 0) sh.deleteRow(i + 2);
  }
  return getLinks(key);
}

/** 앱 모양: 이름·아이콘·색·사진 저장 (시작 페이지가 api=app으로 가져감) */
function saveApp(key, a) {
  checkKey_(key);
  a = a || {};
  const title = String(a.title || '').trim().slice(0, 20);
  if (!title) throw new Error('앱 이름을 입력해 주세요');
  if (APP_ICONS.indexOf(a.icon) < 0) throw new Error('아이콘 종류가 올바르지 않습니다');
  if (!/^#[0-9a-fA-F]{6}$/.test(String(a.color))) throw new Error('색 값이 올바르지 않습니다');
  const img = String(a.img || '');
  if (img && (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(img) || img.length > 45000)) throw new Error('사진이 너무 크거나 형식이 맞지 않습니다');
  setSetting_('앱 이름', title);
  setSetting_('앱 아이콘', a.icon);
  setSetting_('앱 색', a.color);
  setSetting_('앱 사진', img);
  return readSettings_(true).app;
}

/* ───────────────────────── 8. 도우미 ───────────────────────── */

function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function isWeekday_(d) { const u = Number(Utilities.formatDate(d, TZ, 'u')); return u >= 1 && u <= 5; }
function lastWeekday_() {
  for (let i = 0; i < 7; i++) { const d = new Date(Date.now() - i * 86400000); if (isWeekday_(d) && (i > 0 || Number(Utilities.formatDate(d, TZ, 'H')) >= 12)) return ymd_(d).replace(/-/g, ''); }
  return ymd_(new Date()).replace(/-/g, '');
}
function normDate_(v) {
  if (v instanceof Date) return ymd_(v);
  const t = String(v || '').trim();
  let m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = t.match(/^(\d{4})[.\/](\d{1,2})[.\/](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  return '';
}
function normMonth_(v) { if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM'); return String(v || '').trim().slice(0, 7); }
function round_(v, n) { const f = Math.pow(10, n); return Math.round(Number(v) * f) / f; }
function fmtNum_(v, dec) {
  const n = Number(v), neg = n < 0, f = Math.pow(10, dec);
  const s = (Math.round(Math.abs(n) * f) / f).toFixed(dec).split('.');
  return (neg ? '-' : '') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (s[1] ? '.' + s[1] : '');
}
/** 표시 단위로 환율 문자열: USD 1,452.30 · JPY(100엔) 935.12 · ARS 1.4123 */
function fmtRate_(cur, rate1) {
  const v = Number(rate1) * (CUR_INFO[cur] ? CUR_INFO[cur].unit : 1);
  return fmtNum_(v, v >= 100 ? 2 : v >= 10 ? 3 : 4);
}
