import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  attachJosa,
  buildArriveBySentence,
  buildLegsSentence,
  buildSpeech,
  computeArriveBy,
  formatKoreanTime,
  formatRouteLabel,
  handleTransit,
  hasBatchim,
  isCurrentLocationPhrase,
  parseItinerary,
  parseTimeExpression,
} from '../src/index.js';

// 2026-12-22 14:20:00 KST (UTC 05:20)
const NOW = Date.UTC(2026, 11, 22, 5, 20, 0);
const NOW_1425 = Date.UTC(2026, 11, 22, 5, 25, 0);
const ENV = { KAKAO_REST_API_KEY: 'test-kakao-key', TMAP_APP_KEY: 'test-tmap-key' };

const PLACES = {
  서면역: {
    place_name: '서면역',
    x: '129.0593',
    y: '35.1575',
    road_address_name: '부산 부산진구 중앙대로 730',
  },
  부산역: {
    place_name: '부산역',
    x: '129.0414',
    y: '35.1151',
    road_address_name: '부산 동구 중앙대로 206',
  },
  해운대역: {
    place_name: '해운대역',
    x: '129.1589',
    y: '35.1631',
    road_address_name: '부산 해운대구 해운대로 626',
  },
};

const TMAP_SAMPLE = {
  metaData: {
    plan: {
      itineraries: [
        {
          totalTime: 1920,
          transferCount: 1,
          pathType: 3,
          fare: { regular: { totalFare: 1550, currency: { symbol: '₩', currency: '원', currencyCode: 'KRW' } } },
          legs: [
            {
              mode: 'WALK',
              sectionTime: 180,
              distance: 200,
              start: { name: '출발지', lon: 129.0632, lat: 35.1374 },
              end: { name: '시민공원 정류장', lon: 129.115, lat: 35.12 },
            },
            {
              mode: 'BUS',
              sectionTime: 900,
              distance: 5200,
              route: '간선:27',
              start: { name: '시민공원 정류장', lon: 129.115, lat: 35.12 },
              end: { name: '경성대부경대역', lon: 129.1, lat: 35.135 },
              passStopList: {
                stationList: Array.from({ length: 9 }, (_, i) => ({
                  index: i,
                  stationName: `정류장${i + 1}`,
                  stationID: String(i),
                })),
              },
            },
            {
              mode: 'SUBWAY',
              sectionTime: 600,
              distance: 4000,
              route: '2호선',
              start: { name: '경성대부경대역', lon: 129.1, lat: 35.135 },
              end: { name: '부산역', lon: 129.0414, lat: 35.1151 },
              passStopList: {
                stationList: Array.from({ length: 6 }, (_, i) => ({
                  index: i,
                  stationName: `역${i + 1}`,
                  stationID: String(i),
                })),
              },
            },
            {
              mode: 'WALK',
              sectionTime: 120,
              distance: 150,
              start: { name: '부산역', lon: 129.0414, lat: 35.1151 },
              end: { name: '부산역', lon: 129.0414, lat: 35.1151 },
            },
          ],
        },
      ],
    },
  },
};

const EXPECTED_SPEECH_NO_ORIGIN =
  '부산역까지 대중교통으로 약 32분 걸립니다. ' +
  '환승은 1회, 요금은 1,550원입니다. ' +
  '먼저 시민공원 정류장까지 도보로 약 3분 걸립니다. ' +
  '시민공원 정류장에서 27번 버스를 타고 경성대부경대역에서 내려 지하철 2호선으로 갈아타고 부산역에서 내립니다. ' +
  '내려서 목적지까지 도보로 약 2분 걸립니다.';

