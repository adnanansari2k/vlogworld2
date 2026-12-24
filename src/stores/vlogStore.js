import { reactive, computed } from 'vue';
import { db, auth } from '../firebase/init';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import {
  normalizeDateMs,
  formatSeriesTitle,
  matchesSearch,
  matchesExpFilters,
  sortVideos,
  parseUrlState,
  buildUrlSearch,
  computeProgressPct,
  shouldSaveProgress
} from '../utils/videoFilters';

const PAGE_SIZE = 24;
const ADMIN_TOKEN_KEY = 'vw_admin_token';
const HISTORY_KEY = 'vlog_history';
const PROGRESS_KEY = 'vlog_progress';
const ADMIN_AUTH_URL = '/api/admin-auth';

const TAB_TO_FILTER = {
  all: 'All',
  series: 'Series',
  saved: 'Bookmarked',
  history: 'History'
};

const FILTER_TO_TAB = {
  All: 'all',
  Series: 'series',
  Bookmarked: 'saved',
  History: 'history'
};

const getVideoKey = (v) => String(v?.youtube_id || v?.id || '');

const hasBrowser = typeof window !== 'undefined';

const safeStorageGet = (storage, key) => {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

const safeStorageSet = (storage, key, val) => {
  try {
    storage?.setItem(key, val);
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
};

const safeStorageRemove = (storage, key) => {
  try {
    storage?.removeItem(key);
  } catch {
    // Ignore storage errors
  }
};

export const store = reactive({
  videos: [],
  currentVideo: null,
  activeSeriesId: null,
  filter: 'All', // 'All' | 'Series' | 'Bookmarked' | 'History'
  selectedCreator: '',
  selectedCountry: '',
  searchQuery: '',
  sortBy: 'newest', // 'newest' | 'oldest' | 'shortest' | 'longest' | 'order'
  expFilters: {
    season: '',
    difficulty: '',
    landscape: [],
    weather: []
  },
  visibleCount: PAGE_SIZE,
  loading: true,
  dataReady: false,
  loadError: null,
  userId: null,
  userWatched: {},
  userBookmarks: {},
  playbackProgress: {},
  localHistoryIds: [],
  isAdminAuthed: false,
  adminToken: '',
  serverFeatures: {
    youtubeApi: false,
    geminiAi: false
  },
  adminModalOpen: false,
  editingVideo: null
});

let isListeningVlogs = false;
let unsubscribeVlogs = null;
let unsubscribeUser = null;
let offlineTimer = null;
let progressSyncTimer = null;
let pendingVideoId = '';
let explicitSortInSeries = false;
let sortOverriddenInHistory = false;
let initialized = false;

const clearOfflineTimer = () => {
  if (offlineTimer) {
    clearTimeout(offlineTimer);
    offlineTimer = null;
  }
};

const VALID_SORTS = new Set(['newest', 'oldest', 'shortest', 'longest', 'order']);

const getEpisodeOrderNum = (v) => {
  const n = Number(v?.series_info?.order);
  return Number.isFinite(n) && n > 0 ? n : Number.POSITIVE_INFINITY;
};

const compareByEpisodeOrder = (a, b) => {
  const oA = getEpisodeOrderNum(a);
  const oB = getEpisodeOrderNum(b);
  if (oA !== oB && Number.isFinite(oA) && Number.isFinite(oB)) return oA - oB;
  if (Number.isFinite(oA) !== Number.isFinite(oB)) return Number.isFinite(oA) ? -1 : 1;
  return String(a?.title || '').localeCompare(String(b?.title || ''));
};

const buildCurrentUrlState = () => {
  const isSeriesView = Boolean(store.activeSeriesId);
  const sortForUrl =
    isSeriesView && store.sortBy === 'order' && !explicitSortInSeries
      ? ''
      : store.sortBy;

  return {
    v: store.currentVideo ? getVideoKey(store.currentVideo) : '',
    series: store.activeSeriesId || '',
    q: store.searchQuery.trim(),
    tab: FILTER_TO_TAB[store.filter] || 'all',
    creator: store.selectedCreator || '',
    country: store.selectedCountry || '',
    sort: sortForUrl
  };
};

const syncUrl = (replace = false) => {
  if (!hasBrowser || !window.history) return;
  const nextSearch = buildUrlSearch(buildCurrentUrlState());
  if (nextSearch === window.location.search) return;
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
  if (replace) {
    window.history.replaceState(null, '', nextUrl);
  } else {
    window.history.pushState(null, '', nextUrl);
  }
};

const recordHistoryAndAnalytics = (video) => {
  if (!video) return;
  const key = getVideoKey(video);
  if (key) {
    const updated = [key, ...store.localHistoryIds.filter((id) => id !== key)].slice(0, 30);
    store.localHistoryIds = updated;
    if (hasBrowser) {
      safeStorageSet(window.localStorage, HISTORY_KEY, JSON.stringify(updated));
    }
  }
  if (hasBrowser) {
    const locationStr = [video.location?.city, video.location?.country].filter(Boolean).join(', ');
    try {
      window.trackVideoPlay?.(video.title || '', locationStr);
    } catch {
      // Ignore analytics errors
    }
  }
};

const applyUrlState = (urlState) => {
  store.filter = TAB_TO_FILTER[urlState.tab] || 'All';
  store.activeSeriesId = urlState.series || null;
  if (store.activeSeriesId && store.filter === 'All') {
    store.filter = 'Series';
  }
  store.searchQuery = urlState.q || '';
  store.selectedCreator = urlState.creator || '';
  store.selectedCountry = urlState.country || '';

  if (urlState.sort) {
    store.sortBy = urlState.sort;
    explicitSortInSeries = Boolean(store.activeSeriesId);
    sortOverriddenInHistory = store.filter === 'History';
  } else if (store.activeSeriesId) {
    store.sortBy = 'order';
    explicitSortInSeries = false;
  } else {
    store.sortBy = 'newest';
    explicitSortInSeries = false;
    sortOverriddenInHistory = false;
  }

  store.visibleCount = PAGE_SIZE;

  if (urlState.v) {
    if (store.videos.length > 0) {
      const match = store.videos.find(
        (v) => v.youtube_id === urlState.v || v.id === urlState.v
      );
      if (match) {
        store.currentVideo = match;
        pendingVideoId = '';
        recordHistoryAndAnalytics(match);
      } else {
        pendingVideoId = '';
        store.currentVideo = null;
      }
    } else {
      pendingVideoId = urlState.v;
    }
  } else {
    pendingVideoId = '';
    store.currentVideo = null;
  }
};

const attachVlogsListener = () => {
  if (isListeningVlogs) return;
  isListeningVlogs = true;
  clearOfflineTimer();

  if (unsubscribeVlogs) {
    unsubscribeVlogs();
    unsubscribeVlogs = null;
  }

  unsubscribeVlogs = onSnapshot(
    collection(db, 'vlogs'),
    (snapshot) => {
      const fromCache = Boolean(snapshot.metadata?.fromCache);

      // Avoid flashing "No videos yet" when offline/blocked Firestore emits an empty local cache snapshot.
      if (snapshot.empty && fromCache && !store.dataReady) {
        if (!offlineTimer) {
          offlineTimer = setTimeout(() => {
            offlineTimer = null;
            if (!store.dataReady && store.videos.length === 0) {
              store.loading = false;
              store.loadError =
                'Could not reach the video library. You appear to be offline or blocked — please check your connection and retry.';
            }
          }, 4000);
        }
        return;
      }

      clearOfflineTimer();

      const loaded = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        loaded.push({ ...data, id: docSnap.id });
      });
      store.videos = loaded;
      store.dataReady = true;
      store.loading = false;
      store.loadError = null;

      // Apply deferred deep link once videos load
      if (pendingVideoId) {
        const targetId = pendingVideoId;
        pendingVideoId = '';
        const match = loaded.find(
          (v) => v.youtube_id === targetId || v.id === targetId
        );
        if (match) {
          store.currentVideo = match;
          recordHistoryAndAnalytics(match);
        }
      } else if (store.currentVideo) {
        // Keep active video data fresh after edits/deletes
        const curKey = store.currentVideo.id || store.currentVideo.youtube_id;
        const fresh = loaded.find(
          (v) => v.id === curKey || (store.currentVideo.youtube_id && v.youtube_id === store.currentVideo.youtube_id)
        );
        if (fresh) {
          store.currentVideo = fresh;
        } else if (!fromCache || loaded.length > 0) {
          store.currentVideo = null;
        }
      }
    },
    (err) => {
      clearOfflineTimer();
      isListeningVlogs = false;
      store.loading = false;
      store.loadError =
        err?.message || 'Could not load videos right now. Please check your connection and retry.';
    }
  );
};

