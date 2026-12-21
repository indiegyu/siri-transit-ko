# siri-transit-ko

아이폰 **시리(단축어)** 가 그대로 읽어주는 한국어 대중교통 길안내를 위한 무료 **Cloudflare Workers** 서버리스 함수입니다.

- 장소 검색: **Kakao Local 키워드 검색 API**
- 경로 탐색: **SK open API TMAP** — 대중교통(`/transit/routes`), 자동차(`/tmap/routes`), 보행자(`/tmap/routes/pedestrian`)
- 대중교통 fallback: TMAP 대중교통 호출이 실패(일 10건 한도 초과 403/429, 장애)하거나 경로가 없으면 **ODsay LAB 대중교통 길찾기**(`searchPubTransPathT`, Basic 일 30건 무료)로 자동으로 다시 조회해 같은 형식의 시리 안내 문장으로 돌려줍니다. (`ODSAY_API_KEY` 시크릿이 있을 때만, TMAP이 성공하면 ODsay는 호출하지 않음)
- `mode` 파라미터로 대중교통 · 택시(자동차) · 도보를 고르거나 비교할 수 있습니다. 기본값 `auto`는 대중교통과 택시를 함께 조회해 비교하고, 목적지에 `도보`·`걸어서`·`택시`·`차로` 같은 키워드가 붙으면 그 수단으로 자동 전환합니다.
- 외부 런타임 의존성 없이 표준 Web Fetch API만 사용합니다. (Node 의존성은 배포용 devDependency `wrangler`뿐)
- 기본 응답은 `text/plain; charset=utf-8` 한국어 문장 한 덩어리라, 단축어의 **"텍스트 말하기"** 액션에 그대로 넣어 시리가 읽게 할 수 있습니다.
- 출발지는 말하지 않으면 **현재 위치**, 장소명을 말하면 **그 장소**를 출발지로 씁니다.

---

## 동작 흐름

1. `dest`(목적지)를 Kakao Local 키워드 검색으로 좌표로 바꿉니다.
   - `dest` 한 줄에 `"해운대역에서 서면역"`처럼 **출발지에서 도착지**가 함께 들어오고 `origin`이 비어 있으면 자동으로 `origin`과 `dest`로 나눕니다. `"부산역에서 광안리까지"`처럼 끝에 붙은 조사(`까지`·`으로`·`로`·`요`)도 정리합니다.
   - `"현재 위치에서 서면역"`, `"내 위치에서 서면역"`, `"여기에서 서면역"`, `"여기서 서면역"`처럼 앞부분이 현재 위치 표현이면 현재 위치 좌표(`lat`/`lng`)를 출발지로 씁니다.
   - `origin` 파라미터가 이미 있으면 `dest`의 `"A에서 B"`는 나누지 않습니다. `"에서"` 뒤에 공백이 없는 경우(`부산역에서서면역`)나 도착지가 없는 경우도 나누지 않습니다.
   - `arriveBy`가 비어 있고 `dest` 앞뒤에 `"오후 3시까지 서면역"` / `"서면역 3시까지"`처럼 명확한 시각 표현(`시`·`:`·`반` 등) + `까지`가 붙어 있으면 `arriveBy`로 분리합니다. `"2호선 서면역"`, `"100번 버스"`처럼 지명에 든 숫자는 시각으로 보지 않습니다.
2. 출발지를 정합니다.
   - `origin`이 비어 있거나 `현재 위치`, `내 위치`, `지금 위치`, `여기` 같은 표현이면 → 요청에 함께 온 현재 위치 좌표(`lat`/`lng` 또는 `startY`/`startX`)를 사용합니다.
   - `origin`에 구체적인 장소명(예: `서면역`, `서울역`)이 들어오면 → Kakao Local 키워드 검색으로 출발지 좌표를 먼저 조회해 `startX`/`startY`로 사용합니다.
