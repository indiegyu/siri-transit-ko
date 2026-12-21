/**
 * siri-transit-ko — iOS 시리(단축어)용 한국어 대중교통 길안내 Cloudflare Worker
 *
 * - 장소 검색: Kakao Local 키워드 검색 API
 * - 경로 탐색: TMAP 대중교통·자동차·보행자 경로탐색 API (SK open API)
 * - 대중교통 fallback: TMAP 대중교통 호출이 실패(일 10건 한도 초과 403/429, 장애)하거나
 *   경로가 없으면 ODsay LAB 대중교통 길찾기(searchPubTransPathT)로 자동 재시도
 *   (ODSAY_API_KEY가 있을 때). forceOdsay=1이면 TMAP 대중교통을 건너뛰고 ODsay만 조회.
 * - mode: auto(기본, 대중교통+택시 비교) / transit / car|taxi / walk / all
 * - 외부 런타임 의존성 없이 표준 Web Fetch API만 사용합니다.
 *
 * 엔드포인트
 *   GET  /                     쿼리스트링으로 요청
 *   POST / (또는 /route)       JSON 또는 application/x-www-form-urlencoded 본문으로 요청
 *   GET  /health               헬스체크
 *
 * 환경 변수(시크릿)
 *   KAKAO_REST_API_KEY         Kakao REST API 키
 *   TMAP_APP_KEY               TMAP(openapi.sk.com) appKey
 *   ODSAY_API_KEY              ODsay LAB API 키 (URI(Web) 플랫폼 — 등록 도메인 Referer 인증)
 */

export const KAKAO_KEYWORD_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json';
export const TMAP_TRANSIT_URL = 'https://apis.openapi.sk.com/transit/routes';
export const TMAP_CAR_URL = 'https://apis.openapi.sk.com/tmap/routes?version=1';
export const TMAP_WALK_URL = 'https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1';
export const ODSAY_SEARCH_URL = 'https://api.odsay.com/v1/api/searchPubTransPathT';
// ODsay LAB 애플리케이션(siritransitko)에 URI(Web) 플랫폼으로 등록한 도메인.
// ODsay WEB 키는 요청의 Referer/Origin 이 이 도메인인지 비교해 인증하므로 서버(Worker)에서
// 호출할 때도 이 헤더를 붙여야 한다.
export const ODSAY_REFERER = 'https://siri-transit-ko.smpckitchen-worker.workers.dev/';
export const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000; // Asia/Seoul (UTC+9)
export const ARRIVAL_BUFFER_SEC = 300; // 도착 전 여유 5분
const UPSTREAM_TIMEOUT_MS = 10000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// ---------------------------------------------------------------------------
// 한국어 조사 / 숫자 유틸
// ---------------------------------------------------------------------------

const DIGIT_BATCHIM = new Set(['0', '1', '3', '6', '7', '8']); // 영,일,삼,육,칠,팔

/** 마지막 글자에 받침이 있는지 (조사 선택용) */
export function hasBatchim(word) {
  const cleaned = String(word ?? '')
    .trim()
    .replace(/[\s)\]}>"'’”.,!?…~]+$/u, '');
  const chars = Array.from(cleaned);
  const last = chars[chars.length - 1];
  if (!last) return false;
  const code = last.codePointAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (/[0-9]/.test(last)) return DIGIT_BATCHIM.has(last);
  return false;
}

/** 받침 유무에 맞춰 조사를 붙입니다. attachJosa('27번 버스', '을', '를') -> '27번 버스를' */
export function attachJosa(word, afterConsonant, afterVowel) {
  return `${word}${hasBatchim(word) ? afterConsonant : afterVowel}`;
}