const attachUserListener = (uid) => {
  if (unsubscribeUser) {
    unsubscribeUser();
    unsubscribeUser = null;
  }
  if (!uid) return;

  unsubscribeUser = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        store.userWatched = data.watched || {};
        store.userBookmarks = data.bookmarks || {};
        if (data.progress && typeof data.progress === 'object') {
          const merged = { ...(store.playbackProgress || {}) };
          let changed = false;
          Object.entries(data.progress).forEach(([vidKey, entry]) => {
            if (!entry || typeof entry !== 'object') return;
            const localEntry = merged[vidKey];
            const remoteTs = Number(entry.updatedAt) || 0;
            const localTs = Number(localEntry?.updatedAt) || 0;
            if (!localEntry || remoteTs > localTs) {
              merged[vidKey] = {
                seconds: Number(entry.seconds) || 0,
                duration: Number(entry.duration) || 0,
                updatedAt: remoteTs
              };
              changed = true;
            }
          });
          if (changed) {
            store.playbackProgress = merged;
            if (hasBrowser) {
              safeStorageSet(window.localStorage, PROGRESS_KEY, JSON.stringify(merged));
            }
          }
        }
      }
    },
    () => {
      // Non-fatal: user sync falls back to local session state
    }
  );
};

const enrichVideo = (v) => {
  const key = getVideoKey(v);
  return {
    ...v,
    watched: Boolean(key && store.userWatched?.[key]),
    isBookmarked: Boolean(key && store.userBookmarks?.[key])
  };
};