3. `mode`(기본 `auto`)에 따라 TMAP 경로를 조회합니다.
   - `auto`: `dest` 끝에 `도보`·`걸어서`·`택시`·`차로` 같은 키워드가 있으면 해당 수단(`walk`/`car`)으로 전환하고 검색어에서 키워드를 뺍니다. 키워드가 없으면 **대중교통 + 택시**를 함께 조회해 `"…까지 대중교통으로 약 36분(택시로는 약 24분) 걸립니다."`처럼 비교해 안내합니다.
   - `walk`: 보행자 API만 호출해 도보 시간·거리를 안내합니다. (대중교통 API 일 한도를 쓰지 않음)
   - `car` / `taxi`: 자동차 API만 호출해 차·택시 시간·거리를 안내합니다.
   - `all`: 대중교통 + 택시 + 도보 3가지를 모두 조회해 비교 요약합니다.
   - `transit`: 대중교통만 조회합니다(비교 문구 없음).
   - **대중교통 fallback**: TMAP 대중교통이 일 10건 한도 초과(403/429 등)·장애로 실패하거나 경로를 주지 않으면, `ODSAY_API_KEY`가 등록된 경우 ODsay LAB `searchPubTransPathT`를 자동 호출해 소요시간·환승·요금·버스/지하철 노선·정류장·`arriveBy`까지 같은 형식으로 안내합니다. (ODsay WEB 키는 등록 도메인을 `Referer`/`Origin` 헤더로 비교하므로 Worker가 그 헤더를 붙여 호출합니다.) `forceOdsay=1`(또는 `true`/`yes`)을 주면 TMAP 대중교통을 건너뛰고 ODsay로만 조회합니다(디버그·검증용).
4. 응답의 첫 번째 경로(총 소요시간, 환승 횟수, 요금, 도보·버스·지하철 구간)를 정리해 시리가 듣기 편한 한국어 문장을 만듭니다.
5. `arriveBy`(도착 희망 시각)가 있으면 **Asia/Seoul(UTC+9)** 기준으로 권장 출발 시각을 계산합니다.
   - 권장 출발 시각 = 목표 도착 시각 − 총 소요시간 − 여유 5분
   - 이미 시간이 빠듯하거나 늦었으면 "지금 바로 출발" 안내를 붙입니다.
6. 장소를 못 찾음, API 키 누락, 경로 없음 같은 오류도 **시리가 읽을 수 있는 짧은 한국어 문장**으로 돌려줍니다.

### 시리 안내 문장 예시

출발지를 말하지 않은 경우(현재 위치 기준, 기본 `auto`):

> 부산역까지 대중교통으로 약 32분(택시로는 약 24분) 걸립니다. 환승은 1회, 요금은 1,550원입니다. 먼저 시민공원 정류장까지 도보로 약 3분 걸립니다. 시민공원 정류장에서 27번 버스를 타고 경성대부경대역에서 내려 지하철 2호선으로 갈아타고 부산역에서 내립니다. 내려서 목적지까지 도보로 약 2분 걸립니다. 63분 뒤인 오후 3시 23분까지 출발하시면 오후 3시 55분쯤 도착합니다.

출발지를 `서면역`으로 지정한 경우:

> 서면역에서 부산역까지 대중교통으로 약 32분(택시로는 약 24분) 걸립니다. …

`mode=walk`(또는 `dest=부산역 도보`):

> 부산역까지 도보로 약 25분(약 1.3km) 걸립니다.

`mode=car` / `mode=taxi`(또는 `dest=부산역 택시`):

> 부산역까지 차나 택시로 약 24분(약 12.3km) 걸립니다.

`mode=all`:

> 부산역까지 대중교통으로 약 32분(택시로는 약 24분, 도보로는 약 25분) 걸립니다. 환승은 1회, 요금은 1,550원입니다. …

---

## API