function formatWon(amount) {
  return String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// ---------------------------------------------------------------------------
// 한국어 시각 표현 파싱
// ---------------------------------------------------------------------------

const PERIOD_AM = /(오전|아침|새벽)/;
const PERIOD_PM = /(오후|점심|낮|저녁|밤)/;

const NATIVE_HOURS = {
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
  열한: 11,
  열두: 12,
};

function isValidClock(hours, minutes) {
  return (
    Number.isInteger(hours) &&
    Number.isInteger(minutes) &&
    hours >= 0 &&
    hours <= 24 &&
    minutes >= 0 &&
    minutes <= 59
  );
}

function applyPeriod(hours, minutes, period) {
  if (!isValidClock(hours, minutes)) return null;
  let h = hours === 24 ? 0 : hours;
  if (period === 'am') {
    if (h === 12) h = 0;
    else if (h > 12) return null;
  } else if (period === 'pm') {
    if (h < 12) h += 12;
  }
  return { hours: h, minutes, explicitPeriod: period !== null };
}

/**
 * "14:30", "오후 3시", "3시 반", "15시 20분", "저녁 7시 30분", "세 시 반" 같은 표현을
 * { hours(0~23), minutes, explicitPeriod } 로 변환합니다. 알아듣지 못하면 null.
 */
export function parseTimeExpression(input) {
  if (input === null || input === undefined) return null;
  const original = String(input).trim();
  if (!original) return null;
  const text = original.replace(/\s+/g, ' ');

  if (/정오/.test(text)) return { hours: 12, minutes: 0, explicitPeriod: true };
  if (/자정/.test(text)) return { hours: 0, minutes: 0, explicitPeriod: true };

  let period = null;
  if (PERIOD_AM.test(text)) period = 'am';
  else if (PERIOD_PM.test(text)) period = 'pm';

  // 1) 14:30 / 14：30 / 9:05
  let match = text.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
  if (match) {
    return applyPeriod(Number(match[1]), Number(match[2]), period);
  }

  // 2) 15시 20분 / 3시 반 / 오후 3시 / 15시
  match = text.match(/(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?/);
  if (match) {
    const hours = Number(match[1]);
    let minutes = 0;
    if (match[2] !== undefined) minutes = Number(match[2]);
    else if (match[3] === '반') minutes = 30;
    return applyPeriod(hours, minutes, period);
  }

  // 3) 세 시 반 / 열한 시 / 오전 아홉 시 (고유어 시간)
  match = text.match(/(열한|열두|열|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*시\s*(?:(\d{1,2})\s*분|(반))?/);
  if (match) {
    const hours = NATIVE_HOURS[match[1]];
    let minutes = 0;
    if (match[2] !== undefined) minutes = Number(match[2]);
    else if (match[3] === '반') minutes = 30;
    return applyPeriod(hours, minutes, period);
  }

  return null;
}

function kstParts(ms) {
  const d = new Date(ms + SEOUL_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    date: d.getUTCDate(),
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
  };
}

function kstEpochMs(year, month, date, hours, minutes) {
  return Date.UTC(year, month, date, hours, minutes, 0, 0) - SEOUL_OFFSET_MS;
}

/** epoch(ms) -> "YYYY-MM-DDTHH:MM:SS+09:00" */
export function toSeoulIso(ms) {
  const d = new Date(ms + SEOUL_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+09:00`
  );
}

/** epoch(ms) -> 시리가 읽기 좋은 "오후 3시 40분" 형태 (Asia/Seoul) */
export function formatKoreanTime(ms) {
  const d = new Date(ms + SEOUL_OFFSET_MS);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const period = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${period} ${h12}시` : `${period} ${h12}시 ${m}분`;
}

/**
 * arriveBy(도착 희망 시각)와 총 소요시간으로 권장 출발 시각을 계산합니다.
 * - 기준 시간대: Asia/Seoul (UTC+9)
 * - 권장 출발 시각 = 목표 도착 시각 - 총 소요시간 - 여유 5분
 * - 오전/오후를 말하지 않은 1~11시는 오늘 안에서 지금 이후 가장 가까운 시각으로 해석
 */
export function computeArriveBy(arriveBy, totalTimeSec, nowMs = Date.now()) {
  const requested = String(arriveBy ?? '').trim();
  const parsed = parseTimeExpression(requested);
  if (!parsed) return { ok: false, requested, reason: 'unparsed' };

  const now = kstParts(nowMs);
  let targetMs;
  if (parsed.explicitPeriod || parsed.hours >= 12) {
    targetMs = kstEpochMs(now.year, now.month, now.date, parsed.hours, parsed.minutes);
  } else {
    const candidates = [parsed.hours, parsed.hours + 12].map((h) =>
      kstEpochMs(now.year, now.month, now.date, h, parsed.minutes),
    );
    targetMs = candidates.find((t) => t > nowMs) ?? candidates[candidates.length - 1];
  }

  const totalMs = Math.max(0, Number(totalTimeSec) || 0) * 1000;
  const bufferMs = ARRIVAL_BUFFER_SEC * 1000;
  const recommendedDepartureMs = targetMs - totalMs - bufferMs;
  const expectedArrivalMs = recommendedDepartureMs + totalMs;
  const arrivalIfNowMs = nowMs + totalMs;
  const minutesUntilDeparture = Math.round((recommendedDepartureMs - nowMs) / 60000);
  const isLate = recommendedDepartureMs <= nowMs;

  return {
    ok: true,
    requested,
    parsed,
    targetMs,
    recommendedDepartureMs,
    expectedArrivalMs,
    arrivalIfNowMs,
    minutesUntilDeparture,
    isLate,
  };
}

/** arriveBy 계산 결과를 시리 문장으로 */
export function buildArriveBySentence(arriveBy) {
  if (!arriveBy) return '';
  if (!arriveBy.ok) {
    return '도착 희망 시각은 알아듣지 못했습니다. "오후 3시"나 "15시 20분"처럼 말해보세요.';
  }
  if (arriveBy.isLate) {
    const lateByMs = arriveBy.arrivalIfNowMs - arriveBy.targetMs;
    if (lateByMs > 30000) {
      const lateMinutes = Math.ceil(lateByMs / 60000);
      return (
        `지금 바로 출발하셔야 합니다. 지금 출발하면 ${formatKoreanTime(arriveBy.arrivalIfNowMs)}쯤 도착해서 ` +
        `${formatKoreanTime(arriveBy.targetMs)}보다 약 ${lateMinutes}분 늦습니다.`
      );
    }
    return `지금 바로 출발하세요. 지금 출발하면 ${formatKoreanTime(arriveBy.arrivalIfNowMs)}쯤 도착합니다.`;
  }
  const waitMinutes = Math.max(1, Math.round(arriveBy.minutesUntilDeparture));
  return (
    `${waitMinutes}분 뒤인 ${formatKoreanTime(arriveBy.recommendedDepartureMs)}까지 출발하시면 ` +
    `${formatKoreanTime(arriveBy.expectedArrivalMs)}쯤 도착합니다.`
  );
}

// ---------------------------------------------------------------------------
// 출발지 표현 (현재 위치 vs 특정 장소)
// ---------------------------------------------------------------------------

const CURRENT_LOCATION_PHRASES = new Set([
  '',
  '현재위치',
  '현위치',
  '내위치',
  '지금위치',
  '현재',
  '지금',
  '여기',
  '여기서',
  '이곳',
  '이곳에서',
  '현재장소',
  '내가있는곳',
  '내가있는위치',
  '지금있는곳',
  '지금있는위치',
  '현재있는곳',
  '현재있는위치',
  '출발',
  '출발지',
  'here',
  'currentlocation',
  'mylocation',
  'now',
]);

/** origin 값이 비어 있거나 "현재 위치", "내 위치", "지금 위치", "여기" 같은 표현인지 */
export function isCurrentLocationPhrase(value) {
  if (value === null || value === undefined) return true;
  const normalized = String(value)
    .toLowerCase()
    .replace(/[\s,.!?~'"`()[\]{}:;\-]/g, '')
    .replace(/(에서|부터|출발)$/u, '');
  return CURRENT_LOCATION_PHRASES.has(normalized);
}

// ---------------------------------------------------------------------------
// 한 줄 자연어 목적지 분리 ("출발지에서 도착지", "도착지 3시까지")
// ---------------------------------------------------------------------------

// 명확한 시각 표기만 인정한다: ":"(콜론)이 있거나 "시"(+ "분"/"반")가 있는 표현.
// "2호선 서면역", "100번 버스"처럼 지명에 들어간 숫자를 시각으로 오인하지 않기 위함.
const CLOCK_EXPR =
  '(?:(?:오전|오후|아침|새벽|점심|낮|저녁|밤)?\\s*' +
  '(?:\\d{1,2}\\s*[:：]\\s*\\d{1,2}' +
  '|\\d{1,2}\\s*시(?:\\s*(?:\\d{1,2}\\s*분|반))?' +
  '|(?:열한|열두|열|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\\s*시(?:\\s*(?:\\d{1,2}\\s*분|반))?)' +
  '|정오|자정)';
const CLOCK_UNTIL_EXPR = `(?:${CLOCK_EXPR}\\s*까지)`;
// "오후 3시까지"에서 "3시까지"만 떼어내면 목적지에 "오후"가 남는다. 그런 꼬리를 막는다.
const PERIOD_TAIL_RE = /(?:오전|오후|아침|새벽|점심|낮|저녁|밤)\s*$/u;

/**
 * dest 한 줄에 "오후 3시까지 서면역" / "서면역 3시까지"처럼 도착 희망 시각이
 * 붙어 있으면 arriveBy와 목적지로 분리합니다. 명확한 시각 표기 + "까지"만 인식합니다.
 * 예: "오후 3시까지 서면역" -> { arriveBy: '오후 3시', dest: '서면역' }
 *     "서면역 3시까지"     -> { arriveBy: '3시', dest: '서면역' }
 *     "2호선 서면역까지"   -> { arriveBy: '', dest: '2호선 서면역까지' } (분리 안 함)
 */
export function extractArriveByFromDest(dest) {
  const text = cleanName(dest);
  if (!text) return { arriveBy: '', dest: text };

  const prefix = text.match(new RegExp(`^(${CLOCK_UNTIL_EXPR})\\s+(.+)$`, 'u'));
  if (prefix) {
    const arriveBy = cleanName(prefix[1].replace(/\s*까지$/u, ''));
    const rest = cleanName(prefix[2]);
    if (rest && parseTimeExpression(arriveBy)) return { arriveBy, dest: rest };
  }

  const suffix = text.match(new RegExp(`^(.+?)\\s*(${CLOCK_UNTIL_EXPR})$`, 'u'));
  if (suffix) {
    const arriveBy = cleanName(suffix[2].replace(/\s*까지$/u, ''));
    const rest = cleanName(suffix[1]);
    if (rest && !PERIOD_TAIL_RE.test(rest) && parseTimeExpression(arriveBy)) {
      return { arriveBy, dest: rest };
    }
  }

  return { arriveBy: '', dest: text };
}

/**
 * dest 한 줄에 "출발지에서 도착지"가 함께 들어온 경우 출발지와 목적지로 분리합니다.
 * "에서"가 장소 이름 안에 들어가는 경우를 깨지 않도록 "에서" 뒤에 공백이 있는
 * 경우만 경계로 봅니다. "여기서 서면역"은 별도 패턴으로 처리합니다.
 * 예: "해운대역에서 서면역" -> { origin: '해운대역', dest: '서면역' }
 *     "여기서 서면역"     -> { origin: '여기서', dest: '서면역' }
 *     "부산역에서"        -> { origin: '', dest: '부산역에서' } (분리 안 함)
 */
export function splitOriginFromDest(dest) {
  const text = cleanName(dest);
  if (!text) return { origin: '', dest: text };

  const fromHere = text.match(/^(여기서부터|여기서)\s+(.+)$/u);
  if (fromHere) {
    const rest = cleanName(fromHere[2]);
    if (rest) return { origin: fromHere[1], dest: rest };
  }

  const split = text.match(/^(.+?)\s*에서\s+(.+)$/u);
  if (split) {
    const origin = cleanName(split[1]);
    const rest = cleanName(split[2]);
    if (origin && rest) return { origin, dest: rest };
  }

  return { origin: '', dest: text };
}

/**
 * 목적지 끝 조사 정리: "광안리까지" -> "광안리", "광안리로" -> "광안리",
 * "서면역으로" -> "서면역". 도로명처럼 "로"로 끝나는 지명을 망가뜨리지 않도록
 * 받침 없는 글자 뒤의 "로"이면서 "대로"로 끝나지 않을 때만 뗍니다.
 */
export function stripDestParticle(value) {
  let text = cleanName(value);
  if (!text) return '';
  for (let i = 0; i < 2; i += 1) {
    let m = text.match(/^(.*\S)\s*(?:까지요|까지|부터|으로)$/u);
    if (m) {
      text = cleanName(m[1]);
      continue;
    }
    m = text.match(/^(.+?)\s*요$/u);
    if (m && cleanName(m[1]).length >= 2) {
      text = cleanName(m[1]);
      continue;
    }
    m = text.match(/^(.+?)\s*로$/u);
    if (m) {
      const stem = cleanName(m[1]);
      if (stem.length >= 2 && !stem.endsWith('대') && !/\d$/.test(stem) && !hasBatchim(stem)) {
        text = stem;
        continue;
      }
    }
    break;
  }
  return text;
}

// ---------------------------------------------------------------------------
// 이동 수단(mode) 파라미터 · 목적지 키워드 자동 감지
// ---------------------------------------------------------------------------

const MODE_ALIASES = {
  auto: 'auto',
  '': 'auto',
  자동: 'auto',
  transit: 'transit',
  public: 'transit',
  publictransit: 'transit',
  대중교통: 'transit',
  bus: 'transit',
  subway: 'transit',
  car: 'car',
  taxi: 'car',
  drive: 'car',
  driving: 'car',
  자동차: 'car',
  택시: 'car',
  차: 'car',
  차로: 'car',
  walk: 'walk',
  walking: 'walk',
  foot: 'walk',
  도보: 'walk',
  도보로: 'walk',
  걸어서: 'walk',
  all: 'all',
  compare: 'all',
  전체: 'all',
  비교: 'all',
};

/** mode 문자열을 auto / transit / car / walk / all 로 정규화 (모르는 값은 auto) */
export function normalizeMode(value) {
  const raw = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (Object.prototype.hasOwnProperty.call(MODE_ALIASES, raw)) return MODE_ALIASES[raw];
  return 'auto';
}

// dest 끝의 "도보", "걸어서", "택시", "차로" 같은 이동 수단 키워드
const MODE_KEYWORD = '(도보(?:로)?|걸어서|걸어|걸어가|뚜벅뚜벅|뚜벅이|택시(?:로)?|차로|차\\s*타고|자동차(?:로)?|운전해서|드라이브)';
const MODE_SUFFIX_RE = new RegExp(`(?:\\s|까지요|까지)*${MODE_KEYWORD}\\s*$`, 'u');
const MODE_PREFIX_RE = new RegExp(`^${MODE_KEYWORD}\\s+(.+)$`, 'u');

function keywordToMode(keyword) {
  return /(도보|걸어|뚜벅)/.test(keyword) ? 'walk' : 'car';
}

/**
 * 목적지 문자열 끝(또는 앞)에 붙은 이동 수단 키워드를 분리합니다.
 * 예: "부산역까지 도보" -> { mode: 'walk', keyword: '도보', dest: '부산역' }
 *     "서면역 택시로"  -> { mode: 'car', keyword: '택시로', dest: '서면역' }
 *     "부산역"         -> { mode: null, keyword: null, dest: '부산역' }
 */
export function extractModeFromDest(dest) {
  const text = cleanName(dest);
  if (!text) return { mode: null, keyword: null, dest: text };

  const suffix = text.match(MODE_SUFFIX_RE);
  if (suffix) {
    const keyword = suffix[1];
    const rest = text.slice(0, suffix.index).replace(/\s+/g, ' ').trim();
    return { mode: keywordToMode(keyword), keyword, dest: rest };
  }

  const prefix = text.match(MODE_PREFIX_RE);
  if (prefix) {
    const keyword = prefix[1];
    const rest = prefix[2].replace(/\s+/g, ' ').trim();
    return { mode: keywordToMode(keyword), keyword, dest: rest };
  }

  return { mode: null, keyword: null, dest: text };
}

// ---------------------------------------------------------------------------
// TMAP 응답 파싱
// ---------------------------------------------------------------------------

const TRANSIT_MODES = new Set(['BUS', 'SUBWAY', 'EXPRESSBUS', 'TRAIN', 'AIRPLANE', 'FERRY']);

const MODE_FALLBACK_LABEL = {
  WALK: '도보',
  BUS: '버스',
  SUBWAY: '지하철',
  EXPRESSBUS: '고속버스',
  TRAIN: '기차',
  AIRPLANE: '비행기',
  FERRY: '여객선',
};

export function isTransitMode(mode) {
  return TRANSIT_MODES.has(String(mode ?? '').toUpperCase());
}

function toNonNegativeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function cleanName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** TMAP leg.route ("간선:27", "2호선" 등)을 시리에 읽기 좋은 이름으로 */
export function formatRouteLabel(mode, routeRaw) {
  const m = String(mode ?? '').toUpperCase();
  const raw = String(routeRaw ?? '').trim();
  const base = raw.includes(':') ? raw.split(':').pop().trim() : raw;

  switch (m) {
    case 'BUS':
    case 'EXPRESSBUS': {
      if (!base) return m === 'EXPRESSBUS' ? '고속버스' : '버스';
      if (/버스/.test(base)) return base;
      if (/\d$/.test(base)) return `${base}번 버스`;
      return `${base} 버스`;
    }
    case 'SUBWAY': {
      if (!base) return '지하철';
      if (/호선/.test(base)) return `지하철 ${base.replace(/^부산\s*/, '')}`;
      if (/(전철|철도)$/.test(base)) return base;
      if (/선$/.test(base)) return base;
      return `지하철 ${base}`;
    }
    case 'TRAIN': {
      if (!base) return '기차';
      return /(기차|KTX|SRT|무궁화|ITX|새마을|누리로)/i.test(base) ? base : `기차 ${base}`;
    }
    case 'AIRPLANE':
      return '비행기';
    case 'FERRY':
      return '여객선';
    default:
      return base || MODE_FALLBACK_LABEL[m] || '대중교통';
  }
}

/** TMAP itineraries[0].legs 의 한 구간을 정리 */
export function parseLeg(leg) {
  const mode = String(leg?.mode ?? 'WALK').toUpperCase();
  const sectionTime = toNonNegativeNumber(leg?.sectionTime);
  const distance = toNonNegativeNumber(leg?.distance);
  const start = cleanName(leg?.start?.name);
  const end = cleanName(leg?.end?.name);

  const stationList = Array.isArray(leg?.passStopList?.stationList)
    ? leg.passStopList.stationList
    : Array.isArray(leg?.passStopList?.stations)
      ? leg.passStopList.stations
      : [];
  const stations = stationList.map((s) => cleanName(s?.stationName)).filter(Boolean);

  const route = cleanName(leg?.route ?? (Array.isArray(leg?.lane) ? leg.lane[0]?.route : ''));
  const laneRoutes = Array.isArray(leg?.lane)
    ? leg.lane.map((l) => cleanName(l?.route)).filter(Boolean)
    : [];

  return {
    mode,
    route,
    label: formatRouteLabel(mode, route),
    start,
    end,
    sectionTime,
    sectionMinutes: Math.round(sectionTime / 60),
    distance,
    stationCount: stations.length,
    stations,
    ...(laneRoutes.length > 1 ? { laneRoutes } : {}),
  };
}

/** TMAP 자동차·보행자 경로(GeoJSON FeatureCollection)에서 totalTime·totalDistance 추출 */
export function parseTmapRoute(data) {
  const features = Array.isArray(data?.features) ? data.features : [];
  let props = null;
  for (const feature of features) {
    const p = feature?.properties;
    if (!p || typeof p !== 'object') continue;
    const time = toNonNegativeNumber(p.totalTime);
    const dist = toNonNegativeNumber(p.totalDistance);
    if (time > 0 || dist > 0) {
      props = p;
      if (time > 0) break;
    }
  }
  if (!props) return null;
  const totalTime = toNonNegativeNumber(props.totalTime);
  const totalDistance = toNonNegativeNumber(props.totalDistance);
  if (totalTime <= 0) return null;
  return {
    totalTime,
    totalMinutes: Math.max(1, Math.round(totalTime / 60)),
    totalDistance,
    totalFare: toNonNegativeNumber(props.totalFare),
  };
}

/** 미터 -> "1.3km" / "450m" (표시용, 0 이하면 빈 문자열) */
export function formatDistance(meters) {
  const m = Number(meters);
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m >= 1000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m)}m`;
}

/** 분 -> "32분" / "1시간 15분" */
export function formatDurationMinutes(minutes) {
  const m = Math.max(1, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}시간` : `${h}시간 ${rem}분`;
}

/** TMAP itineraries[0] 을 요약/구간 목록으로 파싱 */
export function parseItinerary(first) {
  if (!first || typeof first !== 'object') return null;
  const rawLegs = Array.isArray(first.legs) ? first.legs : [];
  const legs = rawLegs.map(parseLeg);
  const totalTime = toNonNegativeNumber(first.totalTime);
  const transitCount = legs.filter((l) => isTransitMode(l.mode)).length;
  const transferRaw = Number(first.transferCount);
  const transferCount =
    Number.isFinite(transferRaw) && transferRaw >= 0
      ? Math.round(transferRaw)
      : Math.max(0, transitCount - 1);
  const fare = toNonNegativeNumber(first?.fare?.regular?.totalFare);

  return {
    totalTime,
    totalMinutes: Math.max(1, Math.round(totalTime / 60)),
    transferCount,
    fare,
    pathType: first.pathType ?? null,
    legs,
  };
}

// ---------------------------------------------------------------------------
// ODsay 응답 파싱 (TMAP 대중교통 실패 시 fallback)
// ---------------------------------------------------------------------------

/**
 * ODsay subPath 하나를 TMAP parseLeg과 같은 모양의 구간으로 변환.
 * trafficType: 1=지하철, 2=버스, 3=도보. ODsay의 sectionTime은 분 단위라 초로 바꿔 맞춘다.
 */
export function parseOdsaySubPath(subPath) {
  if (!subPath || typeof subPath !== 'object') return null;
  const type = Number(subPath.trafficType);
  const minutes = toNonNegativeNumber(subPath.sectionTime);
  const distance = toNonNegativeNumber(subPath.distance);
  const sectionTime = Math.round(minutes * 60);

  if (type === 3) {
    return {
      mode: 'WALK',
      route: '',
      label: '도보',
      start: '',
      end: '',
      sectionTime,
      sectionMinutes: Math.round(minutes),
      distance,
      stationCount: 0,
      stations: [],
    };
  }

  const lane = Array.isArray(subPath.lane) ? subPath.lane : [];
  let mode;
  let route;
  if (type === 1) {
    mode = 'SUBWAY';
    route = cleanName(lane[0]?.name); // 예: "부산 2호선"
  } else if (type === 2) {
    mode = 'BUS';
    route = cleanName(lane[0]?.busNo); // 예: "27"
  } else {
    mode = 'BUS';
    route = cleanName(lane[0]?.busNo ?? lane[0]?.name);
  }

  const stationList = Array.isArray(subPath?.passStopList?.stations)
    ? subPath.passStopList.stations
    : [];
  const stations = stationList.map((s) => cleanName(s?.stationName)).filter(Boolean);

  return {
    mode,
    route,
    label: formatRouteLabel(mode, route),
    start: cleanName(subPath.startName),
    end: cleanName(subPath.endName),
    sectionTime,
    sectionMinutes: Math.round(minutes),
    distance,
    stationCount: stations.length || Math.round(toNonNegativeNumber(subPath.stationCount)),
    stations,
  };
}

/** ODsay searchPubTransPathT 응답의 path 하나를 parseItinerary와 같은 모양으로 */
export function parseOdsayPath(path) {
  if (!path || typeof path !== 'object') return null;
  const info = path.info || {};
  const totalMinutes = Math.round(toNonNegativeNumber(info.totalTime));
  if (totalMinutes <= 0) return null;

  const rawSubPaths = Array.isArray(path.subPath) ? path.subPath : [];
  const legs = rawSubPaths.map(parseOdsaySubPath).filter(Boolean);
  const transitLegs = legs.filter((leg) => isTransitMode(leg.mode)).length;
  const infoTransitCount =
    Math.round(toNonNegativeNumber(info.busTransitCount)) +
    Math.round(toNonNegativeNumber(info.subwayTransitCount));
  const transitCount = infoTransitCount || transitLegs;

  return {
    source: 'odsay',
    totalTime: totalMinutes * 60,
    totalMinutes: Math.max(1, totalMinutes),
    transferCount: Math.max(0, transitCount - 1),
    fare: toNonNegativeNumber(info.payment),
    pathType: path.pathType ?? null,
    legs,
  };
}

/** ODsay 응답 JSON에서 첫 번째 경로를 itinerary로 (경로가 없으면 null) */
export function parseOdsayResponse(data) {
  const paths = Array.isArray(data?.result?.path) ? data.result.path : [];
  for (const path of paths) {
    const itinerary = parseOdsayPath(path);
    if (itinerary) return itinerary;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 시리 음성 문장 생성
// ---------------------------------------------------------------------------

/** 대중교통 구간을 "A에서 27번 버스를 타고 B에서 내려 지하철 2호선으로 갈아타고 C에서 내립니다." 로 */
export function buildLegsSentence(legs) {
  const transitIdx = [];
  legs.forEach((leg, i) => {
    if (isTransitMode(leg.mode)) transitIdx.push(i);
  });
  if (transitIdx.length === 0) return '';

  const firstIdx = transitIdx[0];
  const lastIdx = transitIdx[transitIdx.length - 1];
  const transitLegs = transitIdx.map((i) => legs[i]);
  const sentences = [];

  // 출발 -> 첫 정류장/역 도보 (1분 이상일 때만)
  const leadWalkSec = legs.slice(0, firstIdx).reduce((sum, leg) => sum + (leg.sectionTime || 0), 0);
  if (leadWalkSec >= 60) {
    const minutes = Math.max(1, Math.round(leadWalkSec / 60));
    const stopName = transitLegs[0].start;
    sentences.push(
      stopName
        ? `먼저 ${stopName}까지 도보로 약 ${minutes}분 걸립니다.`
        : `먼저 도보로 약 ${minutes}분 걸어 갑니다.`,
    );
  }

  // 대중교통 연결 문장
  const chain = [];
  transitLegs.forEach((leg, idx) => {
    const label = leg.label || MODE_FALLBACK_LABEL[leg.mode] || '대중교통';
    if (idx === 0) {
      chain.push(
        leg.start
          ? `${leg.start}에서 ${attachJosa(label, '을', '를')} 타고`
          : `${attachJosa(label, '을', '를')} 타고`,
      );
    } else {
      const prevEnd = transitLegs[idx - 1].end;
      const board = leg.start && leg.start !== prevEnd ? `${leg.start}에서 ` : '';
      const transfer = `${attachJosa(label, '으로', '로')} 갈아타고`;
      chain.push(prevEnd ? `${prevEnd}에서 내려 ${board}${transfer}` : `${board}${transfer}`);
    }
  });
  const finalEnd = transitLegs[transitLegs.length - 1].end;
  chain.push(finalEnd ? `${finalEnd}에서 내립니다.` : '목적지 근처에서 내립니다.');
  sentences.push(chain.join(' '));

  // 마지막 정류장/역 -> 목적지 도보 (1분 이상일 때만)
  const tailWalkSec = legs.slice(lastIdx + 1).reduce((sum, leg) => sum + (leg.sectionTime || 0), 0);
  if (tailWalkSec >= 60) {
    const minutes = Math.max(1, Math.round(tailWalkSec / 60));
    sentences.push(`내려서 목적지까지 도보로 약 ${minutes}분 걸립니다.`);
  }

  return sentences.join(' ');
}

/**
 * 최종 시리 안내 문장
 * @param {{origin?: {name?: string, specified?: boolean}|null, destination: {name: string}, itinerary: object, arriveBy?: object|null, comparisons?: {car?: object|null, walk?: object|null}|null}} args
 */
export function buildSpeech({ origin, destination, itinerary, arriveBy = null, comparisons = null }) {
  const destName = destination?.name || '목적지';
  const hasTransit = itinerary.legs.some((leg) => isTransitMode(leg.mode));
  const originName = origin?.specified ? origin.name : '';
  const sentences = [];

  const fromPart = originName ? `${originName}에서 ` : '';
  const modeWord = hasTransit ? '대중교통으로' : '도보로';
  const comparisonParts = [];
  if (comparisons?.car) {
    comparisonParts.push(`택시로는 약 ${formatDurationMinutes(comparisons.car.totalMinutes)}`);
  }
  if (comparisons?.walk) {
    comparisonParts.push(`도보로는 약 ${formatDurationMinutes(comparisons.walk.totalMinutes)}`);
  }
  const comparePart = comparisonParts.length ? `(${comparisonParts.join(', ')})` : '';
  sentences.push(
    `${fromPart}${destName}까지 ${modeWord} 약 ${formatDurationMinutes(itinerary.totalMinutes)}${comparePart} 걸립니다.`,
  );

  if (hasTransit) {
    const farePart = itinerary.fare > 0 ? `요금은 ${formatWon(itinerary.fare)}원입니다.` : '';
    if (itinerary.transferCount > 0) {
      const transferPart = `환승은 ${itinerary.transferCount}회`;
      sentences.push(farePart ? `${transferPart}, ${farePart}` : `${transferPart}입니다.`);
    } else if (farePart) {
      sentences.push(`환승 없이 ${farePart}`);
    }
  }

  const legsSentence = buildLegsSentence(itinerary.legs);
  if (legsSentence) sentences.push(legsSentence);

  if (arriveBy) sentences.push(buildArriveBySentence(arriveBy));

  return sentences.join(' ');
}

/** 도보 단독 안내 문장 */
export function buildWalkSpeech({ origin, destination, walk, arriveBy = null }) {
  const destName = destination?.name || '목적지';
  const fromPart = origin?.specified ? `${origin.name}에서 ` : '';
  const dist = formatDistance(walk.totalDistance);
  const sentences = [
    `${fromPart}${destName}까지 도보로 약 ${formatDurationMinutes(walk.totalMinutes)}${dist ? `(약 ${dist})` : ''} 걸립니다.`,
  ];
  if (arriveBy) sentences.push(buildArriveBySentence(arriveBy));
  return sentences.join(' ');
}

/** 자동차/택시 단독 안내 문장 */
export function buildCarSpeech({ origin, destination, car, arriveBy = null }) {
  const destName = destination?.name || '목적지';
  const fromPart = origin?.specified ? `${origin.name}에서 ` : '';
  const dist = formatDistance(car.totalDistance);
  const sentences = [
    `${fromPart}${destName}까지 차나 택시로 약 ${formatDurationMinutes(car.totalMinutes)}${dist ? `(약 ${dist})` : ''} 걸립니다.`,
  ];
  if (arriveBy) sentences.push(buildArriveBySentence(arriveBy));
  return sentences.join(' ');
}

/** 대중교통 없이 자동차·도보만 비교할 때의 안내 문장 (mode=all 대체용) */
export function buildModesSpeech({ origin, destination, car = null, walk = null, arriveBy = null }) {
  const destName = destination?.name || '목적지';
  const fromPart = origin?.specified ? `${origin.name}에서 ` : '';
  const parts = [];
  if (car) {
    const dist = formatDistance(car.totalDistance);
    parts.push(`택시로 약 ${formatDurationMinutes(car.totalMinutes)}${dist ? `(약 ${dist})` : ''}`);
  }
  if (walk) {
    const dist = formatDistance(walk.totalDistance);
    parts.push(`도보로 약 ${formatDurationMinutes(walk.totalMinutes)}${dist ? `(약 ${dist})` : ''}`);
  }
  if (parts.length === 0) return '';
  const sentences = [`${fromPart}${destName}까지 ${parts.join(', ')} 걸립니다.`];
  if (arriveBy) sentences.push(buildArriveBySentence(arriveBy));
  return sentences.join(' ');
}

// ---------------------------------------------------------------------------
// 외부 API 호출
// ---------------------------------------------------------------------------

function abortTimeout() {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  }
  return undefined;
}

/** Kakao Local 키워드 검색 */
async function kakaoKeywordSearch(query, env, proximity) {
  const url = new URL(KAKAO_KEYWORD_URL);
  url.searchParams.set('query', query);
  url.searchParams.set('size', '5');
  if (proximity && Number.isFinite(proximity.x) && Number.isFinite(proximity.y)) {
    url.searchParams.set('x', String(proximity.x));
    url.searchParams.set('y', String(proximity.y));
  }

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: { Authorization: `KakaoAK ${env.KAKAO_REST_API_KEY}` },
    signal: abortTimeout(),
  });
  if (!res.ok) {
    const error = new Error(`Kakao Local API HTTP ${res.status}`);
    error.code = 'kakao_http_error';
    error.status = res.status;
    throw error;
  }

  const data = await res.json();
  const docs = Array.isArray(data?.documents) ? data.documents : [];
  if (docs.length === 0) return null;
  const doc = docs[0];
  const lat = Number(doc.y);
  const lng = Number(doc.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    name: cleanName(doc.place_name) || query,
    lat,
    lng,
    address: cleanName(doc.road_address_name || doc.address_name),
  };
}

/** 검색 실패 시 끝에 붙은 말버릇("까지", "에서" 등)을 떼고 한 번 더 시도 */
async function findPlace(query, env, proximity) {
  const original = cleanName(query);
  const first = await kakaoKeywordSearch(original, env, proximity);
  if (first) return first;

  const trimmed = original.replace(/\s*(까지요|까지|에서|부터|으로|로)$/u, '').trim();
  if (trimmed && trimmed !== original) {
    return kakaoKeywordSearch(trimmed, env, proximity);
  }
  return null;
}

/** TMAP 자동차·보행자 경로탐색 (GeoJSON FeatureCollection 응답) */
async function fetchTmapGeoRoute(url, { startX, startY, endX, endY, startName, endName }, env, label) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      appKey: env.TMAP_APP_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      startX: String(startX),
      startY: String(startY),
      endX: String(endX),
      endY: String(endY),
      startName: cleanName(startName) || '출발지',
      endName: cleanName(endName) || '도착지',
      reqCoordType: 'WGS84GEO',
      resCoordType: 'WGS84GEO',
      searchOption: '0',
    }),
    signal: abortTimeout(),
  });
  if (!res.ok) {
    const error = new Error(`TMAP ${label} API HTTP ${res.status}`);
    error.code = 'tmap_http_error';
    error.status = res.status;
    throw error;
  }
  return res.json();
}

