import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  ODSAY_REFERER,
  attachJosa,
  buildArriveBySentence,
  buildLegsSentence,
  buildSpeech,
  computeArriveBy,
  extractArriveByFromDest,
  extractModeFromDest,
  formatDistance,
  formatDurationMinutes,
  formatKoreanTime,
  formatRouteLabel,
  handleTransit,
  hasBatchim,
  isCurrentLocationPhrase,
  normalizeMode,
  parseItinerary,
  parseOdsayPath,
  parseOdsayResponse,
  parseOdsaySubPath,
  parseTimeExpression,
  parseTmapRoute,
  splitOriginFromDest,
  stripDestParticle,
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
  광안리: {
    place_name: '광안리',
    x: '129.1186',
    y: '35.153',
    road_address_name: '부산 수영구 광안동',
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

const TMAP_CAR_SAMPLE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [129.0414, 35.1151] },
      properties: { totalTime: 1440, totalDistance: 12300, totalFare: 18000 },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [] },
      properties: { index: 0, pointIndex: 0, sectionTime: 1440, distance: 12300 },
    },
  ],
};

const TMAP_WALK_SAMPLE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [129.0414, 35.1151] },
      properties: { totalTime: 1500, totalDistance: 1320, index: 0, pointIndex: 0 },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [] },
      properties: { index: 0, pointIndex: 0, sectionTime: 1500, distance: 1320 },
    },
  ],
};

const ODSAY_SAMPLE = {
  "result": {
    "searchType": 0,
    "outTrafficCheck": 0,
    "busCount": 10,
    "subwayCount": 0,
    "subwayBusCount": 5,
    "pointDistance": 6389,
    "startRadius": 700,
    "endRadius": 700,
    "path": [
      {
        "pathType": 2,
        "info": {
          "trafficDistance": 9368.0,
          "totalWalk": 262,
          "totalTime": 37,
          "payment": 1550,
          "busTransitCount": 1,
          "subwayTransitCount": 0,
          "firstStartStation": "용호사거리",
          "lastEndStation": "부산역",
          "totalStationCount": 21,
          "busStationCount": 21,
          "subwayStationCount": 0,
          "totalDistance": 9630.0,
          "totalWalkTime": -1,
          "checkIntervalTime": 100,
          "checkIntervalTimeOverYn": "N",
          "totalIntervalTime": 7
        },
        "subPath": [
          {
            "trafficType": 3,
            "distance": 98,
            "sectionTime": 1
          },
          {
            "trafficType": 2,
            "distance": 9368,
            "sectionTime": 34,
            "stationCount": 21,
            "lane": [
              {
                "busNo": "27",
                "type": 1,
                "busID": 71044,
                "busLocalBlID": "5200027000",
                "busCityCode": 7000,
                "busProviderCode": 11
              }
            ],
            "intervalTime": 7,
            "startName": "용호사거리",
            "endName": "부산역",
            "startID": 624680,
            "startStationCityCode": 7000,
            "startStationProviderCode": 11,
            "startLocalStationID": "181570304",
            "startArsID": "07137",
            "endID": 5013542,
            "endStationCityCode": 7000,
            "endStationProviderCode": 11,
            "endLocalStationID": "509960000",
            "endArsID": "03719",
            "passStopList": {
              "stations": [
                {
                  "index": 0,
                  "stationID": 624680,
                  "stationName": "용호사거리"
                },
                {
                  "index": 1,
                  "stationID": 624678,
                  "stationName": "이기대입구"
                },
                {
                  "index": 2,
                  "stationID": 624676,
                  "stationName": "용문중학교"
                },
                {
                  "index": 20,
                  "stationID": 5013541,
                  "stationName": "초량역.초량교차로"
                },
                {
                  "index": 21,
                  "stationID": 5013542,
                  "stationName": "부산역"
                }
              ]
            }
          },
          {
            "trafficType": 3,
            "distance": 164,
            "sectionTime": 2
          }
        ]
      },
      {
        "pathType": 3,
        "info": {
          "trafficDistance": 13580.0,
          "totalWalk": 571,
          "totalTime": 48,
          "payment": 1600,
          "busTransitCount": 1,
          "subwayTransitCount": 2,
          "firstStartStation": "용호사거리",
          "lastEndStation": "부산역",
          "totalStationCount": 21,
          "busStationCount": 10,
          "subwayStationCount": 11,
          "totalDistance": 14151.0,
          "totalWalkTime": -1,
          "checkIntervalTime": 100,
          "checkIntervalTimeOverYn": "N",
          "totalIntervalTime": 17
        },
        "subPath": [
          {
            "trafficType": 3,
            "distance": 321,
            "sectionTime": 5
          },
          {
            "trafficType": 2,
            "distance": 3680,
            "sectionTime": 17,
            "stationCount": 10,
            "lane": [
              {
                "busNo": "24",
                "type": 1,
                "busID": 71043,
                "busLocalBlID": "5200024000",
                "busCityCode": 7000,
                "busProviderCode": 11
              }
            ],
            "intervalTime": 5,
            "startName": "용호사거리",
            "endName": "남구청(못골역)",
            "startID": 626922,
            "startStationCityCode": 7000,
            "startStationProviderCode": 11,
            "startLocalStationID": "180800101",
            "startArsID": "07136",
            "endID": 626389,
            "endStationCityCode": 7000,
            "endStationProviderCode": 11,
            "endLocalStationID": "180220301",
            "endArsID": "07165",
            "passStopList": {
              "stations": [
                {
                  "index": 0,
                  "stationID": 626922,
                  "stationName": "용호사거리"
                },
                {
                  "index": 1,
                  "stationID": 624678,
                  "stationName": "이기대입구"
                },
                {
                  "index": 9,
                  "stationID": 623480,
                  "stationName": "못골시장"
                },
                {
                  "index": 10,
                  "stationID": 626389,
                  "stationName": "남구청(못골역)"
                }
              ]
            }
          },
          {
            "trafficType": 3,
            "distance": 37,
            "sectionTime": 1
          },
          {
            "trafficType": 1,
            "distance": 4400,
            "sectionTime": 10,
            "stationCount": 5,
            "lane": [
              {
                "name": "부산 2호선",
                "subwayCode": 72,
                "subwayCityCode": 7000
              }
            ],
            "intervalTime": 6,
            "startName": "못골",
            "endName": "서면",
            "way": "서면",
            "wayCode": 2,
            "door": "5-4",
            "startID": 70214,
            "endID": 70219,
            "passStopList": {
              "stations": [
                {
                  "index": 0,
                  "stationID": 70214,
                  "stationName": "못골"
                },
                {
                  "index": 1,
                  "stationID": 70215,
                  "stationName": "지게골"
                },
                {
                  "index": 4,
                  "stationID": 70218,
                  "stationName": "전포"
                },
                {
                  "index": 5,
                  "stationID": 70219,
                  "stationName": "서면"
                }
              ]
            }
          },
          {
            "trafficType": 3,
            "distance": 0,
            "sectionTime": 1
          },
          {
            "trafficType": 1,
            "distance": 5500,
            "sectionTime": 10,
            "stationCount": 6,
            "lane": [
              {
                "name": "부산 1호선",
                "subwayCode": 71,
                "subwayCityCode": 7000
              }
            ],
            "intervalTime": 6,
            "startName": "서면",
            "endName": "부산역",
            "way": "부산역",
            "wayCode": 1,
            "door": "null",
            "startID": 70119,
            "endID": 70113,
            "endExitNo": "6",
            "passStopList": {
              "stations": [
                {
                  "index": 0,
                  "stationID": 70119,
                  "stationName": "서면"
                },
                {
                  "index": 1,
                  "stationID": 70118,
                  "stationName": "범내골"
                },
                {
                  "index": 5,
                  "stationID": 70114,
                  "stationName": "초량"
                },
                {
                  "index": 6,
                  "stationID": 70113,
                  "stationName": "부산역"
                }
              ]
            }
          },
          {
            "trafficType": 3,
            "distance": 213,
            "sectionTime": 3
          }
        ]
      }
    ]
  }
};

