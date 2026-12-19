# 환율지기 v1 (2026-12-19)

환율 수집 + 달러·엔화 급변 알림 + 다른 앱용 원화 환산 API. 구글 시트 + Apps Script 웹앱 + ntfy (기존 앱과 같은 구성).
기획서: https://claude.ai/artifact/9Lx79Eh1twmyrJFbLSTr2z

## 1. 주요 기능
- 수집: USD·JPY·CNY·EUR·ARS
  - 고시 환율: 한국수출입은행 매매기준율·송금 받을 때(TTB)·보낼 때(TTS), 매일 11:30 (미발표 시 13:00·15:00 재시도)
  - ARS: open.er-api.com 시장 환율 (구글 결제용, 근사치)
  - 실시간: Twelve Data 달러·엔화 10분 간격 (주말 토 07시~월 07시 제외, 하루 약 288회 / 무료 800회)
- 급변 알림(달러·엔화): 전 영업일 고시 대비 ±1.0% 이상 → ntfy. 같은 날 더 움직이면 0.5%p마다 다시(1.0 → 1.5 → 2.0%). 다음 날 초기화
  - 실시간 시세가 없을 때도 고시 환율이 들어오는 11:30에 한 번 더 확인
- 목표 환율: 앱 › 알림 탭에서 달러·엔화 하한·상한 입력 (빈칸이면 꺼짐). 도달 시 1번, 0.2% 되돌아가면 다시 켜짐
- 조용한 시간(기본 23:00-07:00): 알림 우선순위 낮춤 / 매일 요약(켜기·끄기)
- 환산 API: 다른 앱이 앱 키로 날짜별 환율·원화 환산 조회
- Claude API 비용: 각 앱이 월별 USD 사용액 보고 → 그 달 평균 매매기준율로 원화 환산, 앱별 표
- 크레딧 충전 기록: 충전일 환율로 원화 계산(실제 결제액 입력 가능), 평균 단가
- 앱 모양: 이름·아이콘(6종)·색·내 사진 → GitHub 시작 페이지가 홈 화면 아이콘으로 사용

## 2. 설치
1. 새 구글 시트 › 확장 프로그램 › Apps Script
2. 파일 추가: `Code.gs`, `Index.html`(HTML 파일 이름 Index), `appsscript.json`(프로젝트 설정 › 매니페스트 표시)
3. 프로젝트 설정 › 스크립트 속성
   - `KOREAEXIM_API_KEY` 수출입은행 인증키 (가계부와 같은 키 가능)
   - `TWELVEDATA_KEY` Twelve Data API 키
   - `NTFY_TOPIC` ntfy 주제 (길고 무작위로, 기존 앱과 다른 이름 권장)
   - (선택) `NTFY_TOKEN`
4. 편집기에서 차례로 실행
   - `setup` → 탭 8개 생성, 실행 로그에 VIEW_KEY 표시
   - `checkKeys` → 키 3개 실제 호출 확인 (로그에 '정상' 3줄)
   - `backfillHistory` → 최근 1년 고시 환율 채우기 (로그에 '이어서 채워 주세요'가 나오면 한 번 더 실행)
   - `installTriggers` → 트리거 5개
5. 배포 › 새 배포 › 웹앱: 실행 사용자 = 나, 액세스 = 모든 사용자 → `/exec` 주소 복사
6. 휴대폰 ntfy 앱에서 주제 구독 → 앱 › 알림 탭 › 테스트 알림 보내기