/** TMAP 대중교통 경로탐색 (POST /transit/routes) */
async function fetchTmapTransit({ startX, startY, endX, endY }, env) {
  const res = await fetch(TMAP_TRANSIT_URL, {
    method: 'POST',
    headers: {
      appKey: env.TMAP_APP_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      startX: String(startX),
      startY: String(startY),
      endX: String(endX),
      endY: String(endY),
      count: 1,
      lang: 0,
      format: 'json',
    }),
    signal: abortTimeout(),
  });
  if (!res.ok) {
    const error = new Error(`TMAP transit API HTTP ${res.status}`);
    error.code = 'tmap_http_error';
    error.status = res.status;
    throw error;
  }
  return res.json();
}

/** ODsay 대중교통 길찾기 (GET searchPubTransPathT) — TMAP 대중교통 실패 시 fallback */
async function fetchOdsayTransit({ startX, startY, endX, endY }, env) {
  const url = new URL(ODSAY_SEARCH_URL);
  url.searchParams.set('SX', String(startX));
  url.searchParams.set('SY', String(startY));
  url.searchParams.set('EX', String(endX));
  url.searchParams.set('EY', String(endY));
  url.searchParams.set('OPT', '0'); // 0: 최적 경로
  url.searchParams.set('SearchType', '0'); // 0: 최단시간
  url.searchParams.set('lang', '0'); // 0: 국문
  url.searchParams.set('apiKey', env.ODSAY_API_KEY); // '+' 는 %2B 로 인코딩돼 전달된다

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Referer: ODSAY_REFERER,
      Origin: ODSAY_REFERER.replace(/\/$/, ''),
    },
    signal: abortTimeout(),
  });
  if (!res.ok) {
    const error = new Error(`ODsay transit API HTTP ${res.status}`);
    error.code = 'odsay_http_error';
    error.status = res.status;
    throw error;
  }

  const data = await res.json();
  if (data?.error) {
    const detail = Array.isArray(data.error) ? data.error[0]?.message : data.error?.message;
    const error = new Error(`ODsay transit API error: ${detail || 'unknown'}`);
    error.code = 'odsay_api_error';
    throw error;
  }
  return parseOdsayResponse(data);
}

