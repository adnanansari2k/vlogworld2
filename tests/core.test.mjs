import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  FILTER_OPTIONS,
  normalizeDateMs,
  formatDateShort,
  formatDuration,
  getThumbnailUrls,
  formatSeriesTitle,
  normalizeWeatherTag,
  normalizeLandscapeTag,
  matchesSearch,
  matchesExpFilters,
  sortVideos,
  computeRideStats,
  hasMeaningfulStats,
  parseUrlState,
  buildUrlSearch,
  formatTimestamp,
  computeProgressPct,
  shouldSaveProgress
} from '../src/utils/videoFilters.js';

import adminAuthHandler, {
  signAdminToken,
  verifyAdminToken
} from '../netlify/functions/admin-auth.mjs';

import youtubeSyncHandler from '../netlify/functions/youtube-sync.mjs';

const makeJsonReq = (url, body, headers = {}, method = 'POST') =>
  new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });

const snapshotEnv = () => ({
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY
});

const restoreEnv = (snap) => {
  for (const [k, v] of Object.entries(snap)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

describe('videoFilters utilities', () => {
  it('exports FILTER_OPTIONS with expected sections and sort modes', () => {
    assert.deepEqual(FILTER_OPTIONS.SEASONS, ['Spring', 'Summer', 'Autumn', 'Winter']);
    assert.deepEqual(FILTER_OPTIONS.DIFFICULTY, ['Easy', 'Moderate', 'Hard']);
    assert.ok(FILTER_OPTIONS.LANDSCAPE.includes('Mountain'));
    assert.ok(FILTER_OPTIONS.WEATHER.includes('Sunny'));
    assert.deepEqual(
      FILTER_OPTIONS.SORT_OPTIONS.map((o) => o.value),
      ['newest', 'oldest', 'shortest', 'longest', 'order']
    );
  });

  it('normalizes dates from ISO strings, timestamps, numbers, and Firestore-like objects', () => {
    const isoMs = Date.parse('2026-01-15T00:00:00Z');
    assert.equal(normalizeDateMs('2026-01-15'), isoMs);
    assert.equal(normalizeDateMs('2026-01-15T12:30:00Z'), Date.parse('2026-01-15T12:30:00Z'));
    assert.equal(normalizeDateMs(isoMs), isoMs);
    assert.equal(normalizeDateMs(Math.floor(isoMs / 1000)), isoMs);
    assert.equal(normalizeDateMs(String(isoMs)), isoMs);
    assert.equal(normalizeDateMs(new Date(isoMs)), isoMs);
    assert.equal(normalizeDateMs({ toMillis: () => isoMs }), isoMs);
    assert.equal(normalizeDateMs({ seconds: Math.floor(isoMs / 1000), nanoseconds: 0 }), isoMs);
    assert.equal(normalizeDateMs(null), 0);
    assert.equal(normalizeDateMs(undefined), 0);
    assert.equal(normalizeDateMs(''), 0);
    assert.equal(normalizeDateMs('not-a-date'), 0);
  });

  it('formats short dates in UTC and durations cleanly', () => {
    assert.equal(formatDateShort('2026-01-15'), 'Jan 15, 2026');
    assert.equal(formatDateShort(''), '');
    assert.equal(formatDateShort(null), '');

    assert.equal(formatDuration(18), '18m');
    assert.equal(formatDuration(60), '1h');
    assert.equal(formatDuration(72), '1h 12m');
    assert.equal(formatDuration(0), '');
    assert.equal(formatDuration(-5), '');
    assert.equal(formatDuration(NaN), '');
  });

  it('builds thumbnail URLs with sddefault/hqdefault/mqdefault fallback chain', () => {
    assert.deepEqual(getThumbnailUrls('abc123'), {
      primary: 'https://img.youtube.com/vi/abc123/sddefault.jpg',
      fallback: 'https://img.youtube.com/vi/abc123/hqdefault.jpg',
      legacy: 'https://img.youtube.com/vi/abc123/mqdefault.jpg'
    });
    assert.deepEqual(getThumbnailUrls(''), { primary: '', fallback: '', legacy: '' });
  });

  it('prefers series_info.name when formatting series titles', () => {
    const videos = [
      { series_id: 'pamir_loop', series_info: { name: 'Pamir Highway Loop 2026', order: 1 } }
    ];
    assert.equal(formatSeriesTitle('pamir_loop', videos), 'Pamir Highway Loop 2026');
    assert.equal(formatSeriesTitle('central_asia_ride', []), 'Central Asia Ride');
    assert.equal(formatSeriesTitle('', videos), '');
  });

  it('matches multi-token search across video metadata', () => {
    const v = {
      title: 'Crossing the Pamir Highway',
      creator: 'Moto Nomad',
      location: { city: 'Khorog', country: 'Tajikistan' },
      series_id: 'pamir_2026',
      series_info: { name: 'Roof of the World' },
      description: 'High altitude gravel pass above 4000m',
      facts: ['Fuel is scarce after Murghab'],
      experience: { season: 'summer', landscape: ['mountain'], weather: ['wind'] }
    };
    assert.equal(matchesSearch(v, ''), true);
    assert.equal(matchesSearch(v, 'pamir tajikistan'), true);
    assert.equal(matchesSearch(v, 'murghab nomad'), true);
    assert.equal(matchesSearch(v, 'roof gravel'), true);
    assert.equal(matchesSearch(v, 'pamir beach'), false);
  });

  it('normalizes weather/landscape vocab and filters experience fields accurately', () => {
    assert.equal(normalizeWeatherTag('clear'), normalizeWeatherTag('Sunny'));
    assert.equal(normalizeWeatherTag('wind'), normalizeWeatherTag('Windy'));
    assert.equal(normalizeWeatherTag('mist'), normalizeWeatherTag('Fog'));
    assert.equal(normalizeWeatherTag('cold'), normalizeWeatherTag('Fog'));

    assert.equal(normalizeLandscapeTag('plateau'), normalizeLandscapeTag('Mountain'));
    assert.equal(normalizeLandscapeTag('canyon'), normalizeLandscapeTag('Desert'));
    assert.equal(normalizeLandscapeTag('road'), normalizeLandscapeTag('Highway'));

    const videos = [
      {
        id: 'easy',
        experience: {
          season: 'spring',
          difficulty_score: 2,
          landscape: ['road', 'city'],
          weather: ['clear']
        }
      },
      {
        id: 'mod',
        experience: {
          season: 'autumn',
          difficulty_score: 5,
          landscape: ['canyon', 'plateau'],
          weather: ['mist', 'wind']
        }
      },
      {
        id: 'hard',
        experience: {
          season: 'winter',
          difficulty_score: 9,
          landscape: ['national_park'],
          weather: ['snow', 'cold']
        }
      },
      {
        id: 'nodiff',
        experience: { season: 'summer', landscape: [], weather: [] }
      }
    ];

    // Season
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { season: 'autumn' })).map((v) => v.id),
      ['mod']
    );

    // Difficulty score buckets (1-3 Easy, 4-6 Moderate, 7-10 Hard)
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { difficulty: 'Easy' })).map((v) => v.id),
      ['easy']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { difficulty: 'Moderate' })).map((v) => v.id),
      ['mod']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { difficulty: 'Hard' })).map((v) => v.id),
      ['hard']
    );

    // Landscape aliases (national_park matches BOTH Mountain and Forest)
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { landscape: ['Mountain'] })).map((v) => v.id),
      ['mod', 'hard']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { landscape: ['Forest'] })).map((v) => v.id),
      ['hard']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { landscape: ['Desert'] })).map((v) => v.id),
      ['mod']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { landscape: ['Highway'] })).map((v) => v.id),
      ['easy']
    );

    // Weather aliases
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { weather: ['Sunny'] })).map((v) => v.id),
      ['easy']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { weather: ['Fog'] })).map((v) => v.id),
      ['mod', 'hard']
    );
    assert.deepEqual(
      videos.filter((v) => matchesExpFilters(v, { weather: ['Windy'] })).map((v) => v.id),
      ['mod']
    );
  });

  it('sorts videos accurately across all 5 modes without mutating input', () => {
    const input = [
      { id: 'a', title: 'A', date_added: '2025-05-01', duration_min: 30, series_id: 's1', series_info: { order: 3 } },
      { id: 'b', title: 'B', date_added: '2026-01-10', duration_min: 12, series_id: 's1', series_info: { order: 1 } },
      { id: 'c', title: 'C', date_added: '', duration_min: 0, series_id: 's1', series_info: { order: 2 } },
      { id: 'd', title: 'D', date_added: '2025-11-20T08:00:00Z', duration_min: 55, series_id: 's1', series_info: { order: 4 } }
    ];
    const snapshot = input.map((x) => x.id);

    assert.deepEqual(sortVideos(input, 'newest').map((v) => v.id), ['b', 'd', 'a', 'c']);
    assert.deepEqual(sortVideos(input, 'oldest').map((v) => v.id), ['a', 'd', 'b', 'c']);
    assert.deepEqual(sortVideos(input, 'shortest').map((v) => v.id), ['b', 'a', 'd', 'c']);
    assert.deepEqual(sortVideos(input, 'longest').map((v) => v.id), ['d', 'a', 'b', 'c']);
    assert.deepEqual(sortVideos(input, 'order', true).map((v) => v.id), ['b', 'c', 'a', 'd']);
    assert.deepEqual(sortVideos(input, '', true).map((v) => v.id), ['b', 'c', 'a', 'd']);
    assert.deepEqual(input.map((x) => x.id), snapshot);
  });

  it('computes ride stats and detects meaningful vs empty stats', () => {
    const series = [
      {
        id: '1',
        youtube_id: 'y1',
        series_id: 'silk_road',
        series_info: { order: 1, name: 'Silk Road' },
        location: { city: 'Almaty', country: 'Kazakhstan' },
        distance_km: 200,
        elevation: { max_m: 1200 }
      },
      {
        id: '2',
        youtube_id: 'y2',
        series_id: 'silk_road',
        series_info: { order: 2, name: 'Silk Road' },
        location: { city: 'Bishkek', country: 'Kyrgyzstan' },
        distance_km: 250,
        elevation: { max_m: 3400 }
      }
    ];

    const stats = computeRideStats(series[1], series);
    assert.equal(stats.episodeKm, 250);
    assert.equal(stats.seriesTotalKm, 450);
    assert.equal(stats.seriesSoFarKm, 450);
    assert.equal(stats.maxElevation, 3400);
    assert.equal(stats.episodeOrder, 2);
    assert.equal(stats.seriesCount, 2);
    assert.equal(stats.progressPct, 100);
    assert.deepEqual(stats.countries, ['Kazakhstan', 'Kyrgyzstan']);
    assert.equal(hasMeaningfulStats(series[1], stats), true);

    const bare = { id: '3', youtube_id: 'y3', distance_km: 0, elevation: { max_m: 0 } };
    const bareStats = computeRideStats(bare, [bare]);
    assert.equal(hasMeaningfulStats(bare, bareStats), false);
  });

  it('round-trips URL query state and omits default values', () => {
    assert.equal(
      buildUrlSearch({ v: '', series: '', q: '', tab: 'all', creator: '', country: '', sort: 'newest' }),
      ''
    );

    const state = {
      v: 'dQw4w9WgXcQ',
      series: 'pamir_2026',
      q: 'mountain pass',
      tab: 'series',
      creator: 'Moto Nomad',
      country: 'Tajikistan',
      sort: 'order'
    };
    const search = buildUrlSearch(state);
    assert.deepEqual(parseUrlState(search), state);

    assert.equal(parseUrlState('?tab=bookmarked').tab, 'saved');
    assert.equal(parseUrlState('?tab=watched').tab, 'history');
    assert.equal(parseUrlState('?tab=invalid&sort=bogus').tab, 'all');
    assert.equal(parseUrlState('?tab=invalid&sort=bogus').sort, '');
  });
});