const EXPECTED_TRANSIT_ONLY_SPEECH =
  '부산역까지 대중교통으로 약 32분 걸립니다. ' +
  '환승은 1회, 요금은 1,550원입니다. ' +
  '먼저 시민공원 정류장까지 도보로 약 3분 걸립니다. ' +
  '시민공원 정류장에서 27번 버스를 타고 경성대부경대역에서 내려 지하철 2호선으로 갈아타고 부산역에서 내립니다. ' +
  '내려서 목적지까지 도보로 약 2분 걸립니다.';

const EXPECTED_SPEECH_NO_ORIGIN = EXPECTED_TRANSIT_ONLY_SPEECH.replace(
  '약 32분 걸립니다.',
  '약 32분(택시로는 약 24분) 걸립니다.',
);

const EXPECTED_SPEECH_WITH_ORIGIN = EXPECTED_SPEECH_NO_ORIGIN.replace(
  '부산역까지 대중교통으로 약 32분(택시로는 약 24분) 걸립니다.',
  '서면역에서 부산역까지 대중교통으로 약 32분(택시로는 약 24분) 걸립니다.',
);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installMockFetch(options = {}) {
  const calls = { kakao: [], tmap: [], tmapCar: [], tmapWalk: [], odsay: [] };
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
    if (urlString === 'https://apis.openapi.sk.com/tmap/routes?version=1') {
      calls.tmapCar.push({ headers: init.headers || {}, body: JSON.parse(init.body) });
      if (options.tmapCarStatus && options.tmapCarStatus !== 200) {
        return jsonResponse({ error: 'error' }, options.tmapCarStatus);
      }
      return jsonResponse(options.tmapCarResponse ?? TMAP_CAR_SAMPLE);
    }
    if (urlString === 'https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1') {
      calls.tmapWalk.push({ headers: init.headers || {}, body: JSON.parse(init.body) });
      if (options.tmapWalkStatus && options.tmapWalkStatus !== 200) {
        return jsonResponse({ error: 'error' }, options.tmapWalkStatus);
      }
      return jsonResponse(options.tmapWalkResponse ?? TMAP_WALK_SAMPLE);
    }
    if (urlString.startsWith('https://api.odsay.com/v1/api/searchPubTransPathT')) {
      const url = new URL(urlString);
      calls.odsay.push({ url, headers: init.headers || {} });
      if (options.odsayStatus && options.odsayStatus !== 200) {
        return jsonResponse({ error: [{ code: '500', message: 'odsay error' }] }, options.odsayStatus);
      }
      return jsonResponse(options.odsayResponse ?? ODSAY_SAMPLE);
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
  assert.equal(isCurrentLocationPhrase('여기서'), true);
  assert.equal(isCurrentLocationPhrase('여기에서'), true);
  assert.equal(isCurrentLocationPhrase('여기서부터'), true);
  assert.equal(isCurrentLocationPhrase('현재 위치에서'), true);
  assert.equal(isCurrentLocationPhrase('서면역'), false);
  assert.equal(isCurrentLocationPhrase('해운대역'), false);
  assert.equal(isCurrentLocationPhrase('서울역'), false);
});

// ---------------------------------------------------------------------------
// 한 줄 자연어 분리 ("출발지에서 도착지", "도착지 3시까지")
// ---------------------------------------------------------------------------