// ---------------------------------------------------------------------------
// 핵심 처리
// ---------------------------------------------------------------------------

function publicOrigin(origin) {
  if (!origin) return null;
  return { name: origin.name ?? null, lat: origin.lat, lng: origin.lng, source: origin.source };
}

function publicDestination(destination) {
  if (!destination) return null;
  return { name: destination.name, lat: destination.lat, lng: destination.lng };
}

function errorResult(code, speech, extra = {}) {
  return {
    ok: false,
    code,
    mode: extra.mode ?? null,
    requestedMode: extra.requestedMode ?? null,
    speech,
    origin: extra.origin ?? null,
    destination: extra.destination ?? null,
    summary: null,
    routes: null,
    itinerary: null,
    error: null,
  };
}

function arriveByToJson(arriveBy) {
  if (!arriveBy) return null;
  if (!arriveBy.ok) {
    return { requested: arriveBy.requested, parsed: false, reason: arriveBy.reason };
  }
  return {
    requested: arriveBy.requested,
    parsed: true,
    targetTime: toSeoulIso(arriveBy.targetMs),
    recommendedDeparture: toSeoulIso(arriveBy.recommendedDepartureMs),
    expectedArrival: toSeoulIso(arriveBy.expectedArrivalMs),
    arrivalIfDepartNow: toSeoulIso(arriveBy.arrivalIfNowMs),
    minutesUntilDeparture: arriveBy.minutesUntilDeparture,
    isLate: arriveBy.isLate,
  };
}