const buildSeriesObjects = (videos) => {
  const groups = new Map();
  videos.forEach((v) => {
    const sid = v?.series_id;
    if (!sid) return;
    if (!groups.has(sid)) {
      groups.set(sid, {
        id: sid,
        videos: [],
        creators: new Map(),
        watchedCount: 0,
        totalKm: 0,
        latestDateMs: 0,
        firstThumb: '',
        firstOrder: Number.POSITIVE_INFINITY
      });
    }
    const g = groups.get(sid);
    g.videos.push(v);
    if (v.creator) {
      g.creators.set(v.creator, (g.creators.get(v.creator) || 0) + 1);
    }
    const key = getVideoKey(v);
    if (key && store.userWatched?.[key]) {
      g.watchedCount++;
    }
    const km = Number(v.distance_km);
    if (Number.isFinite(km) && km > 0) g.totalKm += km;
    const ms = normalizeDateMs(v.date_added);
    if (ms > g.latestDateMs) g.latestDateMs = ms;

    const order = Number(v.series_info?.order);
    const rank = Number.isFinite(order) && order > 0 ? order : Number.POSITIVE_INFINITY;
    if (v.youtube_id && (rank < g.firstOrder || !g.firstThumb)) {
      g.firstThumb = v.youtube_id;
      g.firstOrder = rank;
    }
  });

  return [...groups.values()]
    .map((g) => {
      let topCreator = '';
      let topCount = 0;
      g.creators.forEach((cnt, name) => {
        if (cnt > topCount) {
          topCreator = name;
          topCount = cnt;
        }
      });
      return {
        id: g.id,
        title: formatSeriesTitle(g.id, g.videos),
        creator: topCreator,
        count: g.videos.length,
        watchedCount: g.watchedCount,
        thumbnail: g.firstThumb,
        totalKm: Math.round(g.totalKm),
        latestDateMs: g.latestDateMs
      };
    })
    .sort((a, b) => {
      if (b.latestDateMs !== a.latestDateMs) return b.latestDateMs - a.latestDateMs;
      return a.title.localeCompare(b.title);
    });
};