test('dest 한 줄 분리: "출발지에서 도착지"', () => {
  assert.deepEqual(splitOriginFromDest('해운대역에서 서면역'), { origin: '해운대역', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest('부산역에서 광안리까지'), { origin: '부산역', dest: '광안리까지' });
  assert.deepEqual(splitOriginFromDest('현재 위치에서 서면역'), { origin: '현재 위치', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest('내 위치에서 서면역'), { origin: '내 위치', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest('여기에서 서면역'), { origin: '여기', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest('여기서 서면역'), { origin: '여기서', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest('부산 에서 서면'), { origin: '부산', dest: '서면' });
  // "에서" 뒤에 공백이 없거나 도착지가 없으면 나누지 않는다
  assert.deepEqual(splitOriginFromDest('부산역에서서면역'), { origin: '', dest: '부산역에서서면역' });
  assert.deepEqual(splitOriginFromDest('부산역에서'), { origin: '', dest: '부산역에서' });
  assert.deepEqual(splitOriginFromDest('서면역'), { origin: '', dest: '서면역' });
  assert.deepEqual(splitOriginFromDest(''), { origin: '', dest: '' });
});

test('dest 끝 조사 정리: 까지·으로·로·요', () => {
  assert.equal(stripDestParticle('광안리까지'), '광안리');
  assert.equal(stripDestParticle('광안리로'), '광안리');
  assert.equal(stripDestParticle('서면역으로'), '서면역');
  assert.equal(stripDestParticle('광안리까지요'), '광안리');
  assert.equal(stripDestParticle('광안리요'), '광안리');
  assert.equal(stripDestParticle('부산역'), '부산역');
  // 도로명처럼 "로"로 끝나는 지명은 건드리지 않는다
  assert.equal(stripDestParticle('중앙대로'), '중앙대로');
  assert.equal(stripDestParticle('수영로'), '수영로');
  assert.equal(stripDestParticle(''), '');
});

test('dest 한 줄 분리: 도착 시각("...까지")', () => {
  assert.deepEqual(extractArriveByFromDest('오후 3시까지 서면역'), { arriveBy: '오후 3시', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('서면역 3시까지'), { arriveBy: '3시', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('서면역 3시 반까지'), { arriveBy: '3시 반', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('서면역 오후 3시까지'), { arriveBy: '오후 3시', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('서면역 16:00까지'), { arriveBy: '16:00', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('정오까지 서면역'), { arriveBy: '정오', dest: '서면역' });
  assert.deepEqual(extractArriveByFromDest('해운대역에서 서면역 3시까지'), {
    arriveBy: '3시',
    dest: '해운대역에서 서면역',
  });
  assert.deepEqual(extractArriveByFromDest('밤 11시까지 서면역'), { arriveBy: '밤 11시', dest: '서면역' });
  // 지명 속 숫자·"까지" 목적지 조사·시각만 있는 문장은 시각으로 오인하지 않는다
  assert.deepEqual(extractArriveByFromDest('2호선 서면역'), { arriveBy: '', dest: '2호선 서면역' });
  assert.deepEqual(extractArriveByFromDest('2호선 서면역까지'), { arriveBy: '', dest: '2호선 서면역까지' });
  assert.deepEqual(extractArriveByFromDest('100번 버스까지'), { arriveBy: '', dest: '100번 버스까지' });
  assert.deepEqual(extractArriveByFromDest('부산역까지'), { arriveBy: '', dest: '부산역까지' });
  assert.deepEqual(extractArriveByFromDest('오후 3시까지'), { arriveBy: '', dest: '오후 3시까지' });
  assert.deepEqual(extractArriveByFromDest(''), { arriveBy: '', dest: '' });
});

// ---------------------------------------------------------------------------
// 이동 수단(mode) · 목적지 키워드 자동 감지
// ---------------------------------------------------------------------------

test('mode 파라미터 정규화', () => {
  assert.equal(normalizeMode(undefined), 'auto');
  assert.equal(normalizeMode(''), 'auto');
  assert.equal(normalizeMode('auto'), 'auto');
  assert.equal(normalizeMode('transit'), 'transit');
  assert.equal(normalizeMode('대중교통'), 'transit');
  assert.equal(normalizeMode('car'), 'car');
  assert.equal(normalizeMode('taxi'), 'car');
  assert.equal(normalizeMode('택시'), 'car');
  assert.equal(normalizeMode('walk'), 'walk');
  assert.equal(normalizeMode('도보'), 'walk');
  assert.equal(normalizeMode('all'), 'all');
  assert.equal(normalizeMode('알수없음'), 'auto');
});

test('dest 키워드로 도보·택시 모드 자동 감지 및 제거', () => {
  assert.deepEqual(extractModeFromDest('부산역 도보'), { mode: 'walk', keyword: '도보', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('부산역까지 걸어서'), { mode: 'walk', keyword: '걸어서', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('부산역까지 도보로'), { mode: 'walk', keyword: '도보로', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('부산역까지 택시'), { mode: 'car', keyword: '택시', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('서면역 차로'), { mode: 'car', keyword: '차로', dest: '서면역' });
  assert.deepEqual(extractModeFromDest('서면역까지 택시로'), { mode: 'car', keyword: '택시로', dest: '서면역' });
  assert.deepEqual(extractModeFromDest('걸어서 부산역'), { mode: 'walk', keyword: '걸어서', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('택시로 부산역'), { mode: 'car', keyword: '택시로', dest: '부산역' });
  assert.deepEqual(extractModeFromDest('부산역'), { mode: null, keyword: null, dest: '부산역' });
  assert.deepEqual(extractModeFromDest(''), { mode: null, keyword: null, dest: '' });
});

test('parseTmapRoute / 거리·시간 표기', () => {
  assert.deepEqual(parseTmapRoute(TMAP_WALK_SAMPLE), {
    totalTime: 1500,
    totalMinutes: 25,
    totalDistance: 1320,
    totalFare: 0,
  });
  const car = parseTmapRoute(TMAP_CAR_SAMPLE);
  assert.equal(car.totalTime, 1440);
  assert.equal(car.totalMinutes, 24);
  assert.equal(car.totalDistance, 12300);
  assert.equal(car.totalFare, 18000);
  // 첫 feature에 totalTime이 없어도 totalTime이 있는 feature를 찾아 읽는다
  assert.deepEqual(
    parseTmapRoute({
      features: [
        { properties: { index: 0 } },
        { properties: { totalTime: 600, totalDistance: 800 } },
      ],
    }),
    { totalTime: 600, totalMinutes: 10, totalDistance: 800, totalFare: 0 },
  );
  assert.equal(parseTmapRoute({ features: [] }), null);
  assert.equal(parseTmapRoute(null), null);

  assert.equal(formatDistance(12300), '12.3km');
  assert.equal(formatDistance(450), '450m');
  assert.equal(formatDistance(0), '');
  assert.equal(formatDurationMinutes(25), '25분');
  assert.equal(formatDurationMinutes(60), '1시간');
  assert.equal(formatDurationMinutes(75), '1시간 15분');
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
  assert.equal(withoutOrigin, EXPECTED_TRANSIT_ONLY_SPEECH);

  const withOrigin = buildSpeech({
    origin: { name: '서면역', specified: true },
    destination: { name: '부산역' },
    itinerary,
  });
  assert.equal(
    withOrigin,
    EXPECTED_TRANSIT_ONLY_SPEECH.replace(
      '부산역까지 대중교통으로 약 32분 걸립니다.',
      '서면역에서 부산역까지 대중교통으로 약 32분 걸립니다.',
    ),
  );

  const withComparison = buildSpeech({
    origin: { name: null, specified: false },
    destination: { name: '부산역' },
    itinerary,
    comparisons: { car: { totalMinutes: 24 } },
  });
  assert.equal(withComparison, EXPECTED_SPEECH_NO_ORIGIN);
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

// ---------------------------------------------------------------------------
// mode: 도보·택시·auto 키워드 통합 테스트
// ---------------------------------------------------------------------------

test('mode=walk: 보행자 API만 호출하고 도보 안내', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'walk' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '부산역까지 도보로 약 25분(약 1.3km) 걸립니다.');
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapCar.length, 0);
    assert.equal(calls.tmapWalk.length, 1);
    assert.equal(calls.tmapWalk[0].headers.appKey, 'test-tmap-key');
    assert.equal(calls.tmapWalk[0].body.startX, '129.0632');
    assert.equal(calls.tmapWalk[0].body.startY, '35.1374');
    assert.equal(calls.tmapWalk[0].body.endX, '129.0414');
    assert.equal(calls.tmapWalk[0].body.endY, '35.1151');
    assert.equal(calls.tmapWalk[0].body.reqCoordType, 'WGS84GEO');
    assert.equal(calls.tmapWalk[0].body.resCoordType, 'WGS84GEO');
    assert.equal(calls.tmapWalk[0].body.endName, '부산역');
  });
});

test('mode=car / taxi: 자동차 API만 호출하고 차·택시 안내', async () => {
  for (const mode of ['car', 'taxi']) {
    await withMockFetch({}, async (calls) => {
      const url = transitUrl({ lat: 35.1374, lng: 129.0632, origin: '서면역', dest: '부산역', mode });
      const res = await worker.fetch(new Request(url), ENV);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '서면역에서 부산역까지 차나 택시로 약 24분(약 12.3km) 걸립니다.');
      assert.equal(calls.tmap.length, 0);
      assert.equal(calls.tmapWalk.length, 0);
      assert.equal(calls.tmapCar.length, 1);
      assert.equal(calls.tmapCar[0].body.startX, '129.0593');
      assert.equal(calls.tmapCar[0].body.startY, '35.1575');
      assert.equal(calls.tmapCar[0].body.endX, '129.0414');
      assert.equal(calls.tmapCar[0].body.endY, '35.1151');
      assert.equal(calls.tmapCar[0].body.reqCoordType, 'WGS84GEO');
      assert.equal(calls.tmapCar[0].body.endName, '부산역');
    });
  }
});

test('auto: dest 끝 "도보"·"걸어서" 키워드 감지 → 도보 모드로 검색어에서 제거', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역까지 도보' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '부산역까지 도보로 약 25분(약 1.3km) 걸립니다.');
    assert.deepEqual(calls.kakao.map((c) => c.query), ['부산역']);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapCar.length, 0);
    assert.equal(calls.tmapWalk.length, 1);
  });
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '걸어서 부산역' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /^부산역까지 도보로 약 25분/);
    assert.deepEqual(calls.kakao.map((c) => c.query), ['부산역']);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapWalk.length, 1);
  });
});

test('auto: dest "택시"·"차로" 키워드 감지 → 차량 모드', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역까지 택시' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '부산역까지 차나 택시로 약 24분(약 12.3km) 걸립니다.');
    assert.deepEqual(calls.kakao.map((c) => c.query), ['부산역']);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapCar.length, 1);
    assert.equal(calls.tmapWalk.length, 0);
  });
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역 차로' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /^부산역까지 차나 택시로 약 24분/);
    assert.deepEqual(calls.kakao.map((c) => c.query), ['부산역']);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapCar.length, 1);
  });
});