function buildSummaryJson(itinerary, arriveBy) {
  return {
    mode: 'transit',
    source: itinerary.source || 'tmap',
    totalMinutes: itinerary.totalMinutes,
    totalSeconds: itinerary.totalTime,
    transferCount: itinerary.transferCount,
    fare: itinerary.fare,
    pathType: itinerary.pathType,
    arriveBy: arriveByToJson(arriveBy),
  };
}

function buildGeoRouteSummary(mode, route, arriveBy) {
  return {
    mode,
    totalMinutes: route.totalMinutes,
    totalSeconds: route.totalTime,
    distanceMeters: Math.round(route.totalDistance),
    distanceText: formatDistance(route.totalDistance),
    arriveBy: arriveByToJson(arriveBy),
  };
}

/**
 * 길안내 한 건 처리 (mode: auto / transit / car / walk / all).
 * @param {object} params { lat, lng, origin, dest, arriveBy, mode, format }
 * @param {object} env    { KAKAO_REST_API_KEY, TMAP_APP_KEY }
 * @returns 결과 객체 { ok, code, mode, requestedMode, speech, origin, destination, summary, routes, itinerary }
 */
export async function handleTransit(params, env, nowMs = Date.now()) {
  const rawDest = cleanName(params?.dest);
  if (!rawDest) {
    return errorResult(
      'missing_destination',
      '어디로 가는지 목적지를 말해주세요. 예를 들어 "부산역까지"처럼 말하면 됩니다.',
    );
  }

  const requestedMode = normalizeMode(params?.mode);
  const keywordInfo =
    requestedMode === 'auto'
      ? extractModeFromDest(rawDest)
      : { mode: null, keyword: null, dest: rawDest };

  // 한 줄 자연어 분리: dest에 "출발지에서 도착지", "오후 3시까지 도착지",
  // "도착지 3시까지"가 섞여 들어온 경우 origin/arriveBy로 나눈다.
  // origin 또는 arriveBy 파라미터가 이미 있으면 그 값을 그대로 둔다.
  let destQuery = keywordInfo.dest;
  let originPhrase = cleanName(params?.origin);
  let arriveByRaw = cleanName(params?.arriveBy);
  let splitOccurred = false;

  if (!arriveByRaw && destQuery) {
    const timeSplit = extractArriveByFromDest(destQuery);
    if (timeSplit.arriveBy) {
      arriveByRaw = timeSplit.arriveBy;
      destQuery = timeSplit.dest;
      splitOccurred = true;
    }
  }
  if (!originPhrase && destQuery) {
    const originSplit = splitOriginFromDest(destQuery);
    if (originSplit.origin) {
      originPhrase = originSplit.origin;
      destQuery = originSplit.dest;
      splitOccurred = true;
    }
  }
  if (!arriveByRaw && destQuery) {
    const timeSplit = extractArriveByFromDest(destQuery);
    if (timeSplit.arriveBy) {
      arriveByRaw = timeSplit.arriveBy;
      destQuery = timeSplit.dest;
      splitOccurred = true;
    }
  }
  if (splitOccurred) {
    const cleanedDest = stripDestParticle(destQuery);
    if (cleanedDest) destQuery = cleanedDest;
  }

  if (!destQuery) {
    return errorResult(
      'missing_destination',
      '어디로 가는지 목적지를 말해주세요. 예를 들어 "부산역까지"처럼 말하면 됩니다.',
      { requestedMode },
    );
  }
  const effectiveMode = requestedMode === 'auto' ? keywordInfo.mode ?? 'auto' : requestedMode;
  const resolvedModeName = effectiveMode === 'auto' ? 'transit+car' : effectiveMode;
  // forceOdsay=1: TMAP 대중교통을 건너뛰고 ODsay로만 조회 (fallback 경로 검증용)
  const forceOdsay =
    /^(1|true|yes|y|odsay)$/i.test(cleanName(params?.forceOdsay)) && Boolean(env?.ODSAY_API_KEY);

  const kakaoKey = env?.KAKAO_REST_API_KEY;
  const tmapKey = env?.TMAP_APP_KEY;
  if (!kakaoKey || !tmapKey) {
    return errorResult(
      'missing_api_key',
      '교통 안내 서버에 API 키가 설정되지 않았습니다. KAKAO_REST_API_KEY와 TMAP_APP_KEY를 등록해주세요.',
      { requestedMode, mode: resolvedModeName },
    );
  }

  const useCurrentOrigin = isCurrentLocationPhrase(originPhrase);
  const hasCurrentCoords =
    Number.isFinite(params?.lat) &&
    Number.isFinite(params?.lng) &&
    Math.abs(params.lat) <= 90 &&
    Math.abs(params.lng) <= 180;

  // 1) 출발지 결정
  let origin;
  if (useCurrentOrigin) {
    if (!hasCurrentCoords) {
      return errorResult(
        'missing_location',
        '현재 위치를 알 수 없습니다. 아이폰 단축어에서 현재 위치의 위도와 경도를 함께 보내주세요.',
      );
    }
    origin = { name: null, lat: params.lat, lng: params.lng, source: 'current' };
  } else {
    try {
      const found = await findPlace(
        originPhrase,
        env,
        hasCurrentCoords ? { x: params.lng, y: params.lat } : null,
      );
      if (!found) {
        return errorResult(
          'origin_not_found',
          `출발지 ${attachJosa(`"${originPhrase}"`, '을', '를')} 찾지 못했습니다. 다른 이름으로 다시 말해보세요.`,
        );
      }
      origin = { name: found.name, lat: found.lat, lng: found.lng, source: 'search' };
    } catch (error) {
      console.error('origin search failed', error?.message || error);
      return errorResult(
        'origin_search_failed',
        `출발지 "${originPhrase}" 검색에 실패했습니다. 잠시 후 다시 시도해주세요.`,
      );
    }
  }

  // 2) 목적지 검색 (출발지 좌표 기준 가까운 후보 우선)
  let destination;
  try {
    const found = await findPlace(destQuery, env, { x: origin.lng, y: origin.lat });
    if (!found) {
      return errorResult(
        'destination_not_found',
        `목적지 ${attachJosa(`"${destQuery}"`, '을', '를')} 찾지 못했습니다. 다른 이름으로 다시 말해보세요.`,
        { origin: publicOrigin(origin) },
      );
    }
    destination = { name: found.name, lat: found.lat, lng: found.lng };
  } catch (error) {
    console.error('destination search failed', error?.message || error);
    return errorResult(
      'destination_search_failed',
      `목적지 "${destQuery}" 검색에 실패했습니다. 잠시 후 다시 시도해주세요.`,
      { origin: publicOrigin(origin) },
    );
  }

  // 3) TMAP 경로조회 (요청한 수단만 병렬 호출 — 대중교통 일 10건 한도를 아낌)
  const points = {
    startX: origin.lng,
    startY: origin.lat,
    endX: destination.lng,
    endY: destination.lat,
    startName: origin.name || originPhrase || '출발지',
    endName: destination.name || destQuery || '도착지',
  };

  const wantTransit = effectiveMode === 'transit' || effectiveMode === 'all' || effectiveMode === 'auto';
  const wantCar = effectiveMode === 'car' || effectiveMode === 'all' || effectiveMode === 'auto';
  const wantWalk = effectiveMode === 'walk' || effectiveMode === 'all';

  const [transitSettled, carSettled, walkSettled] = await Promise.allSettled([
    wantTransit && !forceOdsay ? fetchTmapTransit(points, env) : Promise.resolve(null),
    wantCar ? fetchTmapGeoRoute(TMAP_CAR_URL, points, env, 'car') : Promise.resolve(null),
    wantWalk ? fetchTmapGeoRoute(TMAP_WALK_URL, points, env, 'pedestrian') : Promise.resolve(null),
  ]);

  const errExtra = {
    origin: publicOrigin(origin),
    destination: publicDestination(destination),
    requestedMode,
    mode: resolvedModeName,
  };

  // 대중교통 경로 (TMAP 우선 → 한도 초과·장애·경로 없음이면 ODsay 자동 fallback)
  let transitItinerary = null;
  let transitError = null;
  if (wantTransit) {
    if (forceOdsay) {
      // TMAP 대중교통 호출을 건너뛰고 아래 ODsay fallback으로 바로 간다
    } else if (transitSettled.status === 'rejected') {
      console.error('TMAP transit request failed', transitSettled.reason?.message || transitSettled.reason);
      transitError = {
        code: 'tmap_error',
        speech: '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.',
      };
    } else {
      const firstItinerary = transitSettled.value?.metaData?.plan?.itineraries?.[0];
      if (!firstItinerary) {
        transitError = {
          code: 'route_not_found',
          speech: `${destination.name}까지 가는 대중교통 경로를 찾지 못했습니다. 가까운 역이나 정류장 이름으로 다시 말해보세요.`,
        };
      } else {
        transitItinerary = parseItinerary(firstItinerary);
      }
    }

    if (!transitItinerary && env?.ODSAY_API_KEY) {
      try {
        const odsayItinerary = await fetchOdsayTransit(points, env);
        if (odsayItinerary) {
          transitItinerary = odsayItinerary;
          transitError = null;
          console.log('TMAP transit unavailable — served via ODsay fallback');
        }
      } catch (error) {
        console.error('ODsay transit fallback failed', error?.message || error);
      }
    }
  }

  // 자동차·도보 경로
  let carRoute = null;
  let walkRoute = null;
  let carFailed = false;
  let walkFailed = false;
  if (wantCar) {
    if (carSettled.status === 'rejected') {
      carFailed = true;
      console.error('TMAP car request failed', carSettled.reason?.message || carSettled.reason);
    } else {
      carRoute = parseTmapRoute(carSettled.value);
    }
  }
  if (wantWalk) {
    if (walkSettled.status === 'rejected') {
      walkFailed = true;
      console.error('TMAP walk request failed', walkSettled.reason?.message || walkSettled.reason);
    } else {
      walkRoute = parseTmapRoute(walkSettled.value);
    }
  }

  // 단독 모드에서 경로를 얻지 못한 경우
  if (effectiveMode === 'walk' && !walkRoute) {
    return errorResult(
      walkFailed ? 'tmap_error' : 'route_not_found',
      walkFailed
        ? '도보 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'
        : `${destination.name}까지 가는 도보 경로를 찾지 못했습니다.`,
      errExtra,
    );
  }
  if (effectiveMode === 'car' && !carRoute) {
    return errorResult(
      carFailed ? 'tmap_error' : 'route_not_found',
      carFailed
        ? '차량 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'
        : `${destination.name}까지 가는 차량 경로를 찾지 못했습니다.`,
      errExtra,
    );
  }
  if (effectiveMode === 'transit' && !transitItinerary) {
    return errorResult(transitError.code, transitError.speech, errExtra);
  }
  if ((effectiveMode === 'auto' || effectiveMode === 'all') && !transitItinerary) {
    // auto는 대중교통 우선 안내라 기존 오류 문장을, all은 택시·도보라도 있으면 비교 안내
    if (effectiveMode === 'auto' || (!carRoute && !walkRoute)) {
      return errorResult(transitError.code, transitError.speech, errExtra);
    }
  }

  // 4) 도착 희망 시각 계산 + 시리 문장 생성
  const computeArrive = (seconds) => (arriveByRaw ? computeArriveBy(arriveByRaw, seconds, nowMs) : null);

  const transitArrive = transitItinerary ? computeArrive(transitItinerary.totalTime) : null;
  const carArrive = carRoute ? computeArrive(carRoute.totalTime) : null;
  const walkArrive = walkRoute ? computeArrive(walkRoute.totalTime) : null;

  const originSpeech = { name: origin.name || originPhrase, specified: origin.source === 'search' };
  const routes = {};
  let speech = '';
  let summary = null;
  let itineraryLegs = null;

  if (transitItinerary) {
    const comparisons = {};
    if (carRoute && (effectiveMode === 'auto' || effectiveMode === 'all')) comparisons.car = carRoute;
    if (walkRoute && effectiveMode === 'all') comparisons.walk = walkRoute;
    speech = buildSpeech({
      origin: originSpeech,
      destination,
      itinerary: transitItinerary,
      arriveBy: transitArrive,
      comparisons: Object.keys(comparisons).length ? comparisons : null,
    });
    summary = buildSummaryJson(transitItinerary, transitArrive);
    routes.transit = summary;
    itineraryLegs = transitItinerary.legs;
  } else if (effectiveMode === 'all') {
    const fallbackArrive = carArrive || walkArrive;
    speech = buildModesSpeech({
      origin: originSpeech,
      destination,
      car: carRoute,
      walk: walkRoute,
      arriveBy: fallbackArrive,
    });
    summary = carRoute
      ? buildGeoRouteSummary('car', carRoute, carArrive)
      : buildGeoRouteSummary('walk', walkRoute, walkArrive);
  } else if (effectiveMode === 'walk') {
    speech = buildWalkSpeech({ origin: originSpeech, destination, walk: walkRoute, arriveBy: walkArrive });
    summary = buildGeoRouteSummary('walk', walkRoute, walkArrive);
  } else {
    speech = buildCarSpeech({ origin: originSpeech, destination, car: carRoute, arriveBy: carArrive });
    summary = buildGeoRouteSummary('car', carRoute, carArrive);
  }

  if (carRoute) routes.car = buildGeoRouteSummary('car', carRoute, carArrive);
  if (walkRoute) routes.walk = buildGeoRouteSummary('walk', walkRoute, walkArrive);
  if (!summary && carRoute) summary = routes.car;
  if (!summary && walkRoute) summary = routes.walk;

  return {
    ok: true,
    code: null,
    mode: resolvedModeName,
    requestedMode,
    speech,
    origin: {
      ...publicOrigin(origin),
      specified: origin.source === 'search',
    },
    destination: publicDestination(destination),
    summary,
    routes,
    itinerary: itineraryLegs,
    error: null,
  };
}