const EXPECTED_SPEECH_WITH_ORIGIN = EXPECTED_SPEECH_NO_ORIGIN.replace(
  '부산역까지 대중교통으로 약 32분 걸립니다.',
  '서면역에서 부산역까지 대중교통으로 약 32분 걸립니다.',
);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installMockFetch(options = {}) {
  const calls = { kakao: [], tmap: [] };
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const urlString = String(input);
    if (urlString.startsWith('https://dapi.kakao.com/v2/local/search/keyword.json')) {
      const url = new URL(urlString);
      const query = url.searchParams.get('query');
      calls.kakao.push({ url, query, headers: init.headers || {} });
      if (options.kakaoStatus && options.kakaoStatus !== 200) {
        return jsonResponse({ message: 'error' }, options.kakaoStatus);
      }
      const doc = Object.prototype.hasOwnProperty.call(PLACES, query) ? PLACES[query] : null;
      return jsonResponse({ meta: { total_count: doc ? 1 : 0 }, documents: doc ? [doc] : [] });
    }
    if (urlString === 'https://apis.openapi.sk.com/transit/routes') {
      calls.tmap.push({ headers: init.headers || {}, body: JSON.parse(init.body) });
      if (options.tmapStatus && options.tmapStatus !== 200) {
        return jsonResponse({ error: 'error' }, options.tmapStatus);
      }
      return jsonResponse(options.tmapResponse ?? TMAP_SAMPLE);
    }
    throw new Error(`unexpected fetch: ${urlString}`);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

async function withMockFetch(options, fn) {
  const mock = installMockFetch(options);
  try {
    return await fn(mock.calls);
  } finally {
    mock.restore();
  }
}

async function withSilencedConsoleError(fn) {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

function transitUrl(params) {
  const url = new URL('https://worker.example/');
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

// ---------------------------------------------------------------------------
// 조사 / 포맷 유틸
// ---------------------------------------------------------------------------

test('받침 판별과 조사 붙이기', () => {
  assert.equal(hasBatchim('서면역'), true);
  assert.equal(hasBatchim('27번 버스'), false);
  assert.equal(hasBatchim('지하철 2호선'), true);
  assert.equal(hasBatchim('KTX'), false);
  assert.equal(hasBatchim('"서면역"'), true);

  assert.equal(attachJosa('27번 버스', '을', '를'), '27번 버스를');
  assert.equal(attachJosa('지하철 2호선', '을', '를'), '지하철 2호선을');
  assert.equal(attachJosa('지하철 2호선', '으로', '로'), '지하철 2호선으로');
  assert.equal(attachJosa('27번 버스', '으로', '로'), '27번 버스로');
  assert.equal(attachJosa('KTX', '을', '를'), 'KTX를');
});

test('TMAP 노선 이름 정리', () => {
  assert.equal(formatRouteLabel('BUS', '간선:27'), '27번 버스');
  assert.equal(formatRouteLabel('BUS', '지선:1128'), '1128번 버스');
  assert.equal(formatRouteLabel('BUS', '마을:해운대1'), '해운대1번 버스');
  assert.equal(formatRouteLabel('BUS', ''), '버스');
  assert.equal(formatRouteLabel('SUBWAY', '2호선'), '지하철 2호선');
  assert.equal(formatRouteLabel('SUBWAY', '부산 2호선'), '지하철 2호선');
  assert.equal(formatRouteLabel('SUBWAY', '동해선'), '동해선');
  assert.equal(formatRouteLabel('TRAIN', 'KTX'), 'KTX');
  assert.equal(formatRouteLabel('TRAIN', '무궁화'), '무궁화');
  assert.equal(formatRouteLabel('AIRPLANE', ''), '비행기');
  assert.equal(formatRouteLabel('FERRY', ''), '여객선');
});

// ---------------------------------------------------------------------------
// 시각 파싱 / arriveBy 계산
// ---------------------------------------------------------------------------

test('한국어 도착 시각 표현 파싱', () => {
  assert.deepEqual(parseTimeExpression('14:30'), { hours: 14, minutes: 30, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('9:05'), { hours: 9, minutes: 5, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('오후 3시'), { hours: 15, minutes: 0, explicitPeriod: true });
  assert.deepEqual(parseTimeExpression('오전 9시'), { hours: 9, minutes: 0, explicitPeriod: true });
  assert.deepEqual(parseTimeExpression('3시 반'), { hours: 3, minutes: 30, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('15시 20분'), { hours: 15, minutes: 20, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('15시'), { hours: 15, minutes: 0, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('저녁 7시 30분'), { hours: 19, minutes: 30, explicitPeriod: true });
  assert.deepEqual(parseTimeExpression('밤 11시'), { hours: 23, minutes: 0, explicitPeriod: true });
  assert.deepEqual(parseTimeExpression('세 시 반'), { hours: 3, minutes: 30, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('열한 시'), { hours: 11, minutes: 0, explicitPeriod: false });
  assert.deepEqual(parseTimeExpression('정오'), { hours: 12, minutes: 0, explicitPeriod: true });
  assert.deepEqual(parseTimeExpression('자정'), { hours: 0, minutes: 0, explicitPeriod: true });
  assert.equal(parseTimeExpression('언젠가'), null);
  assert.equal(parseTimeExpression(''), null);
  assert.equal(parseTimeExpression(null), null);
});

test('한국어 시각 표기 (Asia/Seoul)', () => {
  assert.equal(formatKoreanTime(Date.UTC(2026, 11, 22, 6, 23)), '오후 3시 23분');
  assert.equal(formatKoreanTime(Date.UTC(2026, 11, 22, 7, 0)), '오후 4시');
  assert.equal(formatKoreanTime(Date.UTC(2026, 11, 21, 15, 5)), '오전 12시 5분');
  assert.equal(formatKoreanTime(Date.UTC(2026, 11, 22, 3, 0)), '오후 12시');
});

test('arriveBy: 권장 출발 시각 계산 (여유 5분 포함)', () => {
  const result = computeArriveBy('16:00', 1920, NOW);
  assert.equal(result.ok, true);
  assert.equal(result.isLate, false);
  assert.equal(result.minutesUntilDeparture, 63);
  assert.equal(result.targetMs, Date.UTC(2026, 11, 22, 7, 0));
  assert.equal(result.recommendedDepartureMs, Date.UTC(2026, 11, 22, 6, 23)); // 15:23 KST
  assert.equal(result.expectedArrivalMs, Date.UTC(2026, 11, 22, 6, 55)); // 15:55 KST
  assert.equal(
    buildArriveBySentence(result),
    '63분 뒤인 오후 3시 23분까지 출발하시면 오후 3시 55분쯤 도착합니다.',
  );
});

test('arriveBy: 오전/오후를 말하지 않은 3시는 지금 이후 시각으로 해석', () => {
  const result = computeArriveBy('3시', 1920, NOW); // 14:20 KST -> 15:00
  assert.equal(result.ok, true);
  assert.equal(result.targetMs, Date.UTC(2026, 11, 22, 6, 0)); // 15:00 KST
  assert.equal(result.isLate, false);
  assert.equal(
    buildArriveBySentence(result),
    '3분 뒤인 오후 2시 23분까지 출발하시면 오후 2시 55분쯤 도착합니다.',
  );
});

test('arriveBy: 이미 늦으면 지금 바로 출발 안내', () => {
  const late = computeArriveBy('2시', 1920, NOW); // 14:20 -> 오늘 14:00 (이미 지남)
  assert.equal(late.ok, true);
  assert.equal(late.isLate, true);
  assert.equal(
    buildArriveBySentence(late),
    '지금 바로 출발하셔야 합니다. 지금 출발하면 오후 2시 52분쯤 도착해서 오후 2시보다 약 52분 늦습니다.',
  );

  const tight = computeArriveBy('15:00', 1920, NOW_1425); // 14:25 -> 14:23 출발 권장 시각 지남
  assert.equal(tight.isLate, true);
  assert.equal(
    buildArriveBySentence(tight),
    '지금 바로 출발하세요. 지금 출발하면 오후 2시 57분쯤 도착합니다.',
  );
});

test('arriveBy: 알아듣지 못한 표현', () => {
  const result = computeArriveBy('언젠가', 1920, NOW);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unparsed');
  assert.match(buildArriveBySentence(result), /도착 희망 시각은 알아듣지 못했습니다/);
});

// ---------------------------------------------------------------------------
// 출발지 표현
// ---------------------------------------------------------------------------

test('현재 위치 표현 판별', () => {
  assert.equal(isCurrentLocationPhrase(undefined), true);
  assert.equal(isCurrentLocationPhrase(''), true);
  assert.equal(isCurrentLocationPhrase('현재 위치'), true);
  assert.equal(isCurrentLocationPhrase('내 위치'), true);
  assert.equal(isCurrentLocationPhrase('지금 위치'), true);
  assert.equal(isCurrentLocationPhrase('여기'), true);
  assert.equal(isCurrentLocationPhrase('여기서 출발'), true);
  assert.equal(isCurrentLocationPhrase('서면역'), false);
  assert.equal(isCurrentLocationPhrase('해운대역'), false);
  assert.equal(isCurrentLocationPhrase('서울역'), false);
});

// ---------------------------------------------------------------------------
// TMAP 파싱 / 문장 생성
// ---------------------------------------------------------------------------

test('parseItinerary: 응답 요약과 구간 파싱', () => {
  const itinerary = parseItinerary(TMAP_SAMPLE.metaData.plan.itineraries[0]);
  assert.equal(itinerary.totalTime, 1920);
  assert.equal(itinerary.totalMinutes, 32);
  assert.equal(itinerary.transferCount, 1);
  assert.equal(itinerary.fare, 1550);
  assert.equal(itinerary.legs.length, 4);
  assert.equal(itinerary.legs[1].label, '27번 버스');
  assert.equal(itinerary.legs[1].stationCount, 9);
  assert.equal(itinerary.legs[2].label, '지하철 2호선');
  assert.equal(itinerary.legs[2].stationCount, 6);
  assert.equal(parseItinerary(null), null);
});

test('buildLegsSentence: 도보·환승 포함 문장', () => {
  const itinerary = parseItinerary(TMAP_SAMPLE.metaData.plan.itineraries[0]);
  assert.equal(
    buildLegsSentence(itinerary.legs),
    '먼저 시민공원 정류장까지 도보로 약 3분 걸립니다. ' +
      '시민공원 정류장에서 27번 버스를 타고 경성대부경대역에서 내려 지하철 2호선으로 갈아타고 부산역에서 내립니다. ' +
      '내려서 목적지까지 도보로 약 2분 걸립니다.',
  );

  assert.equal(
    buildLegsSentence([
      { mode: 'BUS', label: '27번 버스', start: '시민공원 정류장', end: '부산역', sectionTime: 900 },
    ]),
    '시민공원 정류장에서 27번 버스를 타고 부산역에서 내립니다.',
  );
  assert.equal(buildLegsSentence([{ mode: 'WALK', sectionTime: 300 }]), '');
});

test('buildSpeech: 출발지 미지정 / 지정 문장', () => {
  const itinerary = parseItinerary(TMAP_SAMPLE.metaData.plan.itineraries[0]);

  const withoutOrigin = buildSpeech({
    origin: { name: null, specified: false },
    destination: { name: '부산역' },
    itinerary,
  });
  assert.equal(withoutOrigin, EXPECTED_SPEECH_NO_ORIGIN);

  const withOrigin = buildSpeech({
    origin: { name: '서면역', specified: true },
    destination: { name: '부산역' },
    itinerary,
  });
  assert.equal(withOrigin, EXPECTED_SPEECH_WITH_ORIGIN);
});

// ---------------------------------------------------------------------------
// 엔드포인트 통합 테스트 (fetch 모킹)
// ---------------------------------------------------------------------------

test('GET /: 현재 위치 기준 목적지 안내', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/plain; charset=utf-8/);
    assert.equal(await res.text(), EXPECTED_SPEECH_NO_ORIGIN);

    assert.equal(calls.kakao.length, 1);
    assert.equal(calls.kakao[0].query, '부산역');
    assert.equal(calls.kakao[0].url.searchParams.get('x'), '129.0632');
    assert.equal(calls.kakao[0].url.searchParams.get('y'), '35.1374');
    assert.equal(calls.kakao[0].headers.Authorization, 'KakaoAK test-kakao-key');

    assert.equal(calls.tmap.length, 1);
    assert.equal(calls.tmap[0].headers.appKey, 'test-tmap-key');
    assert.deepEqual(calls.tmap[0].body, {
      startX: '129.0632',
      startY: '35.1374',
      endX: '129.0414',
      endY: '35.1151',
      count: 1,
      lang: 0,
      format: 'json',
    });
  });
});

test('POST /: origin 장소명을 카카오 검색으로 좌표 변환 후 안내', async () => {
  await withMockFetch({}, async (calls) => {
    const res = await worker.fetch(
      new Request('https://worker.example/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: 35.1374, lng: 129.0632, origin: '서면역', dest: '부산역' }),
      }),
      ENV,
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), EXPECTED_SPEECH_WITH_ORIGIN);

    assert.deepEqual(
      calls.kakao.map((c) => c.query),
      ['서면역', '부산역'],
    );
    // 목적지 검색은 출발지(서면역) 좌표 기준
    assert.equal(calls.kakao[1].url.searchParams.get('x'), '129.0593');
    assert.equal(calls.kakao[1].url.searchParams.get('y'), '35.1575');

    assert.equal(calls.tmap[0].body.startX, '129.0593');
    assert.equal(calls.tmap[0].body.startY, '35.1575');
    assert.equal(calls.tmap[0].body.endX, '129.0414');
    assert.equal(calls.tmap[0].body.endY, '35.1151');
  });
});

test('POST /route + form-urlencoded + origin "현재 위치"는 현재 좌표 사용', async () => {
  await withMockFetch({}, async (calls) => {
    const form = new URLSearchParams({
      lat: '35.1374',
      lng: '129.0632',
      dest: '부산역',
      origin: '현재 위치',
    });
    const res = await worker.fetch(
      new Request('https://worker.example/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      }),
      ENV,
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), EXPECTED_SPEECH_NO_ORIGIN);
    assert.deepEqual(
      calls.kakao.map((c) => c.query),
      ['부산역'],
    );
    assert.equal(calls.tmap[0].body.startX, '129.0632');
    assert.equal(calls.tmap[0].body.startY, '35.1374');
  });
});

test('별칭 파라미터: startX/startY, from, q', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ startY: 35.1374, startX: 129.0632, from: '서면역', q: '부산역' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), EXPECTED_SPEECH_WITH_ORIGIN);
    assert.deepEqual(
      calls.kakao.map((c) => c.query),
      ['서면역', '부산역'],
    );
  });
});