### 엔드포인트

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/` , `/route` | 쿼리스트링으로 길안내 요청 (기본 응답: `text/plain`) |
| `POST` | `/` , `/route` | JSON 또는 `application/x-www-form-urlencoded` 본문으로 요청 |
| `GET` | `/health` | 헬스체크(200 JSON, API 키 등록 여부만 boolean으로 표시) |

### 파라미터 (쿼리스트링 · JSON 본문 모두 동일)

| 이름 | 별칭 | 필수 | 설명 |
| --- | --- | --- | --- |
| `dest` | `q`, `destination`, `query` | 예 | 목적지 텍스트 (예: `부산역`, `서면 롯데백화점`). `origin`이 비어 있으면 `"해운대역에서 서면역"`·`"오후 3시까지 서면역"`·`"서면역 3시까지"` 같은 한 줄 표현을 자동으로 출발지·도착 희망 시각까지 나눠 해석 |
| `lat` | `startY`, `latitude` | 조건부 | 현재 위치 위도. `origin`이 비어 있거나 "현재 위치" 표현일 때 출발지로 사용 |
| `lng` | `startX`, `longitude` | 조건부 | 현재 위치 경도 |
| `origin` | `from` | 아니오 | 출발지. 비우거나 `현재 위치`, `내 위치`, `지금 위치`, `여기`, `여기서`, `현재 위치에서` 등이면 현재 위치 좌표 사용. 장소명이면 Kakao 검색으로 좌표 조회 |
| `arriveBy` | `arrive_by`, `arrive`, `by` | 아니오 | 도착 희망 시각. `14:30`, `오후 3시`, `3시 반`, `15시 20분`, `저녁 7시 30분`, `세 시 반`, `정오`, `자정` 등. `walk`·`car` 모드에서도 해당 수단의 소요시간으로 권장 출발 시각을 계산 |
| `mode` | `routeMode`, `travelMode` | 아니오 | `auto`(기본) / `transit` / `car`(`taxi`) / `walk` / `all`. 모르는 값은 `auto`로 처리 |
| `forceOdsay` | `force_odsay` | 아니오 | `1`·`true`·`yes`이면 TMAP 대중교통을 건너뛰고 ODsay로만 조회(디버그·검증용, `ODSAY_API_KEY` 필요) |
| `format` | — | 아니오 | `text`(기본) 또는 `json` |

이동 수단 키워드 자동 감지 (`mode`가 비어 있거나 `auto`일 때)

- `dest` 끝(또는 앞)에 `도보`·`도보로`·`걸어서`·`걸어`·`뚜벅` → `walk` 모드, 검색어에서는 키워드 제거 (`"부산역까지 도보"` → `"부산역"` 검색)
- `dest` 끝(또는 앞)에 `택시`·`택시로`·`차로`·`차 타고`·`자동차`·`운전해서` → `car` 모드
- 키워드가 없으면 `auto` → 대중교통 + 택시 비교

시각 표현 참고

- 오전/오후를 말하지 않은 1~11시(`3시`, `3시 반` 등)는 **오늘 안에서 지금 이후 가장 가까운 시각**으로 해석합니다. (예: 14:20에 `3시` → 오늘 15:00)
- 12시 이상(`15시 20분`, `14:30`)은 24시간제 그대로 해석합니다.
- 해석할 수 없는 `arriveBy`는 "도착 희망 시각은 알아듣지 못했습니다"라는 안내를 덧붙이고 나머지 길안내는 정상 제공합니다.

### 응답

#### `format=text`(기본)

`Content-Type: text/plain; charset=utf-8` 로 시리용 한국어 문장 하나를 반환합니다.

```
부산역까지 대중교통으로 약 32분 걸립니다. 환승은 1회, 요금은 1,550원입니다. ...
```

#### `format=json`

```json
{
  "speech": "서면역에서 부산역까지 대중교통으로 약 32분(택시로는 약 24분) 걸립니다. ...",
  "mode": "transit+car",
  "requestedMode": "auto",
  "origin": { "name": "서면역", "lat": 35.1575, "lng": 129.0593, "source": "search", "specified": true },
  "destination": { "name": "부산역", "lat": 35.1151, "lng": 129.0414 },
  "summary": {
    "mode": "transit",
    "totalMinutes": 32,
    "totalSeconds": 1920,
    "transferCount": 1,
    "fare": 1550,
    "pathType": 3,
    "arriveBy": {
      "requested": "16:00",
      "parsed": true,
      "targetTime": "2026-12-22T16:00:00+09:00",
      "recommendedDeparture": "2026-12-22T15:23:00+09:00",
      "expectedArrival": "2026-12-22T15:55:00+09:00",
      "arrivalIfDepartNow": "2026-12-22T14:52:00+09:00",
      "minutesUntilDeparture": 63,
      "isLate": false
    }
  },
  "routes": {
    "transit": { "mode": "transit", "totalMinutes": 32, "totalSeconds": 1920, "transferCount": 1, "fare": 1550, "pathType": 3, "arriveBy": null },
    "car": { "mode": "car", "totalMinutes": 24, "totalSeconds": 1440, "distanceMeters": 12300, "distanceText": "12.3km", "arriveBy": null }
  },
  "itinerary": [
    {
      "mode": "WALK",
      "route": "",
      "label": "도보",
      "start": "출발지",
      "end": "시민공원 정류장",
      "sectionTime": 180,
      "sectionMinutes": 3,
      "distance": 200,
      "stationCount": 0,
      "stations": []
    },
    {
      "mode": "BUS",
      "route": "간선:27",
      "label": "27번 버스",
      "start": "시민공원 정류장",
      "end": "경성대부경대역",
      "sectionTime": 900,
      "sectionMinutes": 15,
      "distance": 5200,
      "stationCount": 9,
      "stations": ["…"]
    }
  ],
  "error": null
}
```

- `mode`는 실제 처리한 수단이다: `transit` / `car` / `walk` / `all` / `transit+car`(auto 비교). `requestedMode`는 요청에서 정규화한 값(`auto` 등).
- `routes`에는 조회한 수단별 요약이 들어간다. `car`·`walk` 요약은 `distanceMeters`·`distanceText`를 가진다.
- `summary`는 대표 수단의 요약이다(대중교통이 있으면 `transit`, 단독 모드면 그 수단).
- `summary.source`는 대중교통 경로를 어디서 받았는지다: TMAP이면 `"tmap"`, TMAP 실패로 ODsay fallback을 쓰면 `"odsay"`.
- `itinerary`는 대중교통 구간 목록이고, `walk`·`car` 단독 응답에서는 `null`이다.
- `origin.name`은 현재 위치 출발일 때 `null`이고 `origin.source`가 `"current"`입니다.
- 오류일 때도 `speech`, `mode`, `requestedMode`, `origin`, `destination`, `summary`, `routes`, `itinerary`, `error` 키가 모두 있고, `error`에 `{ "code", "message" }`가 들어갑니다.
- `arriveBy`를 알아듣지 못하면 `summary.arriveBy`는 `{ "requested": "...", "parsed": false, "reason": "unparsed" }`가 됩니다.

### 상태 코드 · 오류 처리

| 상황 | HTTP | 본문 |
| --- | --- | --- |
| 정상 안내 | 200 | 한국어 안내 문장(또는 JSON) |
| 목적지·출발지 못 찾음, API 키 누락, 위치 좌표 없음, TMAP 경로 없음, 상위 API 오류, 잘못된 요청 본문 | **200** | 시리가 바로 읽는 짧은 한국어 문장(또는 `error` 포함 JSON) |
| 예상하지 못한 내부 오류 | 500 | 짧은 한국어 안내 |
| 모르는 경로 | 404 | `{ "error": "not_found" }` |
| 허용되지 않는 메서드 | 405 | 안내 문장 |

> 단축어의 "URL 가져오기"는 4xx/5xx에서 오류로 처리되므로, 사용자가 알아야 할 오류는 의도적으로 200과 한국어 문장으로 돌려줍니다.

### 요청 예시

```bash
# 현재 위치 기준 (출발지 생략, 대중교통 + 택시 비교)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역'