export const getters = {
  creators: computed(() => {
    const set = new Set();
    (store.videos || []).forEach((v) => {
      if (v?.creator) set.add(String(v.creator).trim());
    });
    return [...set].sort((a, b) => a.localeCompare(b));
  }),

  countries: computed(() => {
    const set = new Set();
    (store.videos || []).forEach((v) => {
      const c = String(v?.location?.country || '').trim();
      if (c) set.add(c);
    });
    return [...set].sort((a, b) => a.localeCompare(b));
  }),

  existingVideoIds: computed(() => {
    const ids = new Set();
    (store.videos || []).forEach((v) => {
      if (v?.youtube_id) ids.add(String(v.youtube_id));
    });
    return ids;
  }),

  seriesList: computed(() => {
    let source = store.videos || [];
    if (store.selectedCreator) {
      source = source.filter((v) => v.creator === store.selectedCreator);
    }
    if (store.selectedCountry) {
      source = source.filter((v) => v.location?.country === store.selectedCountry);
    }
    const list = buildSeriesObjects(source);
    const q = store.searchQuery.trim().toLowerCase();
    if (!q) return list;

    const tokens = q.split(/\s+/).filter(Boolean);
    return list.filter((s) => {
      const seriesMeta = `${s.title} ${s.id} ${s.creator}`.toLowerCase();
      if (tokens.every((t) => seriesMeta.includes(t))) return true;
      return source.some((v) => v.series_id === s.id && matchesSearch(v, store.searchQuery));
    });
  }),

  activeSeries: computed(() => {
    if (!store.activeSeriesId) return null;
    const allInSeries = (store.videos || []).filter((v) => v.series_id === store.activeSeriesId);
    if (!allInSeries.length) return null;
    return buildSeriesObjects(allInSeries)[0] || null;
  }),

  activeExpFilterCount: computed(() => {
    const f = store.expFilters;
    if (!f) return 0;
    return (
      (f.season ? 1 : 0) +
      (f.difficulty ? 1 : 0) +
      (Array.isArray(f.landscape) ? f.landscape.length : 0) +
      (Array.isArray(f.weather) ? f.weather.length : 0)
    );
  }),

  hasAnyActiveFilter: computed(() => {
    return Boolean(
      store.selectedCreator ||
        store.selectedCountry ||
        store.searchQuery.trim() ||
        getters.activeExpFilterCount.value > 0
    );
  }),

  filteredVideos: computed(() => {
    const all = (store.videos || []).map(enrichVideo);
    const isSeriesView = Boolean(store.activeSeriesId);

    const applyCommonFilters = (items, { skipCreator = false } = {}) =>
      items.filter((v) => {
        if (!skipCreator && store.selectedCreator && v.creator !== store.selectedCreator) {
          return false;
        }
        if (store.selectedCountry && v.location?.country !== store.selectedCountry) {
          return false;
        }
        if (!matchesSearch(v, store.searchQuery)) return false;
        if (!matchesExpFilters(v, store.expFilters)) return false;
        return true;
      });

    if (isSeriesView) {
      const inSeries = all.filter((v) => v.series_id === store.activeSeriesId);
      const filtered = applyCommonFilters(inSeries, { skipCreator: true });
      const effectiveSort = explicitSortInSeries ? store.sortBy : 'order';
      return sortVideos(filtered, effectiveSort, true);
    }

    if (store.filter === 'Series') {
      return [];
    }

    if (store.filter === 'History') {
      const byKey = new Map();
      all.forEach((v) => {
        const key = getVideoKey(v);
        if (key) byKey.set(key, v);
      });

      const ordered = [];
      const seen = new Set();

      // 1. Local recently opened history (most recent first)
      (store.localHistoryIds || []).forEach((id) => {
        const key = String(id);
        if (seen.has(key)) return;
        const vid = byKey.get(key);
        if (vid) {
          seen.add(key);
          ordered.push(vid);
        }
      });

      // 2. Cloud watched entries sorted by timestamp descending
      const watchedEntries = Object.entries(store.userWatched || {})
        .filter(([k, val]) => Boolean(val) && !seen.has(k))
        .sort(([, a], [, b]) => {
          const tA = typeof a === 'number' ? a : normalizeDateMs(a);
          const tB = typeof b === 'number' ? b : normalizeDateMs(b);
          return tB - tA;
        });

      watchedEntries.forEach(([k]) => {
        const vid = byKey.get(k);
        if (vid) {
          seen.add(k);
          ordered.push(vid);
        }
      });

      const filtered = applyCommonFilters(ordered);
      if (sortOverriddenInHistory && store.sortBy) {
        return sortVideos(filtered, store.sortBy, false);
      }
      return filtered;
    }

    if (store.filter === 'Bookmarked') {
      const saved = all.filter((v) => v.isBookmarked);
      return sortVideos(applyCommonFilters(saved), store.sortBy, false);
    }

    // Default: 'All'
    return sortVideos(applyCommonFilters(all), store.sortBy, false);
  }),

  paginatedVideos: computed(() => {
    return getters.filteredVideos.value.slice(0, store.visibleCount);
  }),

  hasMoreVideos: computed(() => {
    return getters.filteredVideos.value.length > store.visibleCount;
  }),

  nextEpisode: computed(() => {
    const cur = store.currentVideo;
    if (!cur?.series_id) return null;
    const curOrder = Number(cur.series_info?.order) || 0;
    const curKey = getVideoKey(cur);
    const ordered = (store.videos || [])
      .filter((v) => v.series_id === cur.series_id)
      .sort(compareByEpisodeOrder);

    if (curOrder > 0) {
      const next = ordered.find((v) => (Number(v.series_info?.order) || 0) > curOrder && getVideoKey(v) !== curKey);
      if (next) return enrichVideo(next);
    }
    const idx = ordered.findIndex((v) => getVideoKey(v) === curKey);
    if (idx >= 0 && idx + 1 < ordered.length) return enrichVideo(ordered[idx + 1]);
    return null;
  }),

  upNextVideos: computed(() => {
    const cur = store.currentVideo;
    if (!cur) return [];
    const curKey = getVideoKey(cur);
    const others = (store.videos || []).filter((v) => getVideoKey(v) !== curKey);

    if (cur.series_id) {
      const curOrder = Number(cur.series_info?.order) || 0;
      const inSeries = others
        .filter((v) => v.series_id === cur.series_id)
        .sort(compareByEpisodeOrder);

      if (curOrder > 0) {
        const after = inSeries.filter((v) => (Number(v.series_info?.order) || 0) > curOrder);
        const before = inSeries.filter((v) => (Number(v.series_info?.order) || 0) <= curOrder);
        return [...after, ...before].map(enrichVideo);
      }
      return inSeries.map(enrichVideo);
    }

    const curCountry = String(cur.location?.country || '').toLowerCase();
    const curCreator = String(cur.creator || '').toLowerCase();

    const scored = others.map((v) => {
      const sameCountry = curCountry && String(v.location?.country || '').toLowerCase() === curCountry;
      const sameCreator = curCreator && String(v.creator || '').toLowerCase() === curCreator;
      const score = (sameCountry ? 2 : 0) + (sameCreator ? 1 : 0);
      return { v, score, ms: normalizeDateMs(v.date_added) };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.ms - a.ms;
    });

    return scored.slice(0, 12).map((item) => enrichVideo(item.v));
  })
};