test('origin 검색 실패 시 한국어 안내 문장', async () => {
  await withMockFetch({}, async (calls) => {
    const res = await worker.fetch(
      new Request(
        transitUrl({ lat: 35.1374, lng: 129.0632, origin: '없는출발지', dest: '부산역' }),
      ),
      ENV,
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(
      text,
      '출발지 "없는출발지"를 찾지 못했습니다. 다른 이름으로 다시 말해보세요.',
    );
    assert.equal(calls.kakao.length, 1);
    assert.equal(calls.tmap.length, 0);
  });
});

test('목적지 검색 실패 시 한국어 안내 문장', async () => {
  await withMockFetch({}, async (calls) => {
    const res = await worker.fetch(
      new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '없는곳' })),
      ENV,
    );
    assert.equal(res.status, 200);
    assert.equal(
      await res.text(),
      '목적지 "없는곳"을 찾지 못했습니다. 다른 이름으로 다시 말해보세요.',
    );
    assert.equal(calls.tmap.length, 0);
  });
});

test('현재 위치 좌표 없이 origin도 비어 있으면 안내', async () => {
  await withMockFetch({}, async () => {
    const res = await worker.fetch(new Request(transitUrl({ dest: '부산역' })), ENV);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /현재 위치를 알 수 없습니다/);
  });
});