describe('admin-auth Netlify function', () => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = snapshotEnv();
    process.env.ADMIN_PASSWORD = 'super-secret-password';
    process.env.YOUTUBE_API_KEY = 'yt-test-key';
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    restoreEnv(savedEnv);
  });

  it('signs and verifies HMAC bearer tokens', () => {
    const token = signAdminToken('my-secret');
    assert.equal(verifyAdminToken(`Bearer ${token}`, 'my-secret'), true);
    assert.equal(verifyAdminToken(`Bearer ${token}`, 'wrong-secret'), false);
    assert.equal(verifyAdminToken('Bearer malformed', 'my-secret'), false);
    assert.equal(verifyAdminToken('', 'my-secret'), false);
  });

  it('handles login success, wrong password, missing password, and missing env', async () => {
    const okRes = await adminAuthHandler(
      makeJsonReq('https://example.test/api/admin-auth', { password: 'super-secret-password' })
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.ok, true);
    assert.ok(okData.token);
    assert.deepEqual(okData.features, { youtubeApi: true, geminiAi: false });

    const wrongRes = await adminAuthHandler(
      makeJsonReq('https://example.test/api/admin-auth', { password: 'nope' })
    );
    assert.equal(wrongRes.status, 401);

    const emptyRes = await adminAuthHandler(
      makeJsonReq('https://example.test/api/admin-auth', {})
    );
    assert.equal(emptyRes.status, 400);

    delete process.env.ADMIN_PASSWORD;
    const noEnvRes = await adminAuthHandler(
      makeJsonReq('https://example.test/api/admin-auth', { password: 'x' })
    );
    assert.equal(noEnvRes.status, 503);
  });

  it('returns refreshed server features on action: verify', async () => {
    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    process.env.GEMINI_API_KEY = 'gem-test-key';

    const okRes = await adminAuthHandler(
      makeJsonReq(
        'https://example.test/api/admin-auth',
        { action: 'verify' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.ok, true);
    assert.deepEqual(okData.features, { youtubeApi: true, geminiAi: true });

    const badRes = await adminAuthHandler(
      makeJsonReq(
        'https://example.test/api/admin-auth',
        { action: 'verify' },
        { Authorization: 'Bearer invalid.token' }
      )
    );
    assert.equal(badRes.status, 401);
  });
});