test('mode=all: 대중교통 + 택시 + 도보 3가지 비교', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'all' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(
      text.startsWith('부산역까지 대중교통으로 약 32분(택시로는 약 24분, 도보로는 약 25분) 걸립니다. '),
      true,
    );
    assert.equal(calls.tmap.length, 1);
    assert.equal(calls.tmapCar.length, 1);
    assert.equal(calls.tmapWalk.length, 1);
  });
});

// ---------------------------------------------------------------------------
// 한 줄 자연어 분리 통합 테스트 (dest에 출발지·도착 시각이 섞여 들어온 경우)
// ---------------------------------------------------------------------------

test('dest "해운대역에서 서면역": 출발지·목적지 자동 분리 후 검색', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '해운대역에서 서면역', mode: 'transit' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.startsWith('해운대역에서 서면역까지 대중교통으로 약 32분 걸립니다.'), true);
    assert.deepEqual(calls.kakao.map((c) => c.query), ['해운대역', '서면역']);
    // 출발지(해운대역) 좌표가 TMAP start가 된다
    assert.equal(calls.tmap[0].body.startX, '129.1589');
    assert.equal(calls.tmap[0].body.startY, '35.1631');
    assert.equal(calls.tmap[0].body.endX, '129.0593');
    assert.equal(calls.tmap[0].body.endY, '35.1575');
    // 목적지 검색은 출발지(해운대역) 좌표 기준
    assert.equal(calls.kakao[1].url.searchParams.get('x'), '129.1589');
    assert.equal(calls.kakao[1].url.searchParams.get('y'), '35.1631');
  });
});