test('목적지가 비어 있으면 안내', async () => {
  await withMockFetch({}, async () => {
    const res = await worker.fetch(new Request(transitUrl({ lat: 35.1374, lng: 129.0632 })), ENV);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /목적지를 말해주세요/);
  });
});

test('API 키 누락 안내', async () => {
  await withMockFetch({}, async () => {
    const res = await worker.fetch(
      new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역' })),
      {},
    );
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /API 키가 설정되지 않았습니다/);
    assert.match(text, /KAKAO_REST_API_KEY/);
    assert.match(text, /TMAP_APP_KEY/);
  });
});

test('format=json 응답 구조', async () => {
  await withMockFetch({}, async () => {
    const res = await worker.fetch(
      new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', format: 'json' })),
      ENV,
    );
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/json; charset=utf-8/);
    const payload = await res.json();
    assert.equal(payload.speech, EXPECTED_SPEECH_NO_ORIGIN);
    assert.deepEqual(payload.origin, {
      name: null,
      lat: 35.1374,
      lng: 129.0632,
      source: 'current',
      specified: false,
    });
    assert.deepEqual(payload.destination, { name: '부산역', lat: 35.1151, lng: 129.0414 });
    assert.equal(payload.summary.totalMinutes, 32);
    assert.equal(payload.summary.totalSeconds, 1920);
    assert.equal(payload.summary.transferCount, 1);
    assert.equal(payload.summary.fare, 1550);
    assert.equal(payload.summary.arriveBy, null);
    assert.equal(Array.isArray(payload.itinerary), true);
    assert.equal(payload.itinerary.length, 4);
    assert.equal(payload.itinerary[1].label, '27번 버스');
    assert.equal(payload.itinerary[1].stationCount, 9);
    assert.equal(payload.error, null);
  });
});

