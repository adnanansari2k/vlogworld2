import { verifyAdminToken } from './admin-auth.mjs';

const KNOWN_COUNTRIES = [
  'Afghanistan', 'Albania', 'Algeria', 'Argentina', 'Armenia', 'Australia',
  'Austria', 'Azerbaijan', 'Bahrain', 'Bangladesh', 'Belarus', 'Belgium',
  'Bhutan', 'Bolivia', 'Bosnia', 'Brazil', 'Bulgaria', 'Cambodia', 'Canada',
  'Chile', 'China', 'Colombia', 'Croatia', 'Cyprus', 'Czechia', 'Denmark',
  'Ecuador', 'Egypt', 'Estonia', 'Ethiopia', 'Finland', 'France', 'Georgia',
  'Germany', 'Greece', 'Hungary', 'Iceland', 'India', 'Indonesia', 'Iran',
  'Iraq', 'Ireland', 'Israel', 'Italy', 'Japan', 'Jordan', 'Kazakhstan',
  'Kenya', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lithuania',
  'Malaysia', 'Mexico', 'Mongolia', 'Montenegro', 'Morocco', 'Myanmar',
  'Namibia', 'Nepal', 'Netherlands', 'New Zealand', 'Norway', 'Oman',
  'Pakistan', 'Palestine', 'Peru', 'Philippines', 'Poland', 'Portugal',
  'Qatar', 'Romania', 'Russia', 'Saudi Arabia', 'Serbia', 'Singapore',
  'Slovakia', 'Slovenia', 'South Africa', 'South Korea', 'Spain', 'Sri Lanka',
  'Sweden', 'Switzerland', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania',
  'Thailand', 'Tunisia', 'Turkey', 'Türkiye', 'Turkmenistan', 'Ukraine',
  'United Arab Emirates', 'UAE', 'United Kingdom', 'UK', 'United States',
  'USA', 'Uzbekistan', 'Vietnam', 'Yemen'
];

const COUNTRY_ALIASES = {
  'UAE': 'United Arab Emirates',
  'UK': 'United Kingdom',
  'USA': 'United States',
  'Türkiye': 'Turkey',
  'Bosnia': 'Bosnia and Herzegovina'
};

const NOISE_WORDS_RE = /\b(ep(?:isode)?\.?\s*\d+|part\.?\s*\d+|day\.?\s*\d+|vlog\.?\s*\d*|motovlog|moto\s*vlog|ride|riding|motorcycle|motorbike|bike|tour|trip|journey|travel|adventure|4k|hd|uhd|raw|full|official|highlight|highlights|finale|intro|season\s*\d+|s\d+e\d+|shorts?)\b/gi;

const slugify = (str) =>
  String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be'
]);

const parseIsoDurationMin = (iso) => {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return 0;
  const d = Number(match[1] || 0);
  const h = Number(match[2] || 0);
  const m = Number(match[3] || 0);
  const s = Number(match[4] || 0);
  const total = d * 1440 + h * 60 + m + s / 60;
  if (total <= 0) return 0;
  return Math.max(1, Math.round(total));
};