test('dest "부산역에서 광안리까지": 끝 조사 "까지" 정리 후 검색', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역에서 광안리까지', mode: 'transit' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal((await res.text()).startsWith('부산역에서 광안리까지 대중교통으로 약 32분 걸립니다.'), true);
    assert.deepEqual(calls.kakao.map((c) => c.query), ['부산역', '광안리']);
    assert.equal(calls.tmap[0].body.startX, '129.0414');
    assert.equal(calls.tmap[0].body.startY, '35.1151');
    assert.equal(calls.tmap[0].body.endX, '129.1186');
    assert.equal(calls.tmap[0].body.endY, '35.153');
  });
});

test('dest "현재 위치에서 서면역"·"여기서 서면역": 현재 GPS를 출발지로 사용', async () => {
  for (const dest of ['현재 위치에서 서면역', '내 위치에서 서면역', '여기에서 서면역', '여기서 서면역']) {
    await withMockFetch({}, async (calls) => {
      const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest, mode: 'transit' });
      const res = await worker.fetch(new Request(url), ENV);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.startsWith('서면역까지 대중교통으로 약 32분 걸립니다.'), true);
      assert.deepEqual(calls.kakao.map((c) => c.query), ['서면역']);
      assert.equal(calls.tmap[0].body.startX, '129.0632');
      assert.equal(calls.tmap[0].body.startY, '35.1374');
      assert.equal(calls.tmap[0].body.endX, '129.0593');
      assert.equal(calls.tmap[0].body.endY, '35.1575');
    });
  }
});

test('dest "해운대역에서 서면역까지 도보": 수단 키워드 + 출발지 분리 동시 처리', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '해운대역에서 서면역까지 도보' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '해운대역에서 서면역까지 도보로 약 25분(약 1.3km) 걸립니다.');
    assert.deepEqual(calls.kakao.map((c) => c.query), ['해운대역', '서면역']);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.tmapWalk.length, 1);
    assert.equal(calls.tmapWalk[0].body.startX, '129.1589');
    assert.equal(calls.tmapWalk[0].body.endX, '129.0593');
  });
});

test('dest "해운대역에서 서면역 3시까지": origin 분리 + arriveBy 분리', async () => {
  await withMockFetch({}, async (calls) => {
    const result = await handleTransit(
      { lat: 35.1374, lng: 129.0632, dest: '해운대역에서 서면역 3시까지', mode: 'transit' },
      ENV,
      NOW,
    );
    assert.equal(result.ok, true);
    assert.equal(result.origin.name, '해운대역');
    assert.equal(result.origin.source, 'search');
    assert.equal(result.origin.specified, true);
    assert.equal(result.destination.name, '서면역');
    assert.deepEqual(calls.kakao.map((c) => c.query), ['해운대역', '서면역']);
    assert.equal(result.summary.arriveBy.requested, '3시');
    assert.equal(result.summary.arriveBy.parsed, true);
    assert.equal(result.summary.arriveBy.targetTime, '2026-12-22T15:00:00+09:00');
    assert.equal(result.speech.startsWith('해운대역에서 서면역까지 대중교통으로 약 32분 걸립니다.'), true);
    assert.equal(
      result.speech.endsWith('3분 뒤인 오후 2시 23분까지 출발하시면 오후 2시 55분쯤 도착합니다.'),
      true,
    );
  });
});

test('dest "오후 3시까지 서면역": arriveBy 자동 분리', async () => {
  await withMockFetch({}, async (calls) => {
    const result = await handleTransit(
      { lat: 35.1374, lng: 129.0632, dest: '오후 3시까지 서면역', mode: 'transit' },
      ENV,
      NOW,
    );
    assert.equal(result.ok, true);
    assert.equal(result.destination.name, '서면역');
    assert.equal(result.origin.source, 'current');
    assert.deepEqual(calls.kakao.map((c) => c.query), ['서면역']);
    assert.equal(result.summary.arriveBy.requested, '오후 3시');
    assert.equal(result.summary.arriveBy.targetTime, '2026-12-22T15:00:00+09:00');
    assert.equal(
      result.speech.endsWith('3분 뒤인 오후 2시 23분까지 출발하시면 오후 2시 55분쯤 도착합니다.'),
      true,
    );
  });
});