describe('youtube-sync Netlify function', () => {
  let savedEnv;
  let originalFetch;

  beforeEach(() => {
    savedEnv = snapshotEnv();
    originalFetch = globalThis.fetch;
    process.env.ADMIN_PASSWORD = 'sync-secret';
    process.env.YOUTUBE_API_KEY = 'yt-test-key';
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  });

  it('enforces auth and env checks (503/401)', async () => {
    const badAuth = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL123456789012' },
        { Authorization: 'Bearer bad.token' }
      )
    );
    assert.equal(badAuth.status, 401);

    delete process.env.ADMIN_PASSWORD;
    const noAdmin = await youtubeSyncHandler(
      makeJsonReq('https://example.test/api/youtube-sync', { url: 'PL123456789012' })
    );
    assert.equal(noAdmin.status, 503);
  });

  it('syncs without Gemini, skips Nominatim by default, and saves description + series_info.name', async () => {
    const fetchCalls = [];
    const longDesc = `  Epic 470 km ride across high passes.\n\n\n${'A'.repeat(1800)}  `;

    globalThis.fetch = async (urlLike) => {
      const urlStr = String(urlLike);
      fetchCalls.push(urlStr);

      if (urlStr.includes('/youtube/v3/playlists')) {
        return Response.json({
          items: [
            {
              id: 'PL123456789012',
              snippet: { title: 'Himalaya Moto Tour', channelTitle: 'Ride Far' }
            }
          ]
        });
      }
      if (urlStr.includes('/youtube/v3/playlistItems')) {
        return Response.json({
          items: [
            {
              snippet: {
                title: 'Leh to Manali | India Ep 1',
                description: longDesc,
                channelTitle: 'Ride Far',
                position: 0,
                resourceId: { videoId: 'vid001' }
              },
              contentDetails: {
                videoId: 'vid001',
                videoPublishedAt: '2026-02-01T10:00:00Z'
              }
            }
          ]
        });
      }
      if (urlStr.includes('/youtube/v3/videos')) {
        return Response.json({
          items: [{ id: 'vid001', contentDetails: { duration: 'PT24M15S' } }]
        });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    const res = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'https://www.youtube.com/playlist?list=PL123456789012' },
        { Authorization: `Bearer ${token}` }
      )
    );

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.extractionMode, 'smart-parser');
    assert.equal(data.geocodedCount, 0);
    assert.equal(data.videos.length, 1);

    const draft = data.videos[0];
    assert.equal(draft.youtube_id, 'vid001');
    assert.equal(draft.duration_min, 24);
    assert.equal(draft.location.city, 'Manali');
    assert.equal(draft.location.country, 'India');
    assert.equal(draft.location.lat, null);
    assert.equal(draft.location.lng, null);
    assert.equal(draft.route_start_name, 'Leh');
    assert.equal(draft.distance_km, 470);
    assert.deepEqual(draft.series_info, { order: 1, name: 'Himalaya Moto Tour' });
    assert.equal(draft.description.length, 1500);
    assert.ok(draft.description.startsWith('Epic 470 km ride across high passes.'));
    assert.ok(!fetchCalls.some((u) => u.includes('nominatim.openstreetmap.org')));
  });

  it('populates fallback series_info.name and supports opt-in geocode: true + action: geocode', async () => {
    const fetchCalls = [];
    globalThis.fetch = async (urlLike) => {
      const urlStr = String(urlLike);
      fetchCalls.push(urlStr);

      if (urlStr.includes('/youtube/v3/playlists')) {
        return Response.json({
          items: [{ id: 'PL999999999999', snippet: { title: '', channelTitle: 'Nomad' } }]
        });
      }
      if (urlStr.includes('/youtube/v3/playlistItems')) {
        return Response.json({
          items: [
            {
              snippet: {
                title: 'Riding in Almaty, Kazakhstan',
                description: 'Steppe road adventure',
                position: 0,
                resourceId: { videoId: 'vid002' }
              },
              contentDetails: { videoId: 'vid002', videoPublishedAt: '2026-03-01T00:00:00Z' }
            }
          ]
        });
      }
      if (urlStr.includes('/youtube/v3/videos')) {
        return Response.json({
          items: [{ id: 'vid002', contentDetails: { duration: 'PT15M' } }]
        });
      }
      if (urlStr.includes('nominatim.openstreetmap.org')) {
        return Response.json([
          {
            lat: '43.23895',
            lon: '76.88971',
            name: 'Almaty',
            address: { city: 'Almaty', country: 'Kazakhstan' }
          }
        ]);
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    const res = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL999999999999', seriesId: 'kazakh_steppe_2026', geocode: true },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.geocodedCount, 1);
    assert.deepEqual(data.videos[0].series_info, { order: 1, name: 'Kazakh Steppe 2026' });
    assert.equal(data.videos[0].location.lat, 43.23895);
    assert.equal(data.videos[0].location.lng, 76.88971);
    assert.ok(fetchCalls.some((u) => u.includes('nominatim.openstreetmap.org')));

    // Backward-compatible action: 'geocode'
    const geoRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { action: 'geocode', query: 'Almaty, Kazakhstan' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(geoRes.status, 200);
    const geoData = await geoRes.json();
    assert.equal(geoData.ok, true);
    assert.equal(geoData.result.city, 'Almaty');
  });

  it('rejects malformed /user/ encoding and untrusted hostnames with 400', async () => {
    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    let fetchCalled = false;
    globalThis.fetch = async () => {
      fetchCalled = true;
      throw new Error('fetch should not be called');
    };

    const badUserRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'https://www.youtube.com/user/%E0%A4%A' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(badUserRes.status, 400);

    const evilHostRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'https://evil.example/?list=PL123456789012' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(evilHostRes.status, 400);
    assert.equal(fetchCalled, false);
  });

  it('strips capitalized From prefix, keeps surrogate pairs intact, and parses PT0S / P1DT2H', async () => {
    // 1499 ASCII chars + emoji (2 UTF-16 code units) => index 1499 would split surrogate pair without guard
    const emojiDesc = `${'B'.repeat(1499)}\u{1F3CD}\uFE0F trailing text`;

    globalThis.fetch = async (urlLike) => {
      const urlStr = String(urlLike);
      if (urlStr.includes('/youtube/v3/playlists')) {
        return Response.json({
          items: [{ id: 'PL888888888888', snippet: { title: 'Caucasus Ride', channelTitle: 'Nomad' } }]
        });
      }
      if (urlStr.includes('/youtube/v3/playlistItems')) {
        return Response.json({
          items: [
            {
              snippet: {
                title: 'From Tbilisi to Batumi | Georgia 380km',
                description: emojiDesc,
                position: 0,
                resourceId: { videoId: 'vid003' }
              },
              contentDetails: { videoId: 'vid003', videoPublishedAt: '2026-04-01T00:00:00Z' }
            },
            {
              snippet: {
                title: 'Zero duration clip',
                description: '',
                position: 1,
                resourceId: { videoId: 'vid004' }
              },
              contentDetails: { videoId: 'vid004', videoPublishedAt: '2026-04-02T00:00:00Z' }
            }
          ]
        });
      }
      if (urlStr.includes('/youtube/v3/videos')) {
        return Response.json({
          items: [
            { id: 'vid003', contentDetails: { duration: 'P1DT2H' } },
            { id: 'vid004', contentDetails: { duration: 'PT0S' } }
          ]
        });
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`);
    };

    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    const res = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL888888888888' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    const first = data.videos[0];
    const second = data.videos[1];

    assert.equal(first.route_start_name, 'Tbilisi');
    assert.equal(first.location.city, 'Batumi');
    assert.equal(first.location.country, 'Georgia');
    assert.equal(first.duration_min, 1560);
    assert.equal(second.duration_min, 0);

    const lastCode = first.description.charCodeAt(first.description.length - 1);
    assert.equal(lastCode >= 0xD800 && lastCode <= 0xDBFF, false);
    assert.equal(first.description.length, 1499);
  });

  it('does not cache null on Nominatim 429 and returns clean JSON 502 on network error', async () => {
    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    let nomCalls = 0;

    globalThis.fetch = async (urlLike) => {
      if (String(urlLike).includes('nominatim.openstreetmap.org')) {
        nomCalls++;
        if (nomCalls === 1) {
          return new Response('Rate limited', { status: 429 });
        }
        if (nomCalls === 2) {
          return Response.json([
            {
              lat: '41.71514',
              lon: '44.82710',
              name: 'Tbilisi',
              address: { city: 'Tbilisi', country: 'Georgia' }
            }
          ]);
        }
        throw new TypeError('fetch failed');
      }
      throw new Error(`Unexpected fetch URL: ${urlLike}`);
    };

    const firstRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { action: 'geocode', query: 'Tbilisi Retry Test' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(firstRes.status, 404);
    assert.equal(nomCalls, 1);

    const secondRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { action: 'geocode', query: 'Tbilisi Retry Test' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(secondRes.status, 200);
    assert.equal(nomCalls, 2);
    const secondData = await secondRes.json();
    assert.equal(secondData.result.city, 'Tbilisi');

    const errRes = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { action: 'geocode', query: 'Network Error Test Place' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(errRes.status, 502);
    const errData = await errRes.json();
    assert.equal(errData.ok, false);
    assert.ok(errData.error);
  });
});

describe('R2 regression checks (auth & videoFilters edge cases)', () => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = snapshotEnv();
  });

  afterEach(() => {
    restoreEnv(savedEnv);
  });

  it('requires strict Bearer prefix in verifyAdminToken and returns 405 for GET even without ADMIN_PASSWORD', async () => {
    const token = signAdminToken('my-secret');
    assert.equal(verifyAdminToken(token, 'my-secret'), false);
    assert.equal(verifyAdminToken(`Bearer ${token}`, 'my-secret'), true);

    delete process.env.ADMIN_PASSWORD;
    const getRes = await adminAuthHandler(
      new Request('https://example.test/api/admin-auth', { method: 'GET' })
    );
    assert.equal(getRes.status, 405);
  });

  it('guards invalid leap dates, short numeric year strings, throwing toMillis, and fractional durations', () => {
    assert.equal(normalizeDateMs('2023-02-29'), 0);
    assert.equal(normalizeDateMs('2026'), 0);
    assert.equal(
      normalizeDateMs({
        toMillis: () => {
          throw new Error('boom');
        }
      }),
      0
    );
    assert.equal(formatDuration(0.4), '');
    assert.equal(formatDuration(0.6), '1m');
  });

  it('handles fractional difficulty scores and oldest sort ties without NaN', () => {
    const vids = [
      { id: 'f_easy', title: 'EasyFrac', date_added: '2026-01-01', experience: { difficulty_score: 3.5 } },
      { id: 'f_mod', title: 'ModFrac', date_added: '2026-01-01', experience: { difficulty_score: 6.5 } },
      { id: 'f_over', title: 'OverTen', date_added: '2026-01-01', experience: { difficulty_score: 11 } }
    ];

    assert.deepEqual(
      vids.filter((v) => matchesExpFilters(v, { difficulty: 'Easy' })).map((v) => v.id),
      ['f_easy']
    );
    assert.deepEqual(
      vids.filter((v) => matchesExpFilters(v, { difficulty: 'Moderate' })).map((v) => v.id),
      ['f_mod']
    );
    assert.deepEqual(
      vids.filter((v) => matchesExpFilters(v, { difficulty: 'Hard' })).map((v) => v.id),
      []
    );

    const tiedOldest = sortVideos(
      [
        { id: 'z', title: 'Zebra', date_added: '2026-01-01' },
        { id: 'a', title: 'Alpha', date_added: '2026-01-01' },
        { id: 'o', title: 'Ordered', date_added: '2026-01-01', series_info: { order: 2 } }
      ],
      'oldest'
    );
    assert.deepEqual(
      tiedOldest.map((v) => v.id),
      ['o', 'a', 'z']
    );
  });
});

describe('Playback progress and YouTube Sync pagination', () => {
  let savedEnv;
  let originalFetch;

  beforeEach(() => {
    savedEnv = snapshotEnv();
    originalFetch = globalThis.fetch;
    process.env.ADMIN_PASSWORD = 'sync-secret';
    process.env.YOUTUBE_API_KEY = 'yt-test-key';
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    restoreEnv(savedEnv);
  });

  it('formats timestamps, computes progress percentage, and applies save thresholds', () => {
    assert.equal(formatTimestamp(0), '0:00');
    assert.equal(formatTimestamp(65), '1:05');
    assert.equal(formatTimestamp(754), '12:34');
    assert.equal(formatTimestamp(3661), '1:01:01');
    assert.equal(formatTimestamp(-10), '0:00');

    assert.equal(computeProgressPct(0, 600), 0);
    assert.equal(computeProgressPct(150, 600), 25);
    assert.equal(computeProgressPct(650, 600), 100);
    assert.equal(computeProgressPct(120, 0), 0);

    assert.equal(shouldSaveProgress(3, 600), false);
    assert.equal(shouldSaveProgress(5, 600), true);
    assert.equal(shouldSaveProgress(575, 600), false); // >= 95%
    assert.equal(shouldSaveProgress(586, 600), false); // last 15s
    assert.equal(shouldSaveProgress(30, 0), true); // unknown duration fallback
  });

  it('returns nextPageToken/hasMore/totalResults without skipping unread page items on deleted videos', async () => {
    const token = signAdminToken(process.env.ADMIN_PASSWORD);
    const seenTokens = [];

    globalThis.fetch = async (urlLike) => {
      const url = new URL(String(urlLike));
      if (url.pathname.includes('/youtube/v3/playlists')) {
        return Response.json({
          items: [{ id: 'PL_PAGINATE_1234', snippet: { title: 'Long Tour', channelTitle: 'Moto Co' } }]
        });
      }
      if (url.pathname.includes('/youtube/v3/playlistItems')) {
        const pt = url.searchParams.get('pageToken') || '';
        seenTokens.push(pt);
        if (pt === '') {
          return Response.json({
            pageInfo: { totalResults: 102 },
            nextPageToken: 'PAGE_2_TOKEN',
            items: [
              {
                snippet: { title: 'Ep 1', description: '', position: 0, resourceId: { videoId: 'v1' } },
                contentDetails: { videoId: 'v1', videoPublishedAt: '2026-01-01T00:00:00Z' }
              },
              {
                snippet: { title: 'Deleted video', description: '', position: 1, resourceId: { videoId: 'del1' } },
                contentDetails: { videoId: 'del1' }
              }
            ]
          });
        }
        if (pt === 'PAGE_2_TOKEN') {
          return Response.json({
            pageInfo: { totalResults: 102 },
            items: [
              {
                snippet: { title: 'Ep 51', description: '', position: 50, resourceId: { videoId: 'v51' } },
                contentDetails: { videoId: 'v51', videoPublishedAt: '2026-02-01T00:00:00Z' }
              }
            ]
          });
        }
      }
      if (url.pathname.includes('/youtube/v3/videos')) {
        const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
        return Response.json({
          items: ids.map((id) => ({ id, contentDetails: { duration: 'PT10M0S' } }))
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    // Batch 1 (maxVideos: 50) stops cleanly at page boundary despite a deleted video inside page 1
    const res1 = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL_PAGINATE_1234', maxVideos: 50 },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.videos.length, 1);
    assert.equal(data1.videos[0].youtube_id, 'v1');
    assert.equal(data1.videos[0].series_info.order, 1);
    assert.equal(data1.nextPageToken, 'PAGE_2_TOKEN');
    assert.equal(data1.hasMore, true);
    assert.equal(data1.totalResults, 102);

    // Batch 2 resumes directly from PAGE_2_TOKEN and keeps exact playlistPosition (51)
    const res2 = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL_PAGINATE_1234', maxVideos: 50, pageToken: data1.nextPageToken },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.videos.length, 1);
    assert.equal(data2.videos[0].youtube_id, 'v51');
    assert.equal(data2.videos[0].series_info.order, 51);
    assert.equal(data2.hasMore, false);
    assert.equal(data2.nextPageToken, '');
    assert.deepEqual(seenTokens, ['', 'PAGE_2_TOKEN']);

    // maxVideos: 'all' fetches both pages automatically in one call
    const resAll = await youtubeSyncHandler(
      makeJsonReq(
        'https://example.test/api/youtube-sync',
        { url: 'PL_PAGINATE_1234', maxVideos: 'all' },
        { Authorization: `Bearer ${token}` }
      )
    );
    assert.equal(resAll.status, 200);
    const dataAll = await resAll.json();
    assert.deepEqual(
      dataAll.videos.map((v) => v.youtube_id),
      ['v1', 'v51']
    );
    assert.equal(dataAll.hasMore, false);
  });
});