const parseYouTubeInput = (raw) => {
  const input = String(raw || '').trim();
  if (!input) return null;

  // Raw playlist ID
  if (/^(PL|UU|FL|OL)[A-Za-z0-9_-]{10,}$/.test(input)) {
    return { type: 'playlist', id: input };
  }
  // Raw channel ID
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(input)) {
    return { type: 'channelId', id: input };
  }
  // Raw handle
  if (/^@[A-Za-z0-9._-]+$/.test(input)) {
    return { type: 'handle', value: input.slice(1) };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(input.startsWith('http') ? input : `https://${input}`);
  } catch {
    return null;
  }

  if (!ALLOWED_YT_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    return null;
  }

  const listParam = parsedUrl.searchParams.get('list');
  if (listParam) {
    return { type: 'playlist', id: listParam };
  }

  const path = parsedUrl.pathname;
  const channelMatch = path.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
  if (channelMatch) return { type: 'channelId', id: channelMatch[1] };

  const handleMatch = path.match(/\/@([A-Za-z0-9._-]+)/);
  if (handleMatch) return { type: 'handle', value: handleMatch[1] };

  const userMatch = path.match(/\/(?:user|c)\/([^/?#]+)/);
  if (userMatch) {
    try {
      return { type: 'username', value: decodeURIComponent(userMatch[1]) };
    } catch {
      return null;
    }
  }

  return null;
};

const ytFetch = async (endpoint, params, apiKey) => {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
  Object.entries({ ...params, key: apiKey }).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  });
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `YouTube API HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
};

const resolvePlaylistInfo = async (target, apiKey) => {
  if (target.type === 'playlist') {
    const data = await ytFetch('playlists', { part: 'snippet', id: target.id }, apiKey);
    const pl = data.items?.[0];
    if (!pl) throw new Error('Playlist not found or is private.');
    return {
      playlistId: pl.id,
      title: pl.snippet?.title || '',
      channelTitle: pl.snippet?.channelTitle || ''
    };
  }

  let channel;
  if (target.type === 'channelId') {
    const data = await ytFetch('channels', { part: 'snippet,contentDetails', id: target.id }, apiKey);
    channel = data.items?.[0];
  } else if (target.type === 'handle') {
    const data = await ytFetch('channels', { part: 'snippet,contentDetails', forHandle: target.value }, apiKey);
    channel = data.items?.[0];
  } else if (target.type === 'username') {
    const data = await ytFetch('channels', { part: 'snippet,contentDetails', forUsername: target.value }, apiKey);
    channel = data.items?.[0];
    if (!channel) {
      const search = await ytFetch('search', { part: 'snippet', type: 'channel', q: target.value, maxResults: 1 }, apiKey);
      const foundId = search.items?.[0]?.id?.channelId;
      if (foundId) {
        const chData = await ytFetch('channels', { part: 'snippet,contentDetails', id: foundId }, apiKey);
        channel = chData.items?.[0];
      }
    }
  }

  if (!channel) throw new Error('Channel not found. Try pasting the channel @handle or playlist URL.');
  const uploadsId = channel.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsId) throw new Error('Could not find uploads playlist for this channel.');

  return {
    playlistId: uploadsId,
    title: `${channel.snippet?.title || 'Channel'} Uploads`,
    channelTitle: channel.snippet?.title || ''
  };
};

const fetchPlaylistVideos = async (playlistId, maxVideos, apiKey, startPageToken = '') => {
  const requested = String(maxVideos || '').trim().toLowerCase();
  const limit = requested === 'all'
    ? 200
    : Math.min(Math.max(Number(maxVideos) || 25, 1), 200);
  const singlePageMode = limit <= 50;
  const rawItems = [];
  let pageToken = String(startPageToken || '').trim();
  let totalResults = 0;

  while (rawItems.length < limit) {
    const reqSize = singlePageMode ? limit : 50;
    const page = await ytFetch(
      'playlistItems',
      {
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: reqSize,
        pageToken
      },
      apiKey
    );

    if (typeof page.pageInfo?.totalResults === 'number') {
      totalResults = page.pageInfo.totalResults;
    }

    const items = page.items || [];
    for (const item of items) {
      const vid = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
      const title = item.snippet?.title || '';
      if (!vid || title === 'Deleted video' || title === 'Private video') continue;
      rawItems.push({
        youtube_id: vid,
        title,
        description: item.snippet?.description || '',
        channelTitle: item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle || '',
        publishedAt: item.contentDetails?.videoPublishedAt || item.snippet?.publishedAt || '',
        playlistPosition: (item.snippet?.position ?? rawItems.length) + 1
      });
    }

    pageToken = page.nextPageToken || '';
    if (!pageToken || items.length === 0) break;

    // For <= 50 requests, stop after one API page that yielded usable items so nextPageToken
    // stays aligned with YouTube's exact page boundary (zero skipped or duplicated videos).
    if (singlePageMode && rawItems.length > 0) break;
  }

  // Enrich with duration from videos endpoint (chunks of 50)
  const durationMap = {};
  for (let i = 0; i < rawItems.length; i += 50) {
    const ids = rawItems.slice(i, i + 50).map((v) => v.youtube_id).join(',');
    const details = await ytFetch('videos', { part: 'contentDetails', id: ids }, apiKey);
    for (const d of details.items || []) {
      durationMap[d.id] = parseIsoDurationMin(d.contentDetails?.duration);
    }
  }

  return {
    videos: rawItems.map((v) => ({
      ...v,
      duration_min: durationMap[v.youtube_id] || 0
    })),
    nextPageToken: pageToken,
    hasMore: Boolean(pageToken),
    totalResults
  };
};

const cleanPlace = (raw) => {
  if (!raw) return '';
  return raw
    .replace(NOISE_WORDS_RE, '')
    .replace(/[#@()[\]{}|!?"]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-:–—,\s]+|[-:–—,\s]+$/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ');
};

const findCountry = (text) => {
  const haystack = String(text || '');
  for (const name of KNOWN_COUNTRIES) {
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(haystack)) {
      return COUNTRY_ALIASES[name] || name;
    }
  }
  return '';
};

const smartParseVideo = (video) => {
  const title = video.title || '';
  const descHead = (video.description || '').slice(0, 400);
  const country = findCountry(`${title} ${descHead}`);

  let fromCity = '';
  let toCity = '';

  // Pattern 1: "A to B" / "A -> B" / "A → B"
  const routeMatch = title.match(
    /(?:[Ff]rom\s+)?([A-Z][a-zA-Z\s'-]{2,26}?)\s+(?:to|->|→|➜)\s+([A-Z][a-zA-Z\s'-]{2,26}?)(?=\s*(?:\||-|–|—|,|\(|#|$))/
  );
  if (routeMatch) {
    fromCity = cleanPlace(routeMatch[1]);
    toCity = cleanPlace(routeMatch[2]);
  }

  // Pattern 2: "Crossing into X", "Entering X", "Arriving in X", "Welcome to X"
  if (!toCity) {
    const enterMatch = title.match(
      /(?:crossing\s+into|entered|entering|arriving\s+in|welcome\s+to|reached|reaching|exploring|inside|lost\s+in|stuck\s+in|road\s+to|riding\s+in)\s+([A-Z][a-zA-Z\s'-]{2,26})/i
    );
    if (enterMatch) toCity = cleanPlace(enterMatch[1]);
  }

  // Pattern 3: City before separator or country ("Tehran, Iran")
  if (!toCity) {
    const commaMatch = title.match(/([A-Z][a-zA-Z'-]{2,20}(?:\s+[A-Z][a-zA-Z'-]{2,20})?),\s*([A-Z][a-zA-Z\s'-]{2,24})/);
    if (commaMatch) {
      toCity = cleanPlace(commaMatch[1]);
    }
  }

  // Fallback city from country
  const city = toCity || country || '';

  // Distance hint (e.g., "350 km" / "350km")
  const distMatch = `${title} ${descHead}`.match(/(\d{2,4})\s*km\b/i);
  const distance_km = distMatch ? Number(distMatch[1]) : 0;

  return {
    city,
    country: COUNTRY_ALIASES[country] || country,
    route_start_name: fromCity,
    distance_km,
    season: '',
    difficulty_score: null,
    landscape: []
  };
};

const extractWithGemini = async (videos, apiKey) => {
  const payload = videos.map((v, idx) => ({
    i: idx,
    title: v.title,
    description: (v.description || '').slice(0, 320)
  }));

  const prompt = [
    'You are extracting geographic route info for motorcycle travel vlogs.',
    'For each video object, infer the main destination city, country, optional starting city if mentioned in the route (e.g. "Leh to Manali" -> route_start_name: "Leh", city: "Manali"), approximate distance_km if stated (else 0), season (spring|summer|autumn|winter or ""), difficulty_score (1-10 or null), and landscape tags (subset of mountain, desert, lake, city, forest, highway).',
    'Return ONLY a valid JSON array matching the input length in exact order, where each item has: { "i": number, "city": string, "country": string, "route_start_name": string, "distance_km": number, "season": string, "difficulty_score": number|null, "landscape": string[] }.',
    JSON.stringify(payload)
  ].join('\n\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
    })
  });

  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('Gemini did not return an array');
  return parsed;
};

const geocodeCache = new Map();

const geocodePlace = async (query) => {
  const clean = String(query || '').trim();
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  if (geocodeCache.has(cacheKey)) return geocodeCache.get(cacheKey);

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', clean);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '1');
  url.searchParams.set('addressdetails', '1');

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'VlogWorld-App/2.0 (https://vlogworld2.netlify.app)'
    }
  });
  if (!res.ok) {
    return null;
  }
  const items = await res.json();
  if (!Array.isArray(items)) {
    return null;
  }
  const hit = items[0];
  if (!hit) {
    geocodeCache.set(cacheKey, null);
    return null;
  }

  const addr = hit.address || {};
  const result = {
    lat: Number(Number(hit.lat).toFixed(5)),
    lng: Number(Number(hit.lon).toFixed(5)),
    city: addr.city || addr.town || addr.village || addr.state || hit.name || clean,
    country: addr.country || ''
  };
  geocodeCache.set(cacheKey, result);
  return result;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') {
    return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 });
  }

  const adminSecret = process.env.ADMIN_PASSWORD;
  if (!adminSecret) {
    return Response.json(
      { ok: false, error: 'ADMIN_PASSWORD is not configured in Netlify environment variables.' },
      { status: 503 }
    );
  }
  if (!verifyAdminToken(req.headers.get('authorization'), adminSecret)) {
    return Response.json({ ok: false, error: 'Unauthorized. Please log in again.' }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  // Lightweight on-demand geocoding for manual edits in the preview UI
  if (body?.action === 'geocode') {
    const q = String(body.query || '').trim();
    if (!q) return Response.json({ ok: false, error: 'Query is required.' }, { status: 400 });
    try {
      const result = await geocodePlace(q);
      if (!result) return Response.json({ ok: false, error: `Could not find "${q}".` }, { status: 404 });
      return Response.json({ ok: true, result });
    } catch (err) {
      return Response.json(
        { ok: false, error: err?.message || 'Geocoding service temporarily unavailable.' },
        { status: 502 }
      );
    }
  }

  const ytKey = process.env.YOUTUBE_API_KEY;
  if (!ytKey) {
    return Response.json(
      {
        ok: false,
        error: 'YOUTUBE_API_KEY is not configured in Netlify environment variables.'
      },
      { status: 503 }
    );
  }

  const target = parseYouTubeInput(body?.url);
  if (!target) {
    return Response.json(
      { ok: false, error: 'Paste a valid YouTube playlist URL, channel URL, @handle, or playlist ID.' },
      { status: 400 }
    );
  }

  try {
    const playlistInfo = await resolvePlaylistInfo(target, ytKey);
    const startToken = String(body?.pageToken || '').trim();
    const {
      videos,
      nextPageToken,
      hasMore,
      totalResults
    } = await fetchPlaylistVideos(playlistInfo.playlistId, body?.maxVideos || 25, ytKey, startToken);

    if (!videos.length && !startToken) {
      return Response.json({ ok: false, error: 'No public videos found in that playlist/channel.' }, { status: 404 });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    let extractedByIndex = null;
    let extractionMode = 'smart-parser';

    if (geminiKey && videos.length > 0) {
      try {
        extractedByIndex = new Map();
        for (let offset = 0; offset < videos.length; offset += 50) {
          const slice = videos.slice(offset, offset + 50);
          const aiItems = await extractWithGemini(slice, geminiKey);
          aiItems.forEach((item, idx) => {
            const localKey = typeof item?.i === 'number' ? item.i : idx;
            extractedByIndex.set(offset + localKey, item);
          });
        }
        extractionMode = 'gemini-ai';
      } catch (err) {
        extractedByIndex = null;
        console.warn('Gemini extraction failed, falling back to smart parser:', err?.message);
      }
    }

    const today = new Date().toISOString().split('T')[0];
    const defaultSeriesId = slugify(body?.seriesId || playlistInfo.title || 'moto_journey');
    const formatFallbackSeriesName = (val) =>
      String(val || '')
        .replace(/[_-]+/g, ' ')
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase());
    const defaultSeriesName =
      String(playlistInfo.title || '').trim() ||
      formatFallbackSeriesName(defaultSeriesId) ||
      'Moto Journey';
    const defaultCreator = String(body?.creatorName || playlistInfo.channelTitle || '').trim();
    const cleanDescription = (raw) => {
      const text = String(raw || '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (text.length <= 1500) return text;
      let end = 1500;
      const code = text.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1;
      return text.slice(0, end);
    };

    // Parse all items first
    const drafts = videos.map((v, idx) => {
      const fallback = smartParseVideo(v);
      const ai = extractedByIndex?.get(idx);
      const city = String(ai?.city || fallback.city || '').trim();
      const country = String(ai?.country || fallback.country || '').trim();
      const routeStartName = String(ai?.route_start_name || fallback.route_start_name || '').trim();
      const distance_km = Number(ai?.distance_km ?? fallback.distance_km ?? 0) || 0;
      const landscape = Array.isArray(ai?.landscape) ? ai.landscape : [];
      const season = typeof ai?.season === 'string' ? ai.season.toLowerCase() : '';
      const diffScore =
        typeof ai?.difficulty_score === 'number' ? ai.difficulty_score : null;

      return {
        youtube_id: v.youtube_id,
        title: v.title,
        description: cleanDescription(v.description),
        creator: defaultCreator || v.channelTitle || 'Unknown Creator',
        duration_min: v.duration_min || 0,
        date_added: (v.publishedAt || '').slice(0, 10) || today,
        series_id: defaultSeriesId,
        series_info: {
          order: v.playlistPosition || idx + 1,
          name: defaultSeriesName
        },
        location: {
          city,
          country,
          lat: null,
          lng: null
        },
        route_start_name: routeStartName,
        route_start: null,
        distance_km,
        elevation: { max_m: 0 },
        experience: {
          season,
          difficulty_score: diffScore,
          landscape,
          weather: []
        },
        _include: true
      };
    });

    // Skip slow Nominatim geocoding loop by default; only run if explicitly requested (body.geocode === true)
    let geocodedCount = 0;
    if (body?.geocode === true) {
      const uniqueQueries = new Set();
      for (const d of drafts) {
        if (d.location.city || d.location.country) {
          uniqueQueries.add([d.location.city, d.location.country].filter(Boolean).join(', '));
        }
        if (d.route_start_name) {
          uniqueQueries.add([d.route_start_name, d.location.country].filter(Boolean).join(', '));
        }
      }

      const geoLookup = new Map();
      let count = 0;
      for (const q of uniqueQueries) {
        if (count >= 16) break;
        try {
          const hit = await geocodePlace(q);
          if (hit) geoLookup.set(q, hit);
        } catch {
          // Ignore single lookup failure
        }
        count++;
        if (count < Math.min(uniqueQueries.size, 16)) await sleep(180);
      }

      drafts.forEach((d) => {
        const destKey = [d.location.city, d.location.country].filter(Boolean).join(', ');
        const destGeo = destKey ? geoLookup.get(destKey) : null;
        if (destGeo) {
          d.location.lat = destGeo.lat;
          d.location.lng = destGeo.lng;
          if (!d.location.country && destGeo.country) d.location.country = destGeo.country;
          if (!d.location.city && destGeo.city) d.location.city = destGeo.city;
        }

        if (d.route_start_name) {
          const startKey = [d.route_start_name, d.location.country].filter(Boolean).join(', ');
          const startGeo = geoLookup.get(startKey);
          if (startGeo) {
            d.route_start = {
              name: d.route_start_name,
              coordinates: [startGeo.lat, startGeo.lng]
            };
          }
        }
      });

      geocodedCount = drafts.filter((d) => d.location.lat != null && d.location.lng != null).length;
    }

    return Response.json({
      ok: true,
      playlistTitle: playlistInfo.title,
      channelTitle: playlistInfo.channelTitle,
      seriesId: defaultSeriesId,
      extractionMode,
      total: drafts.length,
      totalResults,
      nextPageToken,
      hasMore,
      geocodedCount,
      videos: drafts
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err?.message || 'Failed to sync from YouTube.' },
      { status: 500 }
    );
  }
};