test('origin 파라미터가 이미 있으면 dest의 "A에서 B"를 분리하지 않는다', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({
      lat: 35.1374,
      lng: 129.0632,
      origin: '서면역',
      dest: '해운대역에서 부산역',
      mode: 'transit',
    });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    assert.equal(
      await res.text(),
      '목적지 "해운대역에서 부산역"을 찾지 못했습니다. 다른 이름으로 다시 말해보세요.',
    );
    assert.deepEqual(calls.kakao.map((c) => c.query), ['서면역', '해운대역에서 부산역']);
  });
});

test('arriveBy 파라미터가 이미 있으면 dest의 시각 표현을 건드리지 않는다', async () => {
  await withMockFetch({}, async (calls) => {
    const result = await handleTransit(
      {
        lat: 35.1374,
        lng: 129.0632,
        dest: '오후 3시까지 서면역',
        arriveBy: '16:00',
        mode: 'transit',
      },
      ENV,
      NOW,
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, 'destination_not_found');
    // 시각 분리를 하지 않고 dest 전체가 검색어로 나간다
    assert.deepEqual(calls.kakao.map((c) => c.query), ['오후 3시까지 서면역']);
    assert.equal(calls.tmap.length, 0);
  });
});

test('auto: 자동차 API가 실패해도 대중교통 안내는 정상', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapCarStatus: 500 }, async () => {
      const result = await handleTransit(
        { lat: 35.1374, lng: 129.0632, dest: '부산역' },
        ENV,
        NOW,
      );
      assert.equal(result.ok, true);
      assert.equal(result.speech, EXPECTED_TRANSIT_ONLY_SPEECH);
      assert.equal(result.routes.car, undefined);
      assert.equal(result.summary.totalMinutes, 32);
    });
  });
});

test('mode=walk + arriveBy: 도보 소요시간 기준 권장 출발 시각', async () => {
  await withMockFetch({}, async () => {
    const result = await handleTransit(
      { lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'walk', arriveBy: '16:00' },
      ENV,
      NOW,
    );
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'walk');
    assert.equal(
      result.speech,
      '부산역까지 도보로 약 25분(약 1.3km) 걸립니다. ' +
        '70분 뒤인 오후 3시 30분까지 출발하시면 오후 3시 55분쯤 도착합니다.',
    );
    assert.equal(result.summary.arriveBy.recommendedDeparture, '2026-12-22T15:30:00+09:00');
    assert.equal(result.summary.arriveBy.isLate, false);
  });
});

test('mode=car + arriveBy: 차량 소요시간 기준 권장 출발 시각', async () => {
  await withMockFetch({}, async () => {
    const result = await handleTransit(
      { lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'car', arriveBy: '16:00' },
      ENV,
      NOW,
    );
    assert.equal(result.mode, 'car');
    assert.equal(
      result.speech,
      '부산역까지 차나 택시로 약 24분(약 12.3km) 걸립니다. ' +
        '71분 뒤인 오후 3시 31분까지 출발하시면 오후 3시 55분쯤 도착합니다.',
    );
    assert.equal(result.summary.arriveBy.recommendedDeparture, '2026-12-22T15:31:00+09:00');
  });
});

test('format=json: mode=walk 응답 구조', async () => {
  await withMockFetch({}, async () => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'walk', format: 'json' });
    const res = await worker.fetch(new Request(url), ENV);
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.equal(payload.mode, 'walk');
    assert.equal(payload.requestedMode, 'walk');
    assert.equal(payload.speech, '부산역까지 도보로 약 25분(약 1.3km) 걸립니다.');
    assert.equal(payload.summary.mode, 'walk');
    assert.equal(payload.summary.totalMinutes, 25);
    assert.equal(payload.summary.totalSeconds, 1500);
    assert.equal(payload.summary.distanceMeters, 1320);
    assert.equal(payload.summary.distanceText, '1.3km');
    assert.equal(payload.routes.walk.totalMinutes, 25);
    assert.equal(payload.itinerary, null);
    assert.equal(payload.error, null);
  });
});

test('format=json: auto는 mode "transit+car"와 routes에 두 수단 요약', async () => {
  await withMockFetch({}, async () => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', format: 'json' });
    const res = await worker.fetch(new Request(url), ENV);
    const payload = await res.json();
    assert.equal(payload.mode, 'transit+car');
    assert.equal(payload.requestedMode, 'auto');
    assert.equal(payload.routes.transit.totalMinutes, 32);
    assert.equal(payload.routes.car.totalMinutes, 24);
    assert.equal(payload.routes.car.distanceMeters, 12300);
    assert.equal(payload.summary.mode, 'transit');
    assert.equal(payload.itinerary.length, 4);
  });
});

test('format=json: mode=car 응답 구조', async () => {
  await withMockFetch({}, async () => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'taxi', format: 'json' });
    const res = await worker.fetch(new Request(url), ENV);
    const payload = await res.json();
    assert.equal(payload.mode, 'car');
    assert.equal(payload.requestedMode, 'car');
    assert.equal(payload.speech, '부산역까지 차나 택시로 약 24분(약 12.3km) 걸립니다.');
    assert.equal(payload.summary.mode, 'car');
    assert.equal(payload.summary.totalMinutes, 24);
    assert.equal(payload.summary.distanceText, '12.3km');
    assert.equal(payload.routes.car.totalSeconds, 1440);
    assert.equal(payload.itinerary, null);
  });
});

test('mode=walk 실패 시 한국어 안내 (보행자 API 500)', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapWalkStatus: 500 }, async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'walk' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '도보 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
    });
  });
});

test('mode=walk 경로 없음 안내', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapWalkResponse: { type: 'FeatureCollection', features: [] } }, async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'walk' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '부산역까지 가는 도보 경로를 찾지 못했습니다.');
    });
  });
});