# 도보만 (대중교통 API 미호출)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역&mode=walk'

# 택시/자동차만 (대중교통 API 미호출)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역&mode=taxi'

# 목적지 키워드로 자동 전환 ("부산역"으로 검색)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역까지%20도보'

# 3가지 수단 비교
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역&mode=all'

# ODsay fallback 경로를 바로 확인 (TMAP 대중교통 미호출)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=부산역&mode=transit&forceOdsay=1'

# 출발지 지정 + 도착 희망 시각 + JSON
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&origin=서면역&dest=부산역&arriveBy=오후%203시%20반&format=json'

# 한 줄 자연어: 출발지·도착지 분리 (origin 비움)
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=해운대역에서%20서면역'

# 한 줄 자연어: 도착 희망 시각까지 한 번에
curl 'https://siri-transit-ko.<서브도메인>.workers.dev/?lat=35.1374&lng=129.0632&dest=해운대역에서%20서면역%203시까지'

# POST JSON
curl -X POST 'https://siri-transit-ko.<서브도메인>.workers.dev/' \
  -H 'Content-Type: application/json' \
  -d '{"lat":35.1374,"lng":129.0632,"origin":"서면역","dest":"부산역","arriveBy":"15시 20분"}'
```

---

## 배포 (Cloudflare Workers)

### 1) API 키 준비

1. **Kakao REST API 키**
   - [Kakao Developers](https://developers.kakao.com) → 내 애플리케이션 → 앱 생성
   - 앱 키 → **REST API 키** 복사
   - 내 애플리케이션 → 제품 설정 → **카카오맵** 사용 설정 ON
2. **TMAP appKey**
   - [SK open API](https://openapi.sk.com) 가입 → **TMAP** 상품 신청 (대중교통 경로안내 · 자동차 경로안내 · 보행자 경로안내)
   - 발급된 **appKey** 복사
3. **ODsay LAB API 키** (대중교통 fallback용, 선택이지만 등록 권장)
   - [ODsay LAB](https://lab.odsay.com) 회원가입 → Application → 애플리케이션 등록 → 서비스 유형 **Basic**(무료, 일 30건)
   - 서비스 플랫폼 환경은 **URI (Service URI)** 를 체크하고, `src/index.js`의 `ODSAY_REFERER`에 해당하는 도메인을 **프로토콜 없이** 입력 (예: `siri-transit-ko.smpckitchen-worker.workers.dev`)
   - 개요 화면의 API Key를 복사 — ODsay WEB 키는 요청의 `Referer`/`Origin`이 등록 도메인인지로 인증하므로, Worker는 `ODSAY_REFERER`를 Referer/Origin 헤더에 넣어 호출합니다. (등록 도메인을 바꾸면 `ODSAY_REFERER`도 함께 고칩니다)

> 대중교통 경로안내는 무료 한도가 하루 10건 정도로 작습니다. `walk`·`car`(taxi) 모드는 같은 appKey로 자동차·보행자 API(일 1,000건 무료)만 호출해 대중교통 한도를 추가로 쓰지 않습니다. `auto`(키워드 없음)와 `all`은 대중교통을 함께 조회합니다. TMAP 대중교통 한도를 다 쓰면(403/429 등) `ODSAY_API_KEY`가 등록된 경우 ODsay(일 30건)로 자동 fallback합니다.

> 세 키 모두 Cloudflare에 시크릿으로만 저장합니다. 저장소·URL·단축어에 적지 마세요.

### 2) Cloudflare 로그인 · 시크릿 등록 · 배포

```bash
npm install
npx wrangler login
npx wrangler secret put KAKAO_REST_API_KEY   # 실행 후 프롬프트에 REST API 키 붙여넣기
npx wrangler secret put TMAP_APP_KEY         # 실행 후 프롬프트에 appKey 붙여넣기
npx wrangler secret put ODSAY_API_KEY        # 실행 후 프롬프트에 ODsay LAB API 키 붙여넣기 (fallback)
npm run deploy                               # = npx wrangler deploy
```

배포가 끝나면 출력되는 주소(`https://siri-transit-ko.<서브도메인>.workers.dev`)를 사용합니다.