// ---------------------------------------------------------------------------
// HTTP 레이어
// ---------------------------------------------------------------------------

function parseCoordinate(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function paramsFromObject(obj) {
  const pick = (...keys) => {
    for (const key of keys) {
      const value = obj?.[key];
      if (value === undefined || value === null) continue;
      const s = String(value).trim();
      if (s) return s;
    }
    return '';
  };

  const lat = parseCoordinate(pick('lat', 'startY', 'latitude'));
  const lng = parseCoordinate(pick('lng', 'startX', 'longitude'));
  const format = pick('format').toLowerCase() === 'json' ? 'json' : 'text';

  return {
    lat,
    lng,
    origin: pick('origin', 'from'),
    dest: pick('dest', 'q', 'destination', 'query'),
    arriveBy: pick('arriveBy', 'arrive_by', 'arrive', 'by'),
    mode: pick('mode', 'routeMode', 'travelMode'),
    forceOdsay: pick('forceOdsay', 'force_odsay'),
    format,
  };
}

async function readParams(request, url) {
  const fromQuery = Object.fromEntries(url.searchParams.entries());
  if (request.method === 'GET' || request.method === 'HEAD') {
    return { params: paramsFromObject(fromQuery), parseError: null };
  }

  let bodyParams = {};
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  const rawText = await request.text();

  if (rawText.trim()) {
    if (contentType.includes('application/json') || rawText.trim().startsWith('{')) {
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return { params: null, parseError: 'JSON 본문을 읽을 수 없습니다. 형식을 확인해주세요.' };
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { params: null, parseError: 'JSON 본문은 객체 형식이어야 합니다.' };
      }
      bodyParams = parsed;
    } else {
      bodyParams = Object.fromEntries(new URLSearchParams(rawText).entries());
    }
  }

  const cleanBody = Object.fromEntries(
    Object.entries(bodyParams).filter(
      ([, value]) => value !== undefined && value !== null && String(value).trim() !== '',
    ),
  );
  return { params: paramsFromObject({ ...fromQuery, ...cleanBody }), parseError: null };
}