test('handleTransit: 출발지 지정 + arriveBy (JSON 요약 포함)', async () => {
  await withMockFetch({}, async () => {
    const result = await handleTransit(
      {
        lat: 35.1374,
        lng: 129.0632,
        origin: '서면역',
        dest: '부산역',
        arriveBy: '16:00',
        format: 'text',
      },
      ENV,
      NOW,
    );
    assert.equal(result.ok, true);
    assert.equal(
      result.speech,
      `${EXPECTED_SPEECH_WITH_ORIGIN} 63분 뒤인 오후 3시 23분까지 출발하시면 오후 3시 55분쯤 도착합니다.`,
    );
    assert.equal(result.origin.specified, true);
    assert.equal(result.origin.name, '서면역');
    assert.deepEqual(
      {
        requested: result.summary.arriveBy.requested,
        parsed: result.summary.arriveBy.parsed,
        targetTime: result.summary.arriveBy.targetTime,
        recommendedDeparture: result.summary.arriveBy.recommendedDeparture,
        expectedArrival: result.summary.arriveBy.expectedArrival,
        arrivalIfDepartNow: result.summary.arriveBy.arrivalIfDepartNow,
        minutesUntilDeparture: result.summary.arriveBy.minutesUntilDeparture,
        isLate: result.summary.arriveBy.isLate,
      },
      {
        requested: '16:00',
        parsed: true,
        targetTime: '2026-12-22T16:00:00+09:00',
        recommendedDeparture: '2026-12-22T15:23:00+09:00',
        expectedArrival: '2026-12-22T15:55:00+09:00',
        arrivalIfDepartNow: '2026-12-22T14:52:00+09:00',
        minutesUntilDeparture: 63,
        isLate: false,
      },
    );
  });
});

