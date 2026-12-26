// Pure JS filtering, sorting, formatting, ride-stats, and URL-state utilities.
// Kept free of Vue, DOM, and Firebase imports so it can run directly under `node --test`.

export const FILTER_OPTIONS = {
  SEASONS: ['Spring', 'Summer', 'Autumn', 'Winter'],
  DIFFICULTY: ['Easy', 'Moderate', 'Hard'],
  LANDSCAPE: ['Mountain', 'Desert', 'Lake', 'City', 'Forest', 'Highway'],
  WEATHER: ['Sunny', 'Cloudy', 'Rain', 'Snow', 'Windy', 'Fog'],
  SORT_OPTIONS: [
    { value: 'newest', label: 'Newest' },
    { value: 'oldest', label: 'Oldest' },
    { value: 'shortest', label: 'Shortest' },
    { value: 'longest', label: 'Longest' },
    { value: 'order', label: 'Episode Order' }
  ]
};

const VALID_TABS = new Set(['all', 'series', 'saved', 'history']);
const VALID_SORTS = new Set(['newest', 'oldest', 'shortest', 'longest', 'order']);

const WEATHER_ALIASES = {
  sunny: 'sunny',
  clear: 'sunny',
  'clear sky': 'sunny',
  sun: 'sunny',
  cloudy: 'cloudy',
  overcast: 'cloudy',
  clouds: 'cloudy',
  rain: 'rain',
  rainy: 'rain',
  storm: 'rain',
  drizzle: 'rain',
  snow: 'snow',
  snowy: 'snow',
  blizzard: 'snow',
  windy: 'windy',
  wind: 'windy',
  breeze: 'windy',
  fog: 'fog',
  foggy: 'fog',
  mist: 'fog',
  misty: 'fog',
  cold: 'fog',
  'fog/cold': 'fog',
  haze: 'fog'
};

const LANDSCAPE_CANONICAL = {
  mountain: 'mountain',
  mountains: 'mountain',
  plateau: 'mountain',
  alpine: 'mountain',
  desert: 'desert',
  canyon: 'desert',
  dunes: 'desert',
  steppe: 'desert',
  lake: 'lake',
  river: 'lake',
  coast: 'lake',
  coastal: 'lake',
  city: 'city',
  urban: 'city',
  town: 'city',
  village: 'city',
  forest: 'forest',
  woods: 'forest',
  jungle: 'forest',
  national_park: 'national_park',
  'national park': 'national_park',
  highway: 'highway',
  road: 'highway',
  border: 'border',
  border_region: 'border_region'
};

// `national_park` videos can satisfy both mountain and forest filters.
const LANDSCAPE_FILTER_MATCHES = {
  mountain: new Set(['mountain', 'plateau', 'alpine', 'national_park']),
  desert: new Set(['desert', 'canyon', 'dunes', 'steppe']),
  lake: new Set(['lake', 'river', 'coast', 'coastal']),
  city: new Set(['city', 'urban', 'town', 'village']),
  forest: new Set(['forest', 'woods', 'jungle', 'national_park']),
  highway: new Set(['highway', 'road'])
};

export function normalizeDateMs(dateVal) {
  if (dateVal === null || dateVal === undefined || dateVal === '') return 0;

  // Firestore Timestamp-like object
  if (typeof dateVal === 'object') {
    if (typeof dateVal.toMillis === 'function') {
      try {
        const ms = Number(dateVal.toMillis());
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
      } catch {
        return 0;
      }
    }
    if (dateVal instanceof Date) {
      const ms = dateVal.getTime();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof dateVal.seconds === 'number') {
      const ms = dateVal.seconds * 1000 + Math.round((dateVal.nanoseconds || 0) / 1e6);
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    return 0;
  }

  if (typeof dateVal === 'number') {
    if (!Number.isFinite(dateVal) || dateVal <= 0) return 0;
    // Heuristic: values under 1e11 are epoch seconds rather than milliseconds.
    return dateVal < 1e11 ? Math.round(dateVal * 1000) : Math.round(dateVal);
  }

  if (typeof dateVal === 'string') {
    const trimmed = dateVal.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) {
      // Avoid treating short numbers like 4-digit years ("2026") as epoch seconds.
      if (trimmed.length < 9) return 0;
      return normalizeDateMs(Number(trimmed));
    }
    // Date-only ISO string (YYYY-MM-DD): parse explicitly in UTC and reject calendar rollover (e.g. 2023-02-29).
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (
        dt.getUTCFullYear() !== y ||
        dt.getUTCMonth() !== m - 1 ||
        dt.getUTCDate() !== d
      ) {
        return 0;
      }
      const ms = dt.getTime();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  return 0;
}

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
});