## 2-1. GitHub 시작 페이지 (앱 아이콘 변경용)
1. `web/index.html` 위쪽 `CONFIG.EXEC_URL`에 5번의 `/exec` 주소 입력
2. GitHub 저장소(기존 시작 페이지 저장소의 새 폴더도 가능)에 올리고 Pages 켜기
3. iPhone Safari에서 `https://<아이디>.github.io/<경로>/#k=<VIEW_KEY>` 열기
4. 공유 › 홈 화면에 추가 → 아이콘·이름은 시트에 저장된 '앱 모양' 값
- 아이콘·이름 바꾸기: 앱 › 연계 탭 › 앱 모양 › 저장
- iPhone은 이미 추가된 아이콘을 바꾸지 않음 → 홈 화면 아이콘 삭제 › 시작 페이지 Safari로 다시 열기 › 다시 추가
- 키를 한 번 넣으면 기기에 기억 (홈 화면 아이콘이 #k= 부분을 잃어도 동작)

## 3. 다른 앱 연계 (FxHub.gs)
1. 환율지기 › 연계 탭 › 앱 이름 입력 › 키 발급
2. 그 앱의 Apps Script에 `FxHub.gs` 파일 추가
3. 그 앱 스크립트 속성: `FX_HUB_URL`(연계 탭의 웹앱 주소), `FX_HUB_KEY`(발급 키)
4. 코드에서 사용 (속성이 없거나 환율지기가 응답하지 않으면 null → 기존 방식 그대로)

```js
// 가계부 fxRate_(cur, date) 맨 앞에
const hub = fxHubRate_(cur, date);
if (hub) return { rate: hub.rate, src: hub.src, date: hub.date.replace(/-/g, '') };

// AI 비용 원화 표시 (설정 '환율(원/달러)' 1330 대신)
const fx = fxHubUsd_() || s.fx;

// Claude 호출 사용량 기록한 뒤 (그 달 누적 USD)
fxHubReportUsage_('우리집 가계부', ym, u.usd, u.calls);
```

## 4. 환산 API (직접 호출할 때)
| 요청 | 결과 |
|---|---|
| `?api=rate&cur=USD&date=20261219&k=앱키` | `{ok, cur, rate(1단위), unit, date, src, ttb, tts, exact}` — 휴일이면 직전 영업일, exact=false |
| `?api=convert&cur=ARS&amt=15000&date=..&fee=1.5&kind=base\|tts\|ttb&k=앱키` | `{ok, krw, rate, note}` |
| `?api=latest&k=앱키` | 수집 통화 최신값 + 실시간 시세 |
| `?api=usage&app=거래수첩&month=2026-12&usd=0.84&calls=31&k=앱키` | Claude 비용 보고 (같은 달·앱은 덮어씀) |
- 엔화는 1엔당 값(rate)과 unit=100을 함께 줌 → 화면에는 ×100
- CNY 요청은 수출입은행 CNH(역외 위안) 값

## 5. 시트 탭
| 탭 | 내용 |
|---|---|
| 설정 | 수집 통화, 급변 기준, 목표 환율, 조용한 시간, 앱 모양, VIEW_KEY |
| 일별환율 | 날짜·통화·기준율(1단위)·TTB·TTS·출처 |
| 장중시세 | 10분 시세 (90일 보관, 07:00 정리) |
| 알림로그 | 급변·목표·요약·테스트 알림 기록 (1,000줄) |
| 연계 | 앱 이름·키·마지막 호출·호출 수 |
| Claude비용 | 월·앱·USD·적용 환율·원화 |
| 크레딧충전 | 충전일·USD·환율·원화 |
| 오류로그 | API 오류 (같은 오류 1시간 1번, 500줄) |

## 6. 주의
- Twelve Data 무료 요금제는 개인·내부 용도만 허용 → 공개 페이지에 시세 노출 금지
- 수출입은행 API는 하루 1,000회 제한 → `backfillHistory`는 하루 한 번 정도만
- 외부 API는 모의 응답으로 시험함(test/ 76개 통과) → 실제 키로 `checkKeys` 먼저 확인
- ntfy 공개 서버는 주제 이름만 알면 구독 가능 → 길고 무작위로

## 7. 파일
| 파일 | 내용 |
|---|---|
| `app/Code.gs` | 수집·알림·API·화면 서버 함수 |
| `app/Index.html` | 모바일 화면 (홈·차트·알림·계산·연계) |
| `app/FxHub.gs` | 다른 앱에 넣는 연계 코드 |
| `web/index.html` | GitHub 시작 페이지 (홈 화면 아이콘) |
| `icon/` | 기본 아이콘 PNG |
| `preview/` | 화면 미리보기 |
| `test/` | `node test/flow_test.js`, `node test/fxhub_test.js` |

## iPhone 위젯 (Scriptable, v1.1 추가)
- 파일: `widget/fxhub-widget.js` (미리보기 `widget/widget-preview.png`)
- Code.gs를 v1.1로 바꾸고 **배포 › 배포 관리 › 새 버전**으로 다시 배포 (`?api=widget`에 30영업일·24시간 추이와 목표 환율이 추가됨)
- Scriptable 앱 › + › 이 파일 내용 붙여넣기 › 실행 → 웹 앱 주소(…/exec)와 VIEW_KEY 입력 (앱 주소 `…/exec?k=키`를 복사해 두면 자동 채움)
- 홈 화면 › 위젯 추가 › Scriptable(작게·중간·크게) › 위젯 편집 › Script 선택. Parameter에 `JPY`를 쓰면 엔화가 주인공 (EUR·CNY·ARS도 가능)
- 잠금 화면(사각·원형·한 줄)도 지원. 위젯을 누르면 GitHub 시작 페이지(`START_PAGE`, 기본 `https://bkhak.github.io/fxhub/`)가 열림 — 주소가 다르면 파일 위쪽 상수만 고치기
- 시험: `node test/widget_test.js` (가짜 Scriptable, 16개)