test('handleTransit: 못 알아듣는 arriveBy는 안내를 붙이고 나머지는 정상', async () => {
  await withMockFetch({}, async () => {
    const result = await handleTransit(
      { lat: 35.1374, lng: 129.0632, dest: '부산역', arriveBy: '언젠가' },
      ENV,
      NOW,
    );
    assert.equal(result.ok, true);
    assert.match(result.speech, /도착 희망 시각은 알아듣지 못했습니다/);
    assert.equal(result.summary.arriveBy.parsed, false);
    assert.equal(result.summary.arriveBy.reason, 'unparsed');
  });
});

test('TMAP 경로 없음 안내', async () => {
  await withMockFetch(
    { tmapResponse: { metaData: { plan: { itineraries: [] } } } },
    async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(
        await res.text(),
        '부산역까지 가는 대중교통 경로를 찾지 못했습니다. 가까운 역이나 정류장 이름으로 다시 말해보세요.',
      );
    },
  );
});

test('상위 API 오류도 시리가 읽는 한국어 문장으로 (TMAP 500)', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapStatus: 500 }, async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(
        await res.text(),
        '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.',
      );
    });
  });
});

test('상위 API 오류도 시리가 읽는 한국어 문장으로 (Kakao 401)', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ kakaoStatus: 401 }, async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '목적지 "부산역" 검색에 실패했습니다. 잠시 후 다시 시도해주세요.');
    });
  });
});

test('format=json 에러 응답에도 speech와 네 개 키가 들어간다', async () => {
  await withMockFetch({ kakaoStatus: 401 }, async () => {
    await withSilencedConsoleError(async () => {
      const res = await worker.fetch(
        new Request(
          transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', format: 'json' }),
        ),
        ENV,
      );
      assert.equal(res.status, 200);
      const payload = await res.json();
      assert.match(payload.speech, /검색에 실패했습니다/);
      assert.deepEqual(payload.origin, {
        name: null,
        lat: 35.1374,
        lng: 129.0632,
        source: 'current',
      });
      assert.equal(payload.destination, null);
      assert.equal(payload.summary, null);
      assert.equal(payload.itinerary, null);
      assert.equal(payload.error.code, 'destination_search_failed');
    });
  });
});

test('잘못된 JSON 본문 안내', async () => {
  await withMockFetch({}, async () => {
    const res = await worker.fetch(
      new Request('https://worker.example/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not-json',
      }),
      ENV,
    );
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'JSON 본문을 읽을 수 없습니다. 형식을 확인해주세요.');
  });
});

test('GET /health', async () => {
  const res = await worker.fetch(new Request('https://worker.example/health'), ENV);
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.service, 'siri-transit-ko');
  assert.deepEqual(payload.keys, { kakao: true, tmap: true });

  const resMissing = await worker.fetch(new Request('https://worker.example/health'), {});
  const payloadMissing = await resMissing.json();
  assert.deepEqual(payloadMissing.keys, { kakao: false, tmap: false });
});

test('알 수 없는 경로는 404', async () => {
  const res = await worker.fetch(new Request('https://worker.example/nope'), ENV);
  assert.equal(res.status, 404);
  const payload = await res.json();
  assert.equal(payload.error, 'not_found');
});

test('OPTIONS 프리플라이트', async () => {
  const res = await worker.fetch(
    new Request('https://worker.example/', { method: 'OPTIONS' }),
    ENV,
  );
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