```bash
curl https://siri-transit-ko.<서브도메인>.workers.dev/health
# {"ok":true,"service":"siri-transit-ko","time":"...","keys":{"kakao":true,"tmap":true,"odsay":true}}
```

`keys`가 `false`면 해당 시크릿이 등록되지 않은 것입니다.
Cloudflare 대시보드 → Workers & Pages → `siri-transit-ko` → Settings → Variables and Secrets 에서도 확인·수정할 수 있습니다.

> 무료 Workers 플랜으로 동작합니다(무료 한도는 Cloudflare 최신 안내 확인). Kakao Local·TMAP API 각각의 무료 한도는 해당 콘솔에서 확인하세요.

### 3) 로컬 실행 · 테스트

```bash
npm test          # Node.js 22.19+ 내장 테스트 러너로 단위/모킹 통합 테스트 실행 (외부 호출 없음)
npm run dev       # wrangler dev — 로컬 Worker 실행
```

로컬에서 실제 API를 호출하려면 저장소에 커밋되지 않는 `.dev.vars` 파일을 만듭니다.

```ini
KAKAO_REST_API_KEY=...
TMAP_APP_KEY=...
ODSAY_API_KEY=...
```

---

## 아이폰 단축어 예시 (5단계)

준비

- 단축어 앱에서 위치 접근을 허용하고, 잠금 화면에서 쓰려면 단축어 상세(ⓘ) → **잠금 화면에서 실행 허용**을 켭니다.
- 아래 `https://siri-transit-ko.<서브도메인>.workers.dev` 부분은 실제 배포 주소로 바꿉니다.