test('mode=car 실패 시 한국어 안내 (자동차 API 500)', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapCarStatus: 500 }, async () => {
      const res = await worker.fetch(
        new Request(transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'car' })),
        ENV,
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '차량 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
    });
  });
});

// ---------------------------------------------------------------------------
// ODsay fallback 테스트 (TMAP 대중교통 한도 초과·장애 시)
// ---------------------------------------------------------------------------

const ENV_WITH_ODSAY = { ...ENV, ODSAY_API_KEY: 'test-odsay-key' };

const EXPECTED_ODSAY_BUS_SPEECH =
  '부산역까지 대중교통으로 약 37분 걸립니다. ' +
  '환승 없이 요금은 1,550원입니다. ' +
  '먼저 용호사거리까지 도보로 약 1분 걸립니다. ' +
  '용호사거리에서 27번 버스를 타고 부산역에서 내립니다. ' +
  '내려서 목적지까지 도보로 약 2분 걸립니다.';

const EXPECTED_ODSAY_SUBWAY_BUS_SPEECH =
  '부산역까지 대중교통으로 약 48분 걸립니다. ' +
  '환승은 2회, 요금은 1,600원입니다. ' +
  '먼저 용호사거리까지 도보로 약 5분 걸립니다. ' +
  '용호사거리에서 24번 버스를 타고 남구청(못골역)에서 내려 못골에서 지하철 2호선으로 갈아타고 ' +
  '서면에서 내려 지하철 1호선으로 갈아타고 부산역에서 내립니다. ' +
  '내려서 목적지까지 도보로 약 3분 걸립니다.';

test('parseOdsayPath: ODsay 경로를 TMAP과 같은 형태로 파싱', () => {
  const busItinerary = parseOdsayPath(ODSAY_SAMPLE.result.path[0]);
  assert.equal(busItinerary.source, 'odsay');
  assert.equal(busItinerary.totalMinutes, 37);
  assert.equal(busItinerary.totalTime, 2220);
  assert.equal(busItinerary.transferCount, 0);
  assert.equal(busItinerary.fare, 1550);
  assert.equal(busItinerary.legs.length, 3);
  assert.equal(busItinerary.legs[0].mode, 'WALK');
  assert.equal(busItinerary.legs[0].sectionTime, 60);
  assert.equal(busItinerary.legs[1].mode, 'BUS');
  assert.equal(busItinerary.legs[1].label, '27번 버스');
  assert.equal(busItinerary.legs[1].start, '용호사거리');
  assert.equal(busItinerary.legs[1].end, '부산역');
  assert.equal(busItinerary.legs[1].sectionTime, 34 * 60);
  assert.equal(busItinerary.legs[1].stationCount, 5);
  assert.deepEqual(busItinerary.legs[1].stations, [
    '용호사거리',
    '이기대입구',
    '용문중학교',
    '초량역.초량교차로',
    '부산역',
  ]);

  const subwayItinerary = parseOdsayPath(ODSAY_SAMPLE.result.path[1]);
  assert.equal(subwayItinerary.totalMinutes, 48);
  assert.equal(subwayItinerary.transferCount, 2);
  assert.equal(subwayItinerary.fare, 1600);
  const subwayLegs = subwayItinerary.legs.filter((leg) => leg.mode === 'SUBWAY');
  assert.deepEqual(subwayLegs.map((leg) => leg.label), ['지하철 2호선', '지하철 1호선']);
  assert.equal(subwayLegs[0].start, '못골');
  assert.equal(subwayLegs[0].end, '서면');

  assert.equal(parseOdsayPath(null), null);
  assert.equal(parseOdsayPath({ info: { totalTime: 0 } }), null);
  assert.equal(parseOdsaySubPath(null), null);
  assert.equal(parseOdsayResponse({ result: { path: [] } }), null);
  assert.equal(parseOdsayResponse({ error: [{ code: '500' }] }), null);
});

test('TMAP 한도 초과(403/429)·장애(500) 시 ODsay 자동 fallback으로 한국어 안내', async () => {
  for (const status of [403, 429, 500]) {
    await withSilencedConsoleError(async () => {
      await withMockFetch({ tmapStatus: status }, async (calls) => {
        const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
        const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
        assert.equal(res.status, 200);
        assert.equal(await res.text(), EXPECTED_ODSAY_BUS_SPEECH);
        assert.equal(calls.tmap.length, 1); // TMAP 먼저 호출하고
        assert.equal(calls.odsay.length, 1); // 실패하자 ODsay로 재시도
        const odsay = calls.odsay[0];
        assert.equal(odsay.url.searchParams.get('SX'), '129.0632');
        assert.equal(odsay.url.searchParams.get('SY'), '35.1374');
        assert.equal(odsay.url.searchParams.get('EX'), '129.0414');
        assert.equal(odsay.url.searchParams.get('EY'), '35.1151');
        assert.equal(odsay.url.searchParams.get('apiKey'), 'test-odsay-key');
        assert.equal(odsay.headers.Referer, ODSAY_REFERER);
        assert.equal(odsay.headers.Origin, 'https://siri-transit-ko.smpckitchen-worker.workers.dev');
      });
    });
  }
});

test('ODsay fallback: 버스+지하철 2회 환승 경로 문장', async () => {
  await withSilencedConsoleError(async () => {
    const subwayOnly = {
      result: { ...ODSAY_SAMPLE.result, path: [ODSAY_SAMPLE.result.path[1]] },
    };
    await withMockFetch({ tmapStatus: 429, odsayResponse: subwayOnly }, async (calls) => {
      const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
      const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), EXPECTED_ODSAY_SUBWAY_BUS_SPEECH);
      assert.equal(calls.odsay.length, 1);
    });
  });
});