export const actions = {
  setVideo(video) {
    if (!video) {
      store.currentVideo = null;
      syncUrl(false);
      return;
    }
    store.currentVideo = enrichVideo(video);
    recordHistoryAndAnalytics(video);
    syncUrl(false);
    if (hasBrowser) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  },

  closeVideo() {
    actions.setVideo(null);
  },

  setFilter(tab) {
    const allowed = new Set(['All', 'Series', 'Bookmarked', 'History']);
    const next = allowed.has(tab) ? tab : 'All';
    store.filter = next;
    store.activeSeriesId = null;
    store.currentVideo = null;
    store.visibleCount = PAGE_SIZE;
    explicitSortInSeries = false;
    sortOverriddenInHistory = false;
    if (next !== 'Series' && store.sortBy === 'order') {
      store.sortBy = 'newest';
    }
    syncUrl(false);
  },

  setSeries(seriesId) {
    const id = seriesId ? String(seriesId).trim() : null;
    store.activeSeriesId = id;
    store.currentVideo = null;
    store.visibleCount = PAGE_SIZE;
    if (id) {
      store.filter = 'Series';
      explicitSortInSeries = false;
      store.sortBy = 'order';
    } else {
      explicitSortInSeries = false;
      if (store.sortBy === 'order') store.sortBy = 'newest';
    }
    syncUrl(false);
    if (hasBrowser) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  },

  setSearch(q) {
    store.searchQuery = String(q ?? '');
    store.visibleCount = PAGE_SIZE;
    syncUrl(true);
  },

  setCreator(creator) {
    store.selectedCreator = String(creator || '');
    store.visibleCount = PAGE_SIZE;
    syncUrl(true);
  },

  setCountry(country) {
    store.selectedCountry = String(country || '');
    store.visibleCount = PAGE_SIZE;
    syncUrl(true);
  },

  setSort(sort) {
    const raw = String(sort || 'newest').toLowerCase();
    const val = VALID_SORTS.has(raw) ? raw : 'newest';
    store.sortBy = val;
    if (store.activeSeriesId) explicitSortInSeries = true;
    if (store.filter === 'History') sortOverriddenInHistory = true;
    store.visibleCount = PAGE_SIZE;
    syncUrl(true);
  },

  setExpFilters(nextFilters) {
    store.expFilters = {
      season: String(nextFilters?.season || ''),
      difficulty: String(nextFilters?.difficulty || ''),
      landscape: Array.isArray(nextFilters?.landscape) ? [...nextFilters.landscape] : [],
      weather: Array.isArray(nextFilters?.weather) ? [...nextFilters.weather] : []
    };
    store.visibleCount = PAGE_SIZE;
  },

  resetAllFilters() {
    store.selectedCreator = '';
    store.selectedCountry = '';
    store.searchQuery = '';
    store.expFilters = {
      season: '',
      difficulty: '',
      landscape: [],
      weather: []
    };
    store.visibleCount = PAGE_SIZE;
    if (store.activeSeriesId) {
      explicitSortInSeries = false;
      store.sortBy = 'order';
    } else {
      store.sortBy = 'newest';
      sortOverriddenInHistory = false;
    }
    syncUrl(true);
  },

  loadMore() {
    store.visibleCount += PAGE_SIZE;
  },

  getRandomVideo() {
    const pool = store.videos || [];
    if (!pool.length) return null;
    const curKey = store.currentVideo ? getVideoKey(store.currentVideo) : '';
    const candidates = pool.length > 1 ? pool.filter((v) => getVideoKey(v) !== curKey) : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    if (picked) {
      if (store.activeSeriesId && picked.series_id !== store.activeSeriesId) {
        store.activeSeriesId = null;
        explicitSortInSeries = false;
        if (store.filter === 'Series') {
          store.filter = 'All';
          if (store.sortBy === 'order') store.sortBy = 'newest';
        }
      }
      actions.setVideo(picked);
    }
    return picked || null;
  },

  isWatched(video) {
    const key = getVideoKey(video);
    return Boolean(key && store.userWatched?.[key]);
  },

  isBookmarked(video) {
    const key = getVideoKey(video);
    return Boolean(key && store.userBookmarks?.[key]);
  },

  async toggleWatch(video) {
    const key = getVideoKey(video);
    if (!key) return false;
    const prev = { ...(store.userWatched || {}) };
    const next = { ...prev };
    if (next[key]) {
      delete next[key];
    } else {
      next[key] = Date.now();
    }
    store.userWatched = next;
    if (store.currentVideo && getVideoKey(store.currentVideo) === key) {
      store.currentVideo = { ...store.currentVideo, watched: Boolean(next[key]) };
    }
    if (!store.userId) return true;
    try {
      await setDoc(doc(db, 'users', store.userId), { watched: next }, { mergeFields: ['watched'] });
      return true;
    } catch {
      store.userWatched = prev;
      if (store.currentVideo && getVideoKey(store.currentVideo) === key) {
        store.currentVideo = { ...store.currentVideo, watched: Boolean(prev[key]) };
      }
      return false;
    }
  },

  async toggleBookmark(video) {
    const key = getVideoKey(video);
    if (!key) return false;
    const prev = { ...(store.userBookmarks || {}) };
    const next = { ...prev };
    if (next[key]) {
      delete next[key];
    } else {
      next[key] = true;
    }
    store.userBookmarks = next;
    if (store.currentVideo && getVideoKey(store.currentVideo) === key) {
      store.currentVideo = { ...store.currentVideo, isBookmarked: Boolean(next[key]) };
    }
    if (!store.userId) return true;
    try {
      await setDoc(
        doc(db, 'users', store.userId),
        { bookmarks: next },
        { mergeFields: ['bookmarks'] }
      );
      return true;
    } catch {
      store.userBookmarks = prev;
      if (store.currentVideo && getVideoKey(store.currentVideo) === key) {
        store.currentVideo = { ...store.currentVideo, isBookmarked: Boolean(prev[key]) };
      }
      return false;
    }
  },

  getPlaybackProgress(video) {
    const key = getVideoKey(video);
    if (!key) return null;
    const entry = store.playbackProgress?.[key];
    if (!entry || typeof entry !== 'object') return null;
    const seconds = Number(entry.seconds) || 0;
    const duration = Number(entry.duration) || 0;
    if (!shouldSaveProgress(seconds, duration)) return null;
    return {
      seconds: Math.floor(seconds),
      duration: Math.floor(duration),
      updatedAt: Number(entry.updatedAt) || 0,
      pct: computeProgressPct(seconds, duration)
    };
  },

  savePlaybackProgress(video, seconds, duration, { immediateSync = false } = {}) {
    const key = getVideoKey(video);
    if (!key) return;
    const sec = Math.floor(Number(seconds) || 0);
    const dur = Math.floor(Number(duration) || 0);

    // Clear saved timestamp once the video is essentially finished (>= 95% / last 15s)
    if (dur > 0 && (sec / dur >= 0.95 || (dur > 60 && dur - sec <= 15))) {
      actions.clearPlaybackProgress(video, { immediateSync });
      return;
    }

    if (!shouldSaveProgress(sec, dur)) return;

    const next = {
      ...(store.playbackProgress || {}),
      [key]: { seconds: sec, duration: dur, updatedAt: Date.now() }
    };
    store.playbackProgress = next;

    if (hasBrowser) {
      safeStorageSet(window.localStorage, PROGRESS_KEY, JSON.stringify(next));
    }

    const pushCloud = () => {
      if (!store.userId) return;
      setDoc(
        doc(db, 'users', store.userId),
        { progress: store.playbackProgress },
        { mergeFields: ['progress'] }
      ).catch(() => {
        // Non-fatal: localStorage still retains progress
      });
    };

    if (immediateSync) {
      if (progressSyncTimer) {
        clearTimeout(progressSyncTimer);
        progressSyncTimer = null;
      }
      pushCloud();
    } else if (!progressSyncTimer) {
      progressSyncTimer = setTimeout(() => {
        progressSyncTimer = null;
        pushCloud();
      }, 10000);
    }
  },

  clearPlaybackProgress(video, { immediateSync = true } = {}) {
    const key = getVideoKey(video);
    if (!key) return;
    const current = store.playbackProgress || {};
    if (!current[key]) return;

    const next = { ...current };
    delete next[key];
    store.playbackProgress = next;

    if (hasBrowser) {
      safeStorageSet(window.localStorage, PROGRESS_KEY, JSON.stringify(next));
    }

    if (immediateSync && store.userId) {
      if (progressSyncTimer) {
        clearTimeout(progressSyncTimer);
        progressSyncTimer = null;
      }
      setDoc(
        doc(db, 'users', store.userId),
        { progress: store.playbackProgress },
        { mergeFields: ['progress'] }
      ).catch(() => {
        // Non-fatal
      });
    }
  },

  async updateVideo(id, payload) {
    if (!id) throw new Error('Video document ID is required.');
    await updateDoc(doc(db, 'vlogs', String(id)), payload);
  },

  async deleteVideo(id) {
    if (!id) throw new Error('Video document ID is required.');
    await deleteDoc(doc(db, 'vlogs', String(id)));
    if (store.currentVideo && store.currentVideo.id === id) {
      actions.setVideo(null);
    }
  },

  retryLoad() {
    store.loadError = null;
    store.loading = true;
    isListeningVlogs = false;
    attachVlogsListener();
  },

  async verifyAdminSession() {
    const token =
      store.adminToken ||
      (hasBrowser ? safeStorageGet(window.sessionStorage, ADMIN_TOKEN_KEY) || '' : '');
    if (!token) {
      store.isAdminAuthed = false;
      store.adminToken = '';
      return false;
    }
    store.adminToken = token;

    try {
      const res = await fetch(ADMIN_AUTH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'verify' })
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        store.isAdminAuthed = true;
        if (data?.features && typeof data.features === 'object') {
          store.serverFeatures = {
            youtubeApi: Boolean(data.features.youtubeApi),
            geminiAi: Boolean(data.features.geminiAi)
          };
        }
        return true;
      }

      if (res.status === 401 || res.status === 403) {
        store.isAdminAuthed = false;
        store.adminToken = '';
        if (hasBrowser) safeStorageRemove(window.sessionStorage, ADMIN_TOKEN_KEY);
        return false;
      }

      // Transient server error (e.g. 500/503): keep token intact
      store.isAdminAuthed = false;
      return false;
    } catch {
      // Network error: keep token in sessionStorage and avoid crashing
      store.isAdminAuthed = false;
      return false;
    }
  },

  async loginAdmin(password) {
    try {
      const res = await fetch(ADMIN_AUTH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.token) {
        return {
          ok: false,
          error: data?.error || `Sign-in failed (HTTP ${res.status}).`
        };
      }
      store.adminToken = data.token;
      store.isAdminAuthed = true;
      if (data.features && typeof data.features === 'object') {
        store.serverFeatures = {
          youtubeApi: Boolean(data.features.youtubeApi),
          geminiAi: Boolean(data.features.geminiAi)
        };
      }
      if (hasBrowser) {
        safeStorageSet(window.sessionStorage, ADMIN_TOKEN_KEY, data.token);
      }
      return { ok: true, features: store.serverFeatures };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Network error while signing in.'
      };
    }
  },

  logoutAdmin() {
    store.isAdminAuthed = false;
    store.adminToken = '';
    store.editingVideo = null;
    if (hasBrowser) {
      safeStorageRemove(window.sessionStorage, ADMIN_TOKEN_KEY);
    }
  },

  openAdmin(videoToEdit = null) {
    store.editingVideo = videoToEdit || null;
    store.adminModalOpen = true;
  },

  closeAdmin() {
    store.adminModalOpen = false;
    store.editingVideo = null;
  }
};