단축어를 새로 만들고 아래 순서로 액션을 추가합니다.

1. **입력 요청**(Ask for Input) — 질문: `어디로 갈까요? (예: 부산역)`, 입력 유형: 텍스트 → 결과는 `목적지`로 사용
2. **입력 요청**(Ask for Input) — 질문: `출발지는 어디예요? 비워 두면 현재 위치 기준으로 안내해요.`, 입력 유형: 텍스트 → 결과는 `출발지`로 사용
   - 출발지를 말하지 않으려면 그냥 비워 두고 완료를 누르거나 `현재 위치`·`여기`라고 답하면 됩니다.
3. **현재 위치 가져오기** → 결과 `위치`, 이어서 **위치 세부사항 가져오기** 두 번(`위치`의 `위도` → `위도`, `위치`의 `경도` → `경도`)
4. **텍스트** 액션에 아래 URL을 쓰고, 변수 자리에 앞 단계 결과를 변수로 끼워 넣은 뒤 **URL 가져오기**의 URL로 지정(메서드 `GET`, 결과: 텍스트)
   ```
   https://siri-transit-ko.<서브도메인>.workers.dev/?lat=[위도]&lng=[경도]&dest=[목적지]&origin=[출발지]
   ```
   - 변수는 키보드 위의 변수 버튼을 눌러 앞 단계 결과를 골라 넣습니다.
   - `arriveBy`(예: `오후 3시`)를 쓰고 싶으면 URL 끝에 `&arriveBy=[도착 시각]`을 덧붙입니다.
5. **텍스트 말하기**(Speak Text) — 입력: `URL 가져오기`의 결과

시리에서 쓰기: 단축어 상세(ⓘ) → **시리에서 사용**에서 호출 구문(예: `대중교통`)을 지정하고, "시리야, 대중교통"이라고 하면 목적지·출발지를 물은 뒤 시리가 안내 문장을 읽어줍니다.

> 팁: 디버깅할 때는 URL에 `&format=json`을 붙여 Safari나 브라우저에서 열어 `speech`, `summary`, `itinerary`를 확인하세요.

---

## 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| `키가 설정되지 않았습니다` | `npx wrangler secret put KAKAO_REST_API_KEY`, `npx wrangler secret put TMAP_APP_KEY` 후 재배포. `/health`의 `keys` 확인 |
| `목적지/출발지를 찾지 못했습니다` | 장소 이름을 정확히 말했는지(예: `서면역`, `부산역`). 목적지 뒤에 `까지`가 붙어도 자동으로 한 번 더 검색합니다 |
| `현재 위치를 알 수 없습니다` | 단축어에서 `위치 세부사항 가져오기`의 `위도`·`경도`가 URL의 `lat`·`lng`에 들어갔는지, 위치 권한이 허용인지 확인 |
| `대중교통 경로를 찾지 못했습니다` | 출발지·목적지가 너무 가깝거나 도서·산간인지 확인. 가까운 역·정류장 이름으로 시도 |
| `도보/차량 경로를 찾지 못했습니다` | 목적지가 너무 가깝거나 차량 진입이 안 되는 곳인지 확인. `mode=transit`으로 대중교통 안내 시도 |
| `대중교통 경로를 불러오지 못했습니다` / `경로를 찾지 못했습니다` | TMAP·Kakao 키 오류(401 등) 또는 대중교통 무료 한도 초과. `ODSAY_API_KEY`가 등록돼 있으면 한도 초과·장애 시 ODsay로 자동 fallback합니다. `/health`의 `keys`와 콘솔 사용량 확인 |

---

## 파일 구성

```
src/index.js          Cloudflare Worker 본체 (파싱·문장 생성·HTTP 처리)
test/worker.test.js   Node 내장 테스트 러너 단위/통합 테스트 (fetch 모킹)
wrangler.toml         Worker 설정 (시크릿 이름 안내 주석)
package.json          실행·배포 스크립트 (devDependency: wrangler)
```