export function formatDateShort(dateVal) {
  const ms = normalizeDateMs(dateVal);
  if (!ms) return '';
  return SHORT_DATE_FMT.format(new Date(ms));
}

export function formatDuration(minutes) {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return '';
  const total = Math.round(n);
  if (total <= 0) return '';
  if (total < 60) return `${total}m`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function getThumbnailUrls(youtubeId) {
  const id = String(youtubeId || '').trim();
  if (!id) return { primary: '', fallback: '', legacy: '' };
  const base = `https://img.youtube.com/vi/${id}`;
  return {
    primary: `${base}/sddefault.jpg`,
    fallback: `${base}/hqdefault.jpg`,
    legacy: `${base}/mqdefault.jpg`
  };
}

export function formatSeriesTitle(seriesId, videos = []) {
  const id = String(seriesId || '').trim();
  if (!id) return '';

  if (Array.isArray(videos)) {
    for (const v of videos) {
      if (v?.series_id === id) {
        const name = String(v?.series_info?.name || '').trim();
        if (name) return name;
      }
    }
  }

  return id
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function normalizeWeatherTag(tag) {
  const clean = String(tag || '')
    .trim()
    .toLowerCase();
  if (!clean) return '';
  return WEATHER_ALIASES[clean] || clean;
}

export function normalizeLandscapeTag(tag) {
  const clean = String(tag || '')
    .trim()
    .toLowerCase();
  if (!clean) return '';
  return LANDSCAPE_CANONICAL[clean] || clean;
}

export function matchesSearch(video, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return true;
  if (!video) return false;

  const exp = video.experience || {};
  const haystack = [
    video.title,
    video.creator,
    video.location?.city,
    video.location?.country,
    video.series_id,
    video.series_info?.name,
    video.route_start_name,
    video.route_start?.name,
    video.description,
    ...(Array.isArray(video.facts) ? video.facts : []),
    exp.season,
    ...(Array.isArray(exp.landscape) ? exp.landscape : []),
    ...(Array.isArray(exp.weather) ? exp.weather : [])
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((tok) => haystack.includes(tok));
}

function matchesDifficulty(exp, target) {
  const normTarget = String(target || '').trim().toLowerCase();
  if (!normTarget) return true;

  const score = Number(exp?.difficulty_score);
  if (Number.isFinite(score) && score > 0) {
    if (score > 10) return false;
    if (normTarget === 'easy') return score < 4;
    if (normTarget === 'moderate') return score >= 4 && score < 7;
    if (normTarget === 'hard') return score >= 7;
    return false;
  }

  const label = String(exp?.difficulty || '').trim().toLowerCase();
  if (!label) return false;
  if (normTarget === 'hard') {
    return label === 'hard' || label === 'challenging' || label === 'extreme';
  }
  return label === normTarget;
}

export function matchesExpFilters(video, expFilters) {
  if (!expFilters) return true;
  const exp = video?.experience || {};

  if (expFilters.season) {
    const wantSeason = String(expFilters.season).trim().toLowerCase();
    const gotSeason = String(exp.season || '').trim().toLowerCase();
    if (gotSeason !== wantSeason) return false;
  }

  if (expFilters.difficulty) {
    if (!matchesDifficulty(exp, expFilters.difficulty)) return false;
  }

  if (Array.isArray(expFilters.landscape) && expFilters.landscape.length > 0) {
    const rawTags = Array.isArray(exp.landscape) ? exp.landscape : [];
    const normalizedVideoTags = rawTags.map(normalizeLandscapeTag).filter(Boolean);
    if (normalizedVideoTags.length === 0) return false;

    const matched = expFilters.landscape.some((selected) => {
      const sel = normalizeLandscapeTag(selected);
      const allowed = LANDSCAPE_FILTER_MATCHES[sel];
      if (allowed) {
        return normalizedVideoTags.some((t) => allowed.has(t));
      }
      return normalizedVideoTags.includes(sel);
    });
    if (!matched) return false;
  }

  if (Array.isArray(expFilters.weather) && expFilters.weather.length > 0) {
    const rawTags = Array.isArray(exp.weather) ? exp.weather : [];
    const normalizedVideoTags = rawTags.map(normalizeWeatherTag).filter(Boolean);
    if (normalizedVideoTags.length === 0) return false;

    const matched = expFilters.weather.some((selected) => {
      const sel = normalizeWeatherTag(selected);
      return normalizedVideoTags.includes(sel);
    });
    if (!matched) return false;
  }

  return true;
}

function getOrderNum(video) {
  const n = Number(video?.series_info?.order);
  return Number.isFinite(n) && n > 0 ? n : Number.POSITIVE_INFINITY;
}

export function sortVideos(videos, sortBy = '', isSeriesView = false) {
  const list = Array.isArray(videos) ? [...videos] : [];
  const mode = VALID_SORTS.has(String(sortBy || '').toLowerCase())
    ? String(sortBy).toLowerCase()
    : isSeriesView
      ? 'order'
      : 'newest';

  list.sort((a, b) => {
    if (mode === 'order') {
      if (!isSeriesView) {
        const sA = String(a?.series_id || '');
        const sB = String(b?.series_id || '');
        if (sA !== sB) {
          if (!sA) return 1;
          if (!sB) return -1;
          return sA.localeCompare(sB);
        }
      }
      const diff = getOrderNum(a) - getOrderNum(b);
      if (diff !== 0 && Number.isFinite(diff)) return diff;
      const dA = normalizeDateMs(a?.date_added);
      const dB = normalizeDateMs(b?.date_added);
      if (dA !== dB) return dA - dB;
      return String(a?.title || '').localeCompare(String(b?.title || ''));
    }

    if (mode === 'oldest') {
      const dA = normalizeDateMs(a?.date_added);
      const dB = normalizeDateMs(b?.date_added);
      if (dA === 0 && dB === 0) return String(a?.title || '').localeCompare(String(b?.title || ''));
      if (dA === 0) return 1;
      if (dB === 0) return -1;
      if (dA !== dB) return dA - dB;
      const oA = getOrderNum(a);
      const oB = getOrderNum(b);
      if (oA !== oB && Number.isFinite(oA) && Number.isFinite(oB)) return oA - oB;
      if (Number.isFinite(oA) !== Number.isFinite(oB)) return Number.isFinite(oA) ? -1 : 1;
      return String(a?.title || '').localeCompare(String(b?.title || ''));
    }

    if (mode === 'shortest') {
      const durA = Number(a?.duration_min) > 0 ? Number(a.duration_min) : Number.POSITIVE_INFINITY;
      const durB = Number(b?.duration_min) > 0 ? Number(b.duration_min) : Number.POSITIVE_INFINITY;
      if (durA !== durB) return durA - durB;
      return normalizeDateMs(b?.date_added) - normalizeDateMs(a?.date_added);
    }

    if (mode === 'longest') {
      const durA = Number(a?.duration_min) > 0 ? Number(a.duration_min) : 0;
      const durB = Number(b?.duration_min) > 0 ? Number(b.duration_min) : 0;
      if (durA !== durB) return durB - durA;
      return normalizeDateMs(b?.date_added) - normalizeDateMs(a?.date_added);
    }

    // Default: 'newest'
    const dA = normalizeDateMs(a?.date_added);
    const dB = normalizeDateMs(b?.date_added);
    if (dA !== dB) return dB - dA;
    const oA = getOrderNum(a);
    const oB = getOrderNum(b);
    if (oA !== oB && Number.isFinite(oA) && Number.isFinite(oB)) return oB - oA;
    return String(a?.title || '').localeCompare(String(b?.title || ''));
  });

  return list;
}

export function computeRideStats(video, allVideos = []) {
  const empty = {
    episodeKm: 0,
    seriesTotalKm: 0,
    seriesSoFarKm: 0,
    maxElevation: 0,
    episodeOrder: 0,
    seriesCount: 0,
    progressPct: 0,
    elevationPoints: [],
    countries: []
  };
  if (!video) return empty;

  const episodeKm = Number(video.distance_km) > 0 ? Number(video.distance_km) : 0;
  const ownElev = Number(video.elevation?.max_m) > 0 ? Number(video.elevation.max_m) : 0;
  const seriesId = video.series_id;

  if (!seriesId) {
    return {
      ...empty,
      episodeKm,
      maxElevation: ownElev,
      countries: video.location?.country ? [video.location.country] : []
    };
  }

  const seriesVideos = (Array.isArray(allVideos) ? allVideos : [])
    .filter((v) => v?.series_id === seriesId)
    .sort((a, b) => getOrderNum(a) - getOrderNum(b));

  const currentKey = video.youtube_id || video.id;
  const currentIdx = seriesVideos.findIndex((v) => (v.youtube_id || v.id) === currentKey);
  const rawOrder = Number(video.series_info?.order);
  const episodeOrder = Number.isFinite(rawOrder) && rawOrder > 0 ? rawOrder : currentIdx >= 0 ? currentIdx + 1 : 0;

  let seriesTotalKm = 0;
  let seriesSoFarKm = 0;
  let maxElevation = ownElev;
  const countriesSet = new Set();
  const elevationPoints = [];

  seriesVideos.forEach((v, idx) => {
    const km = Number(v.distance_km) > 0 ? Number(v.distance_km) : 0;
    const elev = Number(v.elevation?.max_m) > 0 ? Number(v.elevation.max_m) : 0;
    const order = Number(v.series_info?.order) > 0 ? Number(v.series_info.order) : idx + 1;
    const isCurrent = (v.youtube_id || v.id) === currentKey;

    seriesTotalKm += km;
    const upToCurrent = episodeOrder > 0 ? order <= episodeOrder : currentIdx >= 0 ? idx <= currentIdx : isCurrent;
    if (upToCurrent) {
      seriesSoFarKm += km;
      if (elev > maxElevation) maxElevation = elev;
      if (v.location?.country) countriesSet.add(v.location.country);
    }

    elevationPoints.push({
      order,
      elev,
      city: v.location?.city || '',
      isCurrent
    });
  });

  const seriesCount = seriesVideos.length;
  const progressPct =
    seriesCount > 0 && episodeOrder > 0
      ? Math.min(100, Math.round((episodeOrder / seriesCount) * 100))
      : 0;

  return {
    episodeKm,
    seriesTotalKm,
    seriesSoFarKm,
    maxElevation,
    episodeOrder,
    seriesCount,
    progressPct,
    elevationPoints,
    countries: [...countriesSet]
  };
}

export function hasMeaningfulStats(video, stats) {
  if (!video && !stats) return false;
  if (Number(video?.distance_km) > 0) return true;
  if (Number(video?.elevation?.max_m) > 0) return true;
  if (!stats) return false;
  if (stats.episodeKm > 0 || stats.seriesTotalKm > 0 || stats.maxElevation > 0) return true;
  return Array.isArray(stats.elevationPoints) && stats.elevationPoints.some((p) => Number(p?.elev) > 0);
}

export function parseUrlState(searchString = '') {
  const raw = String(searchString || '').replace(/^\?/, '');
  const params = new URLSearchParams(raw);

  let tab = String(params.get('tab') || '').trim().toLowerCase();
  if (tab === 'bookmarked' || tab === 'wishlist') tab = 'saved';
  if (tab === 'watched' || tab === 'recents') tab = 'history';
  if (!VALID_TABS.has(tab)) tab = 'all';

  const sortRaw = String(params.get('sort') || '').trim().toLowerCase();
  const sort = VALID_SORTS.has(sortRaw) ? sortRaw : '';

  return {
    v: String(params.get('v') || '').trim(),
    series: String(params.get('series') || '').trim(),
    q: String(params.get('q') || '').trim(),
    tab,
    creator: String(params.get('creator') || '').trim(),
    country: String(params.get('country') || '').trim(),
    sort
  };
}

export function buildUrlSearch(state = {}) {
  const params = new URLSearchParams();

  if (state.v) params.set('v', String(state.v).trim());
  if (state.series) params.set('series', String(state.series).trim());
  if (state.q) params.set('q', String(state.q).trim());

  const tab = String(state.tab || '').trim().toLowerCase();
  if (tab && VALID_TABS.has(tab) && tab !== 'all') {
    params.set('tab', tab);
  }

  if (state.creator) params.set('creator', String(state.creator).trim());
  if (state.country) params.set('country', String(state.country).trim());

  const sort = String(state.sort || '').trim().toLowerCase();
  if (sort && VALID_SORTS.has(sort) && sort !== 'newest') {
    params.set('sort', sort);
  }

  const out = params.toString();
  return out ? `?${out}` : '';
}

export function formatTimestamp(totalSeconds) {
  const sec = Math.floor(Number(totalSeconds));
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad2 = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${m}:${pad2(s)}`;
}

export function computeProgressPct(seconds, duration) {
  const sec = Number(seconds);
  const dur = Number(duration);
  if (!Number.isFinite(sec) || sec <= 0 || !Number.isFinite(dur) || dur <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((sec / dur) * 100)));
}

export function shouldSaveProgress(seconds, duration) {
  const sec = Number(seconds);
  const dur = Number(duration);
  if (!Number.isFinite(sec) || sec < 5) return false;
  if (Number.isFinite(dur) && dur > 0) {
    if (sec / dur >= 0.95) return false;
    if (dur > 60 && dur - sec <= 15) return false;
  }
  return true;
}