const init = () => {
  if (initialized) return;
  initialized = true;

  if (hasBrowser) {
    const savedHistory = safeStorageGet(window.localStorage, HISTORY_KEY);
    if (savedHistory) {
      try {
        const parsed = JSON.parse(savedHistory);
        if (Array.isArray(parsed)) store.localHistoryIds = parsed.filter(Boolean);
      } catch {
        store.localHistoryIds = [];
      }
    }

    const savedProgress = safeStorageGet(window.localStorage, PROGRESS_KEY);
    if (savedProgress) {
      try {
        const parsed = JSON.parse(savedProgress);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          store.playbackProgress = parsed;
        }
      } catch {
        store.playbackProgress = {};
      }
    }

    const savedToken = safeStorageGet(window.sessionStorage, ADMIN_TOKEN_KEY);
    if (savedToken) {
      store.adminToken = savedToken;
      actions.verifyAdminSession();
    }

    applyUrlState(parseUrlState(window.location.search));

    window.addEventListener('popstate', () => {
      applyUrlState(parseUrlState(window.location.search));
    });
  }

  // Always attach public vlogs listener immediately so videos load fast even before auth resolves
  attachVlogsListener();

  try {
    onAuthStateChanged(auth, (user) => {
      if (user) {
        store.userId = user.uid;
        attachUserListener(user.uid);
      } else {
        signInAnonymously(auth).catch(() => {
          // Non-fatal: browsing still works without anonymous session
        });
      }
    });
  } catch {
    // Non-fatal if auth is unavailable
  }
};

init();