function renderResponse(result, format) {
  if (format === 'json') {
    const payload = {
      speech: result.speech,
      mode: result.mode ?? null,
      requestedMode: result.requestedMode ?? null,
      origin: result.origin ?? null,
      destination: result.destination ?? null,
      summary: result.summary ?? null,
      routes: result.routes ?? null,
      itinerary: result.itinerary ?? null,
      error: result.ok ? null : { code: result.code, message: result.speech },
    };
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...CORS_HEADERS,
      },
    });
  }
  return new Response(result.speech, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/health' && (method === 'GET' || method === 'HEAD')) {
      const body = {
        ok: true,
        service: 'siri-transit-ko',
        time: new Date().toISOString(),
        keys: {
          kakao: Boolean(env?.KAKAO_REST_API_KEY),
          tmap: Boolean(env?.TMAP_APP_KEY),
          odsay: Boolean(env?.ODSAY_API_KEY),
        },
      };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...CORS_HEADERS,
        },
      });
    }

    const isTransitPath = url.pathname === '/' || url.pathname === '/route' || url.pathname === '/route/';
    if (!isTransitPath) {
      return new Response(
        JSON.stringify({ error: 'not_found', message: 'GET /, POST /, GET /health 를 사용하세요.' }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
        },
      );
    }

    if (method !== 'GET' && method !== 'POST') {
      return new Response('허용되지 않는 메서드입니다. GET 또는 POST를 사용하세요.', {
        status: 405,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Allow: 'GET, POST, OPTIONS',
          ...CORS_HEADERS,
        },
      });
    }

    const queryFormat =
      (url.searchParams.get('format') || '').trim().toLowerCase() === 'json' ? 'json' : 'text';

    try {
      const { params, parseError } = await readParams(request, url);
      if (parseError) {
        return renderResponse(errorResult('bad_request', parseError), queryFormat);
      }
      const result = await handleTransit(params, env);
      return renderResponse(result, params.format);
    } catch (error) {
      console.error('unhandled error', error);
      const message = '교통 안내를 처리하지 못했습니다. 잠시 후 다시 시도해주세요.';
      if (queryFormat === 'json') {
        return new Response(
          JSON.stringify({
            speech: message,
            mode: null,
            requestedMode: null,
            origin: null,
            destination: null,
            summary: null,
            routes: null,
            itinerary: null,
            error: { code: 'internal_error', message },
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
          },
        );
      }
      return new Response(message, {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS_HEADERS },
      });
    }
  },
};