test('ODSAY_API_KEY 없으면 TMAP 실패 시 기존 오류 안내 그대로', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapStatus: 403 }, async (calls) => {
      const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
      const res = await worker.fetch(new Request(url), ENV);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      assert.equal(calls.odsay.length, 0);
    });
  });
});

test('TMAP 성공 시에는 ODsay를 호출하지 않는다', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
    const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), EXPECTED_TRANSIT_ONLY_SPEECH);
    assert.equal(calls.tmap.length, 1);
    assert.equal(calls.odsay.length, 0);
  });
});

test('TMAP 경로 없음 → ODsay fallback으로 안내', async () => {
  await withSilencedConsoleError(async () => {
    const emptyTmap = { metaData: { plan: { itineraries: [] } } };
    await withMockFetch({ tmapResponse: emptyTmap }, async (calls) => {
      const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
      const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), EXPECTED_ODSAY_BUS_SPEECH);
      assert.equal(calls.tmap.length, 1);
      assert.equal(calls.odsay.length, 1);
    });
  });
});

test('TMAP 실패 + auto: ODsay 대중교통 안내에 택시 비교를 붙인다', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapStatus: 403 }, async () => {
      const result = await handleTransit(
        { lat: 35.1374, lng: 129.0632, dest: '부산역' },
        ENV_WITH_ODSAY,
        NOW,
      );
      assert.equal(result.ok, true);
      assert.equal(result.mode, 'transit+car');
      assert.equal(
        result.speech,
        EXPECTED_ODSAY_BUS_SPEECH.replace('약 37분 걸립니다.', '약 37분(택시로는 약 24분) 걸립니다.'),
      );
      assert.equal(result.summary.source, 'odsay');
      assert.equal(result.summary.totalMinutes, 37);
      assert.equal(result.routes.transit.source, 'odsay');
      assert.equal(result.routes.car.totalMinutes, 24);
    });
  });
});

test('ODsay fallback + arriveBy: ODsay 소요시간 기준 권장 출발 시각', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapStatus: 403 }, async () => {
      const result = await handleTransit(
        { lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit', arriveBy: '16:00' },
        ENV_WITH_ODSAY,
        NOW,
      );
      assert.equal(result.ok, true);
      assert.equal(
        result.speech,
        EXPECTED_ODSAY_BUS_SPEECH +
          ' 58분 뒤인 오후 3시 18분까지 출발하시면 오후 3시 55분쯤 도착합니다.',
      );
      assert.equal(result.summary.arriveBy.recommendedDeparture, '2026-12-22T15:18:00+09:00');
      assert.equal(result.summary.arriveBy.isLate, false);
    });
  });
});

test('ODsay도 실패하면 TMAP 오류 안내로 돌아간다', async () => {
  await withSilencedConsoleError(async () => {
    const url = transitUrl({ lat: 35.1374, lng: 129.0632, dest: '부산역', mode: 'transit' });
    await withMockFetch({ tmapStatus: 403, odsayStatus: 500 }, async (calls) => {
      const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
      assert.equal(await res.text(), '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      assert.equal(calls.odsay.length, 1);
    });
    await withMockFetch(
      { tmapStatus: 403, odsayResponse: { error: [{ code: '500', message: '[ApiKeyAuthFailed]' }] } },
      async () => {
        const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
        assert.equal(await res.text(), '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      },
    );
    await withMockFetch({ tmapStatus: 403, odsayResponse: { result: {} } }, async () => {
      const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
      assert.equal(await res.text(), '대중교통 경로를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
    });
  });
});

test('forceOdsay=1: TMAP 대중교통 호출 없이 ODsay로 바로 조회', async () => {
  await withMockFetch({}, async (calls) => {
    const url = transitUrl({
      lat: 35.1374,
      lng: 129.0632,
      dest: '부산역',
      mode: 'transit',
      forceOdsay: '1',
    });
    const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), EXPECTED_ODSAY_BUS_SPEECH);
    assert.equal(calls.tmap.length, 0);
    assert.equal(calls.odsay.length, 1);
  });
});

test('format=json: 자동 fallback 응답은 summary.source가 "odsay"', async () => {
  await withSilencedConsoleError(async () => {
    await withMockFetch({ tmapStatus: 403 }, async () => {
      const url = transitUrl({
        lat: 35.1374,
        lng: 129.0632,
        dest: '부산역',
        mode: 'transit',
        format: 'json',
      });
      const res = await worker.fetch(new Request(url), ENV_WITH_ODSAY);
      assert.equal(res.status, 200);
      const payload = await res.json();
      assert.equal(payload.mode, 'transit');
      assert.equal(payload.summary.source, 'odsay');
      assert.equal(payload.summary.totalMinutes, 37);
      assert.equal(payload.itinerary.length, 3);
      assert.equal(payload.itinerary[1].label, '27번 버스');
      assert.equal(payload.error, null);
    });
  });
});

// ---------------------------------------------------------------------------
// 엔드포인트 통합 테스트 (fetch 모킹) — 기존 체크 계속
// ---------------------------------------------------------------------------

test('GET /health', async () => {
  const res = await worker.fetch(new Request('https://worker.example/health'), ENV);
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.service, 'siri-transit-ko');
  assert.deepEqual(payload.keys, { kakao: true, tmap: true, odsay: false });

  const resMissing = await worker.fetch(new Request('https://worker.example/health'), {});
  const payloadMissing = await resMissing.json();
  assert.deepEqual(payloadMissing.keys, { kakao: false, tmap: false, odsay: false });

  const resOdsay = await worker.fetch(new Request('https://worker.example/health'), ENV_WITH_ODSAY);
  const payloadOdsay = await resOdsay.json();
  assert.deepEqual(payloadOdsay.keys, { kakao: true, tmap: true, odsay: true });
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
