<script setup>
import { ref, computed, reactive, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import {
    doc, setDoc, collection,
    getDocs, deleteDoc, query, where
} from 'firebase/firestore';
import { db } from '../firebase/init';
import { store, getters, actions } from '../stores/vlogStore';
import {
    FILTER_OPTIONS,
    formatDateShort,
    formatDuration,
    formatSeriesTitle,
    getThumbnailUrls,
    matchesSearch,
    normalizeDateMs,
    normalizeLandscapeTag,
    normalizeWeatherTag
} from '../utils/videoFilters';
import { useCountry } from '../assets/useCountry';

const emit = defineEmits(['close']);
const { getFlag } = useCountry();

// ── Auth session (unified with vlogStore.js) ──────────────────
const checkingAuth = ref(false);
const sessionVerified = ref(false);
const passwordInput = ref('');
const showPassword = ref(false);
const authError = ref('');
const passwordEl = ref(null);

const isAuthed = computed(() => store.isAdminAuthed);
const serverYoutubeReady = computed(() => Boolean(store.serverFeatures?.youtubeApi));

const verifySessionOnOpen = async () => {
    if (store.isAdminAuthed) {
        sessionVerified.value = true;
        maybeOpenPreselectedEdit();
        return;
    }
    if (!store.adminToken) {
        await nextTick();
        passwordEl.value?.focus();
        return;
    }
    checkingAuth.value = true;
    try {
        const ok = await actions.verifyAdminSession();
        sessionVerified.value = ok;
        if (ok) {
            maybeOpenPreselectedEdit();
        } else if (!authError.value) {
            await nextTick();
            passwordEl.value?.focus();
        }
    } finally {
        checkingAuth.value = false;
    }
};

const tryLogin = async () => {
    if (!passwordInput.value.trim()) {
        authError.value = 'Please enter the admin password.';
        return;
    }
    checkingAuth.value = true;
    authError.value = '';
    try {
        const result = await actions.loginAdmin(passwordInput.value);
        if (!result?.ok) {
            authError.value = result?.error || 'Sign-in failed. Check ADMIN_PASSWORD on Netlify.';
            passwordInput.value = '';
            await nextTick();
            passwordEl.value?.focus();
            return;
        }
        sessionVerified.value = true;
        passwordInput.value = '';
        showPassword.value = false;
        maybeOpenPreselectedEdit();
    } finally {
        checkingAuth.value = false;
    }
};

const logout = () => {
    actions.logoutAdmin();
    sessionVerified.value = false;
    authError.value = '';
    passwordInput.value = '';
    showPassword.value = false;
    editingVideoId.value = null;
    confirmDeleteId.value = null;
};

// ── Tabs ──────────────────────────────────────────────────────
const TABS = [
    { id: 'sync', label: 'YouTube Sync', icon: 'fa-brands fa-youtube' },
    { id: 'manage', label: 'Manage Videos', icon: 'fa-solid fa-film' },
    { id: 'upload', label: 'JSON Upload', icon: 'fa-solid fa-arrow-up-from-bracket' },
    { id: 'clean', label: 'Clean Series', icon: 'fa-solid fa-broom' },
    { id: 'validate', label: 'Validate', icon: 'fa-solid fa-circle-check' }
];
const activeTab = ref('sync');

const isWidePanel = computed(() =>
    activeTab.value === 'manage' ||
    (activeTab.value === 'sync' && syncState.value === 'review')
);

const totalLibraryCount = computed(() => (store.videos || []).length);

// Series list for dropdowns (uses getters.seriesList when public filters are idle,
// or all videos from store.videos so stray search/creator filters never hide series in Admin).
const availableSeriesOptions = computed(() => {
    if (!getters.hasAnyActiveFilter.value) {
        return getters.seriesList.value;
    }
    const groups = new Map();
    (store.videos || []).forEach((v) => {
        const sid = String(v?.series_id || '').trim();
        if (!sid) return;
        if (!groups.has(sid)) {
            groups.set(sid, { id: sid, videos: [], count: 0 });
        }
        const g = groups.get(sid);
        g.videos.push(v);
        g.count += 1;
    });
    return [...groups.values()]
        .map((g) => ({
            id: g.id,
            title: formatSeriesTitle(g.id, g.videos),
            count: g.count
        }))
        .sort((a, b) => a.title.localeCompare(b.title));
});

const getThumb = (youtubeId) => getThumbnailUrls(youtubeId).legacy;
const failedThumbs = reactive(new Set());
const markThumbFailed = (youtubeId) => {
    if (youtubeId) failedThumbs.add(String(youtubeId));
};

// ── Utility helpers ───────────────────────────────────────────
const isFiniteCoord = (lat, lng) =>
    typeof lat === 'number' && Number.isFinite(lat) &&
    typeof lng === 'number' && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

const slugifySeriesId = (str) =>
    String(str || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);

const mergeExperience = (existingExp, incomingExp) => {
    const base = existingExp && typeof existingExp === 'object' ? existingExp : {};
    const inc = incomingExp && typeof incomingExp === 'object' ? incomingExp : {};

    const incSeason = String(inc.season || '').trim().toLowerCase();
    const baseSeason = String(base.season || '').trim().toLowerCase();

    const incDiff = Number(inc.difficulty_score);
    const baseDiff = Number(base.difficulty_score);
    const difficulty_score = Number.isFinite(incDiff) && incDiff > 0
        ? incDiff
        : Number.isFinite(baseDiff) && baseDiff > 0
            ? baseDiff
            : null;

    const incLandscape = Array.isArray(inc.landscape) ? inc.landscape.filter(Boolean) : [];
    const baseLandscape = Array.isArray(base.landscape) ? base.landscape.filter(Boolean) : [];

    const incWeather = Array.isArray(inc.weather) ? inc.weather.filter(Boolean) : [];
    const baseWeather = Array.isArray(base.weather) ? base.weather.filter(Boolean) : [];

    return {
        ...base,
        season: incSeason || baseSeason,
        difficulty_score,
        landscape: incLandscape.length > 0 ? incLandscape : baseLandscape,
        weather: incWeather.length > 0 ? incWeather : baseWeather
    };
};

// ─────────────────────────────────────────────────────────────
// TAB 1 — YOUTUBE SYNC
// ─────────────────────────────────────────────────────────────
const syncForm = reactive({
    url: '',
    seriesId: '',
    creatorName: '',
    maxVideos: 50,
    skipExisting: true
});
const syncState = ref('idle'); // idle | fetching | review | saving | done | error
const syncError = ref('');
const syncLoadingMore = ref(false);
const syncFetchStatus = reactive({ loaded: 0, totalResults: 0, page: 0, skippedExisting: 0 });
const syncMeta = reactive({
    playlistTitle: '',
    channelTitle: '',
    seriesId: '',
    total: 0,
    totalResults: 0,
    nextPageToken: '',
    hasMore: false
});
const syncDrafts = ref([]);
const expandedDescIds = reactive(new Set());
const saveProgress = reactive({ current: 0, total: 0, newCount: 0, updatedCount: 0 });

const existingIdSet = computed(() => getters.existingVideoIds.value);

const isExistingVideo = (youtubeId) =>
    Boolean(youtubeId && existingIdSet.value.has(String(youtubeId)));

const includedDrafts = computed(() => syncDrafts.value.filter((d) => d._include));
const draftNewCount = computed(() => syncDrafts.value.filter((d) => !isExistingVideo(d.youtube_id)).length);
const draftExistingCount = computed(() => syncDrafts.value.filter((d) => isExistingVideo(d.youtube_id)).length);
const allDraftsSelected = computed(() =>
    syncDrafts.value.length > 0 && syncDrafts.value.every((d) => d._include)
);

const toggleSelectAllDrafts = () => {
    const target = !allDraftsSelected.value;
    syncDrafts.value.forEach((d) => { d._include = target; });
};

const toggleDraftDesc = (youtubeId) => {
    if (expandedDescIds.has(youtubeId)) expandedDescIds.delete(youtubeId);
    else expandedDescIds.add(youtubeId);
};

const savePct = computed(() =>
    saveProgress.total > 0 ? Math.round((saveProgress.current / saveProgress.total) * 100) : 0
);

const mapDraftVideo = (v, idx, fallbackTitle) => ({
    ...v,
    title: String(v.title || '').trim(),
    description: String(v.description || ''),
    series_info: {
        order: Number(v.series_info?.order) || idx + 1,
        name: String(v.series_info?.name || fallbackTitle || syncForm.seriesId || '').trim()
    },
    location: {
        city: String(v.location?.city || ''),
        country: String(v.location?.country || ''),
        lat: isFiniteCoord(v.location?.lat, v.location?.lng) ? v.location.lat : null,
        lng: isFiniteCoord(v.location?.lat, v.location?.lng) ? v.location.lng : null
    },
    _include: true
});

const requestYouTubePage = async (pageToken = '', maxPerCall = 50) => {
    const res = await fetch('/api/youtube-sync', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${store.adminToken}`
        },
        body: JSON.stringify({
            url: syncForm.url.trim(),
            seriesId: syncForm.seriesId.trim(),
            creatorName: syncForm.creatorName.trim(),
            maxVideos: maxPerCall,
            pageToken
        })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
        logout();
        authError.value = 'Session expired — please sign in again.';
        syncState.value = 'idle';
        syncLoadingMore.value = false;
        return null;
    }
    if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to fetch videos from YouTube.');
    }
    return data;
};

const fetchFromYouTube = async ({ useNextPage = false, appendToReview = false } = {}) => {
    if (!syncForm.url.trim()) return;
    syncError.value = '';

    if (appendToReview) {
        syncLoadingMore.value = true;
    } else {
        syncState.value = 'fetching';
        syncDrafts.value = [];
        expandedDescIds.clear();
        syncFetchStatus.loaded = 0;
        syncFetchStatus.totalResults = 0;
        syncFetchStatus.page = 0;
        syncFetchStatus.skippedExisting = 0;
    }

    const fetchAllMode = syncForm.maxVideos === 'all';
    const targetCount = fetchAllMode ? 1000 : Math.max(1, Number(syncForm.maxVideos) || 50);
    const maxPages = fetchAllMode ? 20 : 12; // safety cap (up to 1,000 videos per run)

    let token = useNextPage ? syncMeta.nextPageToken : '';
    const collected = [];
    const seenIds = new Set(appendToReview ? syncDrafts.value.map((d) => String(d.youtube_id)) : []);
    let skipped = 0;
    let lastData = null;

    try {
        for (let page = 0; page < maxPages; page++) {
            const batchSize = fetchAllMode ? 50 : Math.min(50, Math.max(1, targetCount - collected.length));
            // Always fetch whole 50-item pages when skipping existing or paginating so pageToken stays clean
            const reqSize = syncForm.skipExisting || fetchAllMode || useNextPage ? 50 : batchSize;
            const data = await requestYouTubePage(token, reqSize);
            if (!data) return; // session expired handled

            lastData = data;
            syncFetchStatus.page += 1;
            if (data.totalResults) syncFetchStatus.totalResults = data.totalResults;

            const rawList = Array.isArray(data.videos) ? data.videos : [];
            rawList.forEach((v, idx) => {
                const vidId = String(v?.youtube_id || '').trim();
                if (!vidId || seenIds.has(vidId)) return;
                if (syncForm.skipExisting && isExistingVideo(vidId)) {
                    skipped += 1;
                    return;
                }
                seenIds.add(vidId);
                collected.push(mapDraftVideo(v, syncDrafts.value.length + collected.length + idx, data.playlistTitle));
            });

            syncFetchStatus.loaded = appendToReview
                ? syncDrafts.value.length + collected.length
                : collected.length;
            syncFetchStatus.skippedExisting += skipped;
            skipped = 0;

            token = String(data.nextPageToken || '');
            const hasMore = Boolean(data.hasMore && token);

            syncMeta.nextPageToken = token;
            syncMeta.hasMore = hasMore;
            if (data.playlistTitle) syncMeta.playlistTitle = data.playlistTitle;
            if (data.channelTitle) syncMeta.channelTitle = data.channelTitle;
            if (data.seriesId) syncMeta.seriesId = data.seriesId;
            if (data.totalResults) syncMeta.totalResults = data.totalResults;

            if (!hasMore) break;
            if (!fetchAllMode && collected.length >= targetCount) break;
            // For "Load next batch" without skipExisting, fetch exactly one page at a time
            if (appendToReview && !syncForm.skipExisting) break;
        }

        if (appendToReview) {
            syncDrafts.value = [...syncDrafts.value, ...collected];
            syncMeta.total = syncDrafts.value.length;
            if (!collected.length && !syncMeta.hasMore) {
                syncError.value = 'No more new videos found in this playlist or channel.';
            }
            syncLoadingMore.value = false;
            return;
        }

        syncDrafts.value = collected;
        syncMeta.total = syncDrafts.value.length;

        if (lastData?.seriesId) syncForm.seriesId = lastData.seriesId;
        if (!syncForm.creatorName && lastData?.channelTitle) syncForm.creatorName = lastData.channelTitle;

        if (!collected.length) {
            syncError.value = syncFetchStatus.skippedExisting > 0
                ? `All ${syncFetchStatus.skippedExisting} fetched videos are already in your library. Uncheck "Skip already saved videos" to re-sync them.`
                : 'No new public videos found in that playlist or channel.';
            syncState.value = 'error';
            return;
        }

        syncState.value = 'review';
    } catch (e) {
        syncError.value = e?.message || 'Could not fetch playlist.';
        if (appendToReview) {
            syncLoadingMore.value = false;
        } else {
            syncState.value = 'error';
        }
    }
};

const fetchNextBatch = () => fetchFromYouTube({ useNextPage: true, appendToReview: syncState.value === 'review' });

const saveSyncedVideos = async () => {
    const toSave = includedDrafts.value;
    if (!toSave.length) return;
    syncState.value = 'saving';
    syncError.value = '';
    saveProgress.current = 0;
    saveProgress.total = toSave.length;
    saveProgress.newCount = 0;
    saveProgress.updatedCount = 0;

    const existingById = new Map();
    (store.videos || []).forEach((v) => {
        if (v?.youtube_id) existingById.set(String(v.youtube_id), v);
    });

    try {
        const defaultSeriesId = slugifySeriesId(
            syncForm.seriesId.trim() || syncMeta.seriesId || String(toSave[0].series_id || '').trim()
        );
        syncForm.seriesId = defaultSeriesId;
        syncMeta.seriesId = defaultSeriesId;
        const fallbackSeriesName =
            syncMeta.playlistTitle ||
            formatSeriesTitle(defaultSeriesId, store.videos) ||
            defaultSeriesId;

        for (const d of toSave) {
            const vidId = String(d.youtube_id || '').trim();
            if (!vidId || vidId.includes('/')) {
                saveProgress.current++;
                continue;
            }
            const existing = existingById.get(vidId) || null;
            const targetDocId = existing?.id || vidId;
            const seriesId = defaultSeriesId || String(existing?.series_id || '').trim();
            const seriesName =
                String(d.series_info?.name || '').trim() ||
                String(existing?.series_info?.name || '').trim() ||
                fallbackSeriesName ||
                seriesId;

            // Preserve existing coordinates and hand-curated ride metadata when re-syncing
            const draftHasCoords = isFiniteCoord(d.location?.lat, d.location?.lng);
            const existingHasCoords = isFiniteCoord(existing?.location?.lat, existing?.location?.lng);
            const preservedLat = draftHasCoords
                ? d.location.lat
                : existingHasCoords
                    ? existing.location.lat
                    : null;
            const preservedLng = draftHasCoords
                ? d.location.lng
                : existingHasCoords
                    ? existing.location.lng
                    : null;

            const draftDistance = Number(d.distance_km) || 0;
            const existingDistance = Number(existing?.distance_km) || 0;

            const draftElev = Number(d.elevation?.max_m) || 0;
            const elevation = draftElev > 0
                ? { ...(existing?.elevation || {}), ...(d.elevation || {}), max_m: draftElev }
                : (existing?.elevation || { max_m: 0 });

            const experience = mergeExperience(existing?.experience, d.experience);

            const draftDesc = String(d.description || '').trim();
            const payload = {
                youtube_id: vidId,
                title: String(d.title || '').trim() || existing?.title || 'Untitled Video',
                creator: syncForm.creatorName.trim() || String(d.creator || '').trim() || existing?.creator || '',
                duration_min: Number(d.duration_min) || Number(existing?.duration_min) || 0,
                date_added: d.date_added || existing?.date_added || new Date().toISOString().split('T')[0],
                series_id: seriesId,
                series_info: {
                    order: Number(d.series_info?.order) || Number(existing?.series_info?.order) || 1,
                    name: seriesName
                },
                location: {
                    city: String(d.location?.city || '').trim() || existing?.location?.city || '',
                    country: String(d.location?.country || '').trim() || existing?.location?.country || '',
                    lat: preservedLat,
                    lng: preservedLng
                },
                distance_km: draftDistance > 0 ? draftDistance : existingDistance,
                elevation,
                experience,
                description: draftDesc || String(existing?.description || '')
            };

            if (Array.isArray(d.facts) && d.facts.length > 0) {
                payload.facts = d.facts;
            } else if (Array.isArray(existing?.facts) && existing.facts.length > 0) {
                payload.facts = existing.facts;
            }

            if (d.route_start?.coordinates && isFiniteCoord(d.route_start.coordinates[0], d.route_start.coordinates[1])) {
                payload.route_start = {
                    name: d.route_start_name || d.route_start.name || '',
                    coordinates: d.route_start.coordinates
                };
            } else if (existing?.route_start) {
                payload.route_start = existing.route_start;
            }

            await setDoc(doc(db, 'vlogs', targetDocId), payload);
            if (existing) saveProgress.updatedCount++;
            else saveProgress.newCount++;
            saveProgress.current++;
        }
        syncState.value = 'done';
    } catch (e) {
        syncError.value = 'Could not save to Firestore: ' + (e?.message || 'Unknown error.');
        syncState.value = 'review';
    }
};

const resetSync = () => {
    syncForm.url = '';
    syncForm.seriesId = '';
    syncForm.creatorName = '';
    syncMeta.playlistTitle = '';
    syncMeta.channelTitle = '';
    syncMeta.seriesId = '';
    syncMeta.total = 0;
    syncMeta.totalResults = 0;
    syncMeta.nextPageToken = '';
    syncMeta.hasMore = false;
    syncFetchStatus.loaded = 0;
    syncFetchStatus.totalResults = 0;
    syncFetchStatus.page = 0;
    syncFetchStatus.skippedExisting = 0;
    syncLoadingMore.value = false;
    syncState.value = 'idle';
    syncError.value = '';
    syncDrafts.value = [];
    expandedDescIds.clear();
    saveProgress.current = 0;
    saveProgress.total = 0;
    saveProgress.newCount = 0;
    saveProgress.updatedCount = 0;
};

const jumpToManage = (seriesId = '') => {
    activeTab.value = 'manage';
    if (seriesId) manageSeriesFilter.value = seriesId;
};

// ─────────────────────────────────────────────────────────────
// TAB 2 — MANAGE VIDEOS (Browse, Search, Edit, Inline Delete)
// ─────────────────────────────────────────────────────────────
const manageQuery = ref('');
const manageSeriesFilter = ref('');
const manageLimit = ref(50);
const manageFeedback = reactive({ type: '', msg: '' });
const confirmDeleteId = ref(null);
const deletingId = ref(null);

const editingVideoId = ref(null);
const savingEdit = ref(false);
const editError = ref('');
const editForm = reactive({
    title: '',
    creator: '',
    city: '',
    country: '',
    duration_min: 0,
    date_added: '',
    series_id: '',
    series_name: '',
    order: 0,
    distance_km: 0,
    elevation_max: 0,
    season: '',
    difficulty_score: '',
    landscape: [],
    weather: [],
    description: '',
    factsText: ''
});

const allSortedVideos = computed(() =>
    [...(store.videos || [])].sort((a, b) => {
        const diff = normalizeDateMs(b?.date_added) - normalizeDateMs(a?.date_added);
        if (diff !== 0) return diff;
        return String(a?.title || '').localeCompare(String(b?.title || ''));
    })
);

const filteredManageVideos = computed(() =>
    allSortedVideos.value.filter((v) => {
        if (manageSeriesFilter.value && v.series_id !== manageSeriesFilter.value) return false;
        if (!matchesSearch(v, manageQuery.value)) return false;
        return true;
    })
);

const displayedManageVideos = computed(() =>
    filteredManageVideos.value.slice(0, manageLimit.value)
);

const hasMoreManage = computed(() =>
    filteredManageVideos.value.length > manageLimit.value
);

watch([manageQuery, manageSeriesFilter], () => {
    manageLimit.value = 50;
});

const resetManageFilters = () => {
    manageQuery.value = '';
    manageSeriesFilter.value = '';
    manageLimit.value = 50;
};

const clearManageFeedback = () => {
    manageFeedback.type = '';
    manageFeedback.msg = '';
};

const openVideoFromAdmin = (video) => {
    actions.setVideo(video);
    emit('close');
};

const startEditVideo = (video) => {
    if (!video) return;
    const docId = String(video.id || video.youtube_id || '');
    if (!docId) return;

    clearManageFeedback();
    confirmDeleteId.value = null;
    editError.value = '';
    editingVideoId.value = docId;

    editForm.title = String(video.title || '');
    editForm.creator = String(video.creator || '');
    editForm.city = String(video.location?.city || '');
    editForm.country = String(video.location?.country || '');
    editForm.duration_min = Number(video.duration_min) || 0;
    if (typeof video.date_added === 'string') {
        editForm.date_added = video.date_added.trim().slice(0, 10);
    } else {
        const ms = normalizeDateMs(video.date_added);
        editForm.date_added = ms ? new Date(ms).toISOString().slice(0, 10) : '';
    }
    editForm.series_id = String(video.series_id || '');
    editForm.series_name = String(video.series_info?.name || '');
    editForm.order = Number(video.series_info?.order) || 0;
    editForm.distance_km = Number(video.distance_km) || 0;
    editForm.elevation_max = Number(video.elevation?.max_m) || 0;
    editForm.season = String(video.experience?.season || '').trim().toLowerCase();
    editForm.difficulty_score = Number(video.experience?.difficulty_score) > 0
        ? String(video.experience.difficulty_score)
        : '';
    editForm.landscape = Array.isArray(video.experience?.landscape)
        ? [...video.experience.landscape]
        : [];
    editForm.weather = Array.isArray(video.experience?.weather)
        ? [...video.experience.weather]
        : [];
    editForm.description = String(video.description || '');
    editForm.factsText = Array.isArray(video.facts) ? video.facts.join('\n') : '';
};

const cancelEditVideo = () => {
    editingVideoId.value = null;
    editError.value = '';
};

const editingVideoRecord = computed(() => {
    if (!editingVideoId.value) return null;
    return (store.videos || []).find(
        (v) => String(v.id || v.youtube_id) === editingVideoId.value
    ) || null;
});

const difficultyLabel = computed(() => {
    const score = Number(editForm.difficulty_score);
    if (!Number.isFinite(score) || score <= 0) return '';
    if (score <= 3) return 'Easy';
    if (score <= 6) return 'Moderate';
    return 'Hard';
});

const isTagSelected = (list, label, normalizer) => {
    const want = normalizer(label);
    return list.some((item) => normalizer(item) === want);
};

const toggleLandscapeChip = (label) => {
    const target = normalizeLandscapeTag(label);
    const idx = editForm.landscape.findIndex((item) => normalizeLandscapeTag(item) === target);
    if (idx >= 0) editForm.landscape.splice(idx, 1);
    else editForm.landscape.push(target);
};

const toggleWeatherChip = (label) => {
    const target = normalizeWeatherTag(label);
    const idx = editForm.weather.findIndex((item) => normalizeWeatherTag(item) === target);
    if (idx >= 0) editForm.weather.splice(idx, 1);
    else editForm.weather.push(target);
};

const saveVideoEdit = async () => {
    const id = editingVideoId.value;
    if (!id) return;
    if (!editForm.title.trim() || !editForm.creator.trim()) {
        editError.value = 'Title and creator are required.';
        return;
    }

    const existing = editingVideoRecord.value;
    savingEdit.value = true;
    editError.value = '';

    try {
        const diffRaw = editForm.difficulty_score === '' ? null : Number(editForm.difficulty_score);
        const diffScore = diffRaw && Number.isFinite(diffRaw)
            ? Math.min(10, Math.max(1, Math.round(diffRaw)))
            : null;

        const cleanFacts = editForm.factsText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);

        const trimmedSeriesId = editForm.series_id.trim();
        const payload = {
            title: editForm.title.trim(),
            creator: editForm.creator.trim(),
            duration_min: Math.max(0, Number(editForm.duration_min) || 0),
            date_added: editForm.date_added.trim() || existing?.date_added || new Date().toISOString().split('T')[0],
            series_id: trimmedSeriesId,
            series_info: {
                ...(existing?.series_info || {}),
                order: Math.max(0, Number(editForm.order) || 0),
                name: editForm.series_name.trim() || (trimmedSeriesId ? formatSeriesTitle(trimmedSeriesId, store.videos) : '')
            },
            location: {
                ...(existing?.location || {}),
                city: editForm.city.trim(),
                country: editForm.country.trim()
            },
            distance_km: Math.max(0, Number(editForm.distance_km) || 0),
            elevation: {
                ...(existing?.elevation || {}),
                max_m: Math.max(0, Number(editForm.elevation_max) || 0)
            },
            experience: {
                ...(existing?.experience || {}),
                season: editForm.season,
                difficulty_score: diffScore,
                landscape: [...editForm.landscape],
                weather: [...editForm.weather]
            },
            description: editForm.description.trim(),
            facts: cleanFacts
        };

        await actions.updateVideo(id, payload);
        manageFeedback.type = 'success';
        manageFeedback.msg = `Updated "${payload.title}".`;
        editingVideoId.value = null;
    } catch (e) {
        editError.value = 'Failed to save changes: ' + (e?.message || 'Unknown error.');
    } finally {
        savingEdit.value = false;
    }
};

const requestDelete = (video) => {
    const id = String(video.id || video.youtube_id || '');
    confirmDeleteId.value = confirmDeleteId.value === id ? null : id;
};

const confirmDeleteVideo = async (video) => {
    const id = String(video.id || video.youtube_id || '');
    if (!id) return;
    deletingId.value = id;
    clearManageFeedback();
    try {
        await actions.deleteVideo(id);
        confirmDeleteId.value = null;
        if (editingVideoId.value === id) editingVideoId.value = null;
        manageFeedback.type = 'success';
        manageFeedback.msg = `Deleted "${video.title || id}".`;
    } catch (e) {
        manageFeedback.type = 'error';
        manageFeedback.msg = 'Delete failed: ' + (e?.message || 'Unknown error.');
    } finally {
        deletingId.value = null;
    }
};

const maybeOpenPreselectedEdit = () => {
    if (!store.editingVideo || !store.isAdminAuthed) return;
    activeTab.value = 'manage';
    startEditVideo(store.editingVideo);
};

// ─────────────────────────────────────────────────────────────
// TAB 3 — JSON UPLOAD
// ─────────────────────────────────────────────────────────────
const uploadJson = ref('');
const uploadState = ref('idle'); // idle | analyzing | confirm | uploading | done | error
const uploadError = ref('');
const uploadAnalysis = reactive({
    data: [],
    toDelete: [],
    newItems: [],
    updateItems: [],
    events: []
});
const uploadProgress = reactive({ current: 0, total: 0 });

const uploadPct = computed(() =>
    uploadProgress.total > 0 ? Math.round((uploadProgress.current / uploadProgress.total) * 100) : 0
);

const parseUploadJson = () => {
    try {
        const parsed = JSON.parse(uploadJson.value);
        if (!Array.isArray(parsed)) throw new Error('Data must be a JSON array [ ... ].');
        return parsed;
    } catch (e) {
        throw new Error('Invalid JSON: ' + e.message);
    }
};

const analyzeUpload = async () => {
    uploadState.value = 'analyzing';
    uploadError.value = '';
    uploadAnalysis.data = [];
    uploadAnalysis.toDelete = [];
    uploadAnalysis.newItems = [];
    uploadAnalysis.updateItems = [];
    uploadAnalysis.events = [];

    try {
        const data = parseUploadJson();
        if (!data.length) throw new Error('JSON array is empty.');

        const today = new Date().toISOString().split('T')[0];
        const invalidIdItems = data.filter((v) => {
            if (typeof v?.youtube_id !== 'string') return true;
            const trimmed = v.youtube_id.trim();
            return !trimmed || trimmed.includes('/');
        });
        if (invalidIdItems.length) {
            throw new Error(
                `${invalidIdItems.length} item(s) have a missing, empty, or invalid "youtube_id" (cannot contain "/").`
            );
        }

        const normalized = data.map((item) => ({
            ...item,
            youtube_id: item.youtube_id.trim(),
            date_added: item?.date_added || today
        }));

        const snapshot = await getDocs(collection(db, 'vlogs'));
        const existing = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        const existingById = new Map(existing.map((docItem) => [docItem.youtube_id || docItem.id, docItem]));

        const toDelete = [];
        const newItems = [];
        const updateItems = [];
        const events = [];

        normalized.forEach((newV) => {
            const existingSameId = existingById.get(newV.youtube_id);
            if (existingSameId) {
                updateItems.push(newV);
                events.push({
                    type: 'update',
                    title: newV.title || newV.youtube_id,
                    detail: `Updates existing doc (${newV.youtube_id})`
                });
            } else {
                newItems.push(newV);
                events.push({
                    type: 'new',
                    title: newV.title || newV.youtube_id,
                    detail: newV.series_id
                        ? `New in ${newV.series_id}${Number(newV.series_info?.order) > 0 ? ` · Ep ${Number(newV.series_info.order)}` : ''}`
                        : 'New standalone video'
                });
            }

            const newOrder = Number(newV.series_info?.order);
            if (newV.series_id && Number.isFinite(newOrder) && newOrder > 0) {
                const slotMatch = existing.find((old) => {
                    const oldOrder = Number(old.series_info?.order);
                    return (
                        old.series_id === newV.series_id &&
                        Number.isFinite(oldOrder) &&
                        oldOrder === newOrder &&
                        old.youtube_id !== newV.youtube_id
                    );
                });
                if (slotMatch && !toDelete.some((d) => d.id === slotMatch.id)) {
                    toDelete.push({
                        id: slotMatch.id,
                        title: slotMatch.title || slotMatch.id,
                        series_id: slotMatch.series_id,
                        order: Number(slotMatch.series_info?.order)
                    });
                    events.push({
                        type: 'conflict',
                        title: slotMatch.title || slotMatch.id,
                        detail: `Replaces slot Ep ${Number(slotMatch.series_info?.order)} in ${slotMatch.series_id}`
                    });
                }
            }
        });

        uploadAnalysis.data = normalized;
        uploadAnalysis.toDelete = toDelete;
        uploadAnalysis.newItems = newItems;
        uploadAnalysis.updateItems = updateItems;
        uploadAnalysis.events = events;
        uploadState.value = 'confirm';
    } catch (e) {
        uploadError.value = e?.message || 'Analysis failed.';
        uploadState.value = 'error';
    }
};

const runUpload = async () => {
    uploadState.value = 'uploading';
    uploadError.value = '';
    uploadProgress.current = 0;
    uploadProgress.total = uploadAnalysis.data.length;

    try {
        for (const item of uploadAnalysis.toDelete) {
            await deleteDoc(doc(db, 'vlogs', item.id));
        }
        for (const video of uploadAnalysis.data) {
            await setDoc(doc(db, 'vlogs', video.youtube_id), video);
            uploadProgress.current++;
        }
        uploadState.value = 'done';
    } catch (e) {
        uploadError.value = 'Upload failed: ' + (e?.message || 'Unknown error.');
        uploadState.value = 'error';
    }
};

const resetUpload = () => {
    uploadJson.value = '';
    uploadState.value = 'idle';
    uploadError.value = '';
    uploadAnalysis.data = [];
    uploadAnalysis.toDelete = [];
    uploadAnalysis.newItems = [];
    uploadAnalysis.updateItems = [];
    uploadAnalysis.events = [];
    uploadProgress.current = 0;
    uploadProgress.total = 0;
};

// ─────────────────────────────────────────────────────────────
// TAB 4 — CLEAN SERIES
// ─────────────────────────────────────────────────────────────
const cleanSeriesId = ref('');
const cleanState = ref('idle'); // idle | searching | confirm | deleting | done | error
const cleanError = ref('');
const cleanFound = ref([]);
const cleanProgress = reactive({ current: 0, total: 0 });
const lastCleanedSeries = ref('');

const cleanPct = computed(() =>
    cleanProgress.total > 0 ? Math.round((cleanProgress.current / cleanProgress.total) * 100) : 0
);

const cleanDropdownValue = computed({
    get() {
        return availableSeriesOptions.value.some((s) => s.id === cleanSeriesId.value)
            ? cleanSeriesId.value
            : '';
    },
    set(val) {
        cleanSeriesId.value = val;
        cleanError.value = '';
    }
});

const searchSeries = async () => {
    const sid = cleanSeriesId.value.trim();
    if (!sid) {
        cleanError.value = 'Select a series or enter a series ID first.';
        cleanState.value = 'error';
        return;
    }
    cleanState.value = 'searching';
    cleanError.value = '';
    cleanFound.value = [];

    try {
        const q = query(collection(db, 'vlogs'), where('series_id', '==', sid));
        const snap = await getDocs(q);
        if (snap.empty) {
            cleanError.value = `No videos found with series_id "${sid}".`;
            cleanState.value = 'error';
            return;
        }
        cleanFound.value = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (Number(a.series_info?.order) || 9999) - (Number(b.series_info?.order) || 9999));
        cleanState.value = 'confirm';
    } catch (e) {
        cleanError.value = 'Search failed: ' + (e?.message || 'Unknown error.');
        cleanState.value = 'error';
    }
};

const runClean = async () => {
    cleanState.value = 'deleting';
    cleanError.value = '';
    cleanProgress.current = 0;
    cleanProgress.total = cleanFound.value.length;
    lastCleanedSeries.value = cleanSeriesId.value.trim();

    try {
        for (const v of cleanFound.value) {
            await deleteDoc(doc(db, 'vlogs', v.id));
            cleanProgress.current++;
        }
        cleanState.value = 'done';
    } catch (e) {
        cleanError.value = 'Delete failed: ' + (e?.message || 'Unknown error.');
        cleanState.value = 'error';
    }
};

const resetClean = () => {
    cleanSeriesId.value = '';
    cleanState.value = 'idle';
    cleanError.value = '';
    cleanFound.value = [];
    cleanProgress.current = 0;
    cleanProgress.total = 0;
    lastCleanedSeries.value = '';
};

// ─────────────────────────────────────────────────────────────
// TAB 5 — VALIDATE JSON
// ─────────────────────────────────────────────────────────────
const validateJson = ref('');
const validateDone = ref(false);
const validateResult = reactive({
    okCount: 0,
    warnCount: 0,
    errCount: 0,
    items: [] // { status: 'error' | 'warn' | 'ok', label, message }
});

const REQUIRED_FIELDS = ['youtube_id', 'title', 'creator'];
const RECOMMENDED_FIELDS = ['series_id', 'series_info', 'location', 'description', 'duration_min', 'date_added'];

const runValidate = () => {
    validateResult.okCount = 0;
    validateResult.warnCount = 0;
    validateResult.errCount = 0;
    validateResult.items = [];
    validateDone.value = false;

    try {
        const data = JSON.parse(validateJson.value);
        if (!Array.isArray(data)) {
            throw new Error('Root value must be a JSON array [ ... ].');
        }
        if (data.length === 0) {
            validateResult.errCount = 1;
            validateResult.items.push({
                status: 'error',
                label: 'Empty array',
                message: 'Add at least one video object to validate.'
            });
            validateDone.value = true;
            return;
        }

        const seenIds = new Map();
        data.forEach((v, i) => {
            const label = `[${i}] ${v?.title || v?.youtube_id || 'untitled'}`;
            if (!v || typeof v !== 'object' || Array.isArray(v)) {
                validateResult.errCount++;
                validateResult.items.push({
                    status: 'error',
                    label,
                    message: 'Entry must be a JSON object.'
                });
                return;
            }

            const missing = REQUIRED_FIELDS.filter((f) => {
                const val = v[f];
                return typeof val !== 'string' || val.trim() === '';
            });
            const missingRec = RECOMMENDED_FIELDS.filter((f) => {
                const val = v[f];
                if (val === undefined || val === null || val === '') return true;
                if (f === 'location' && typeof val === 'object') {
                    return !String(val.city || '').trim() && !String(val.country || '').trim();
                }
                if (typeof val === 'object' && Object.keys(val).length === 0) return true;
                return false;
            });

            const vid = typeof v.youtube_id === 'string' ? v.youtube_id.trim() : '';
            const isBatchDup = vid && seenIds.has(vid);
            if (vid && !seenIds.has(vid)) seenIds.set(vid, i);

            if (missing.length) {
                validateResult.errCount++;
                validateResult.items.push({
                    status: 'error',
                    label,
                    message: `Missing required: ${missing.join(', ')}`
                });
            } else if (isBatchDup) {
                validateResult.warnCount++;
                validateResult.items.push({
                    status: 'warn',
                    label,
                    message: `Duplicate youtube_id "${vid}" (already at index [${seenIds.get(vid)}])`
                });
            } else if (missingRec.length) {
                validateResult.warnCount++;
                validateResult.items.push({
                    status: 'warn',
                    label,
                    message: `Missing recommended: ${missingRec.join(', ')}`
                });
            } else {
                validateResult.okCount++;
                validateResult.items.push({
                    status: 'ok',
                    label,
                    message: 'All required and recommended fields present'
                });
            }
        });

        validateDone.value = true;
    } catch (e) {
        validateResult.errCount = 1;
        validateResult.items.push({
            status: 'error',
            label: 'JSON syntax error',
            message: e?.message || 'Unable to parse JSON.'
        });
        validateDone.value = true;
    }
};

const sendToUpload = () => {
    uploadJson.value = validateJson.value;
    uploadState.value = 'idle';
    uploadError.value = '';
    activeTab.value = 'upload';
};

// ── Keyboard & scroll lock ────────────────────────────────────
const handleKeydown = (e) => {
    if (e.key !== 'Escape') return;
    if (confirmDeleteId.value) {
        confirmDeleteId.value = null;
        return;
    }
    if (editingVideoId.value) {
        cancelEditVideo();
        return;
    }
    emit('close');
};

let prevBodyOverflow = '';

watch(() => store.editingVideo, (val) => {
    if (val && store.isAdminAuthed) {
        maybeOpenPreselectedEdit();
    }
});

onMounted(() => {
    prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeydown);
    verifySessionOnOpen();
    if (store.isAdminAuthed) {
        maybeOpenPreselectedEdit();
    }
});

onBeforeUnmount(() => {
    document.body.style.overflow = prevBodyOverflow;
    window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
    <div
        class="au-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="isAuthed ? 'au-dialog-title' : 'au-login-title'"
        @click.self="emit('close')"
    >
        <!-- ── Auth gate ── -->
        <div v-if="!isAuthed" class="au-login-card">
            <button
                type="button"
                class="au-icon-btn au-login-close"
                aria-label="Close admin sign in"
                @click="emit('close')"
            >
                <i class="fa-solid fa-xmark"></i>
            </button>

            <div class="au-login-badge" aria-hidden="true">
                <i class="fa-solid fa-shield-halved"></i>
            </div>

            <div class="au-login-heading">
                <h2 id="au-login-title" class="au-serif-title">Admin Studio</h2>
                <p class="au-login-sub">Sign in to manage VlogWorld videos &amp; playlists</p>
            </div>

            <form class="au-login-form" @submit.prevent="tryLogin">
                <label class="au-label" for="au-admin-password">Admin password</label>
                <div class="au-pass-wrap">
                    <input
                        id="au-admin-password"
                        ref="passwordEl"
                        v-model="passwordInput"
                        :type="showPassword ? 'text' : 'password'"
                        placeholder="Enter password"
                        class="au-input au-pass-field"
                        autocomplete="current-password"
                        :disabled="checkingAuth"
                    />
                    <button
                        type="button"
                        class="au-pass-toggle"
                        :aria-label="showPassword ? 'Hide password' : 'Show password'"
                        :aria-pressed="showPassword"
                        @click="showPassword = !showPassword"
                    >
                        <i :class="showPassword ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye'"></i>
                    </button>
                </div>

                <div v-if="authError" class="au-alert au-alert-danger" role="alert">
                    <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                    <span>{{ authError }}</span>
                </div>

                <button type="submit" class="au-btn au-btn-primary au-btn-block" :disabled="checkingAuth">
                    <span v-if="checkingAuth" class="au-btn-spinner" aria-hidden="true"></span>
                    <span>{{ checkingAuth ? 'Verifying session…' : 'Sign in' }}</span>
                </button>
            </form>

            <p class="au-login-foot">
                Verified securely via <code>ADMIN_PASSWORD</code> on Netlify.
            </p>
        </div>

        <!-- ── Main light-theme 5-tab panel ── -->
        <div v-else class="au-panel" :class="{ wide: isWidePanel }">
            <!-- Header -->
            <header class="au-header">
                <div class="au-header-brand">
                    <span class="au-brand-mark" aria-hidden="true">
                        <i class="fa-solid fa-sliders"></i>
                    </span>
                    <div>
                        <h2 id="au-dialog-title" class="au-header-title">Data Manager</h2>
                        <p class="au-header-sub">VlogWorld Admin · {{ totalLibraryCount }} videos in library</p>
                    </div>
                </div>
                <div class="au-header-actions">
                    <button
                        type="button"
                        class="au-lock-btn"
                        aria-label="Lock admin panel"
                        title="Sign out and lock"
                        @click="logout"
                    >
                        <i class="fa-solid fa-lock" aria-hidden="true"></i>
                        <span>Lock</span>
                    </button>
                    <button
                        type="button"
                        class="au-icon-btn"
                        aria-label="Close admin panel"
                        @click="emit('close')"
                    >
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </header>

            <!-- Tabs -->
            <nav class="au-tabs" role="tablist" aria-label="Admin sections">
                <button
                    v-for="tab in TABS"
                    :id="`au-tab-${tab.id}`"
                    :key="tab.id"
                    type="button"
                    role="tab"
                    :aria-selected="activeTab === tab.id"
                    :aria-controls="`au-tabpanel-${tab.id}`"
                    :class="['au-tab', { active: activeTab === tab.id }]"
                    @click="activeTab = tab.id"
                >
                    <i :class="tab.icon" aria-hidden="true"></i>
                    <span>{{ tab.label }}</span>
                </button>
            </nav>

            <!-- ══ TAB 1: YOUTUBE SYNC ══ -->
            <section
                v-if="activeTab === 'sync'"
                id="au-tabpanel-sync"
                role="tabpanel"
                aria-labelledby="au-tab-sync"
                class="au-body"
            >
                <!-- Form -->
                <div v-if="syncState === 'idle' || syncState === 'error'" class="au-stack-lg">
                    <div class="au-field">
                        <label class="au-label" for="au-sync-url">YouTube Playlist URL, Channel URL, or @handle</label>
                        <input
                            id="au-sync-url"
                            v-model="syncForm.url"
                            type="text"
                            class="au-input"
                            placeholder="https://youtube.com/playlist?list=PL... or @channelhandle"
                            @keyup.enter="fetchFromYouTube"
                        />
                    </div>

                    <div class="au-grid-2">
                        <div class="au-field">
                            <label class="au-label" for="au-sync-series">Series ID <span class="au-opt">(optional)</span></label>
                            <input
                                id="au-sync-series"
                                v-model="syncForm.seriesId"
                                type="text"
                                class="au-input"
                                placeholder="Auto-generated from playlist title"
                            />
                        </div>
                        <div class="au-field">
                            <label class="au-label" for="au-sync-creator">Creator Name <span class="au-opt">(optional)</span></label>
                            <input
                                id="au-sync-creator"
                                v-model="syncForm.creatorName"
                                type="text"
                                class="au-input"
                                placeholder="Auto-detected from channel"
                            />
                        </div>
                    </div>

                    <div class="au-grid-2 au-align-end">
                        <div class="au-field">
                            <label class="au-label" for="au-sync-max">Videos to Fetch</label>
                            <select id="au-sync-max" v-model="syncForm.maxVideos" class="au-input">
                                <option :value="25">25 videos</option>
                                <option :value="50">50 videos</option>
                                <option :value="100">100 videos</option>
                                <option value="all">All videos (auto-load batches)</option>
                            </select>
                        </div>

                        <div class="au-status-note">
                            <span class="au-dot" :class="{ warn: sessionVerified && !serverYoutubeReady }" aria-hidden="true"></span>
                            <span>
                                {{
                                    sessionVerified && !serverYoutubeReady
                                        ? 'YouTube API key not configured on server'
                                        : 'Fetches metadata directly from YouTube Data API'
                                }}
                            </span>
                        </div>
                    </div>

                    <label class="au-toggle-row" for="au-sync-skip-existing">
                        <input
                            id="au-sync-skip-existing"
                            v-model="syncForm.skipExisting"
                            type="checkbox"
                            class="au-checkbox"
                        />
                        <span>
                            <strong>Skip videos already in library</strong>
                            <small class="au-toggle-hint">Auto-continues past already-saved videos so re-running fetches the rest.</small>
                        </span>
                    </label>

                    <div v-if="syncError" class="au-alert au-alert-danger" role="alert">
                        <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                        <span>{{ syncError }}</span>
                    </div>

                    <p class="au-hint">
                        Imports titles, thumbnails, durations, descriptions, and episode order. You can edit every entry and load more batches before saving.
                    </p>

                    <div class="au-actions">
                        <button
                            type="button"
                            class="au-btn au-btn-primary"
                            :disabled="!syncForm.url.trim()"
                            @click="fetchFromYouTube()"
                        >
                            <span>Fetch Videos</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>

                <!-- Fetching -->
                <div v-else-if="syncState === 'fetching'" class="au-center-state">
                    <div class="au-spinner" aria-hidden="true"></div>
                    <div class="au-state-title">
                        {{ syncFetchStatus.page > 0 ? `Fetching page ${syncFetchStatus.page}…` : 'Fetching from YouTube…' }}
                    </div>
                    <p class="au-state-sub">
                        <template v-if="syncFetchStatus.loaded > 0 || syncFetchStatus.skippedExisting > 0">
                            {{ syncFetchStatus.loaded }} new loaded<span v-if="syncFetchStatus.skippedExisting > 0"> · {{ syncFetchStatus.skippedExisting }} already saved skipped</span><span v-if="syncFetchStatus.totalResults > 0"> · ~{{ syncFetchStatus.totalResults }} total on YouTube</span>
                        </template>
                        <template v-else>
                            Pulling titles, durations, thumbnails, and descriptions.
                        </template>
                    </p>
                </div>

                <!-- Review table/list (no map) -->
                <div v-else-if="syncState === 'review'" class="au-review-wrap">
                    <div class="au-review-toolbar">
                        <div class="au-review-meta">
                            <h3 class="au-section-title">{{ syncMeta.playlistTitle || syncForm.seriesId || 'Fetched Videos' }}</h3>
                            <span class="au-pill au-pill-neutral">
                                {{ syncDrafts.length }} fetched<template v-if="syncMeta.totalResults > syncDrafts.length"> / ~{{ syncMeta.totalResults }}</template>
                            </span>
                            <span class="au-pill au-pill-emerald">{{ draftNewCount }} new</span>
                            <span v-if="draftExistingCount > 0" class="au-pill au-pill-amber">
                                {{ draftExistingCount }} existing
                            </span>
                            <span v-if="syncFetchStatus.skippedExisting > 0" class="au-pill au-pill-neutral">
                                {{ syncFetchStatus.skippedExisting }} already saved skipped
                            </span>
                        </div>
                        <button type="button" class="au-link-btn" @click="toggleSelectAllDrafts">
                            {{ allDraftsSelected ? 'Deselect all' : 'Select all' }}
                        </button>
                    </div>

                    <div v-if="syncMeta.hasMore" class="au-load-more-banner">
                        <span>More videos are available in this playlist/channel.</span>
                        <button
                            type="button"
                            class="au-btn au-btn-secondary au-btn-sm"
                            :disabled="syncLoadingMore"
                            @click="fetchNextBatch"
                        >
                            <span v-if="syncLoadingMore" class="au-btn-spinner dark" aria-hidden="true"></span>
                            <span>{{ syncLoadingMore ? 'Loading more…' : 'Load next batch' }}</span>
                        </button>
                    </div>

                    <p class="au-hint au-mt-0">
                        Re-syncing an existing video updates its metadata while keeping curated ride stats, coordinates, and facts when blank here.
                    </p>

                    <div v-if="syncError" class="au-alert au-alert-danger" role="alert">
                        <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                        <span>{{ syncError }}</span>
                    </div>

                    <div class="au-draft-list">
                        <article
                            v-for="d in syncDrafts"
                            :key="d.youtube_id"
                            :class="['au-draft-card', { skipped: !d._include }]"
                        >
                            <div class="au-draft-main">
                                <input
                                    v-model="d._include"
                                    type="checkbox"
                                    class="au-checkbox"
                                    :aria-label="`Include ${d.title || d.youtube_id}`"
                                />

                                <input
                                    v-model.number="d.series_info.order"
                                    type="number"
                                    min="1"
                                    class="au-order-input"
                                    :aria-label="`Episode order for ${d.title || d.youtube_id}`"
                                    title="Episode order"
                                />

                                <div class="au-thumb-box">
                                    <img
                                        v-if="!failedThumbs.has(d.youtube_id)"
                                        :src="getThumb(d.youtube_id)"
                                        :alt="d.title || 'Video thumbnail'"
                                        loading="lazy"
                                        @error="markThumbFailed(d.youtube_id)"
                                    />
                                    <i v-else class="fa-regular fa-image" aria-hidden="true"></i>
                                    <span v-if="d.duration_min" class="au-thumb-dur">{{ formatDuration(d.duration_min) }}</span>
                                </div>

                                <div class="au-draft-fields">
                                    <div class="au-draft-title-row">
                                        <input
                                            v-model="d.title"
                                            type="text"
                                            class="au-inline-input au-draft-title"
                                            :aria-label="`Title for episode ${d.series_info.order}`"
                                            placeholder="Episode title"
                                        />
                                        <span
                                            v-if="isExistingVideo(d.youtube_id)"
                                            class="au-pill au-pill-amber au-pill-sm"
                                        >
                                            Already in library — will update
                                        </span>
                                        <span v-else class="au-pill au-pill-emerald au-pill-sm">
                                            New
                                        </span>
                                    </div>

                                    <div class="au-draft-meta-row">
                                        <input
                                            v-model="d.location.city"
                                            type="text"
                                            class="au-mini-input"
                                            placeholder="City"
                                            :aria-label="`City for ${d.title || d.youtube_id}`"
                                        />
                                        <input
                                            v-model="d.location.country"
                                            type="text"
                                            class="au-mini-input"
                                            placeholder="Country"
                                            :aria-label="`Country for ${d.title || d.youtube_id}`"
                                        />
                                        <button
                                            type="button"
                                            class="au-ghost-chip"
                                            :aria-expanded="expandedDescIds.has(d.youtube_id)"
                                            @click="toggleDraftDesc(d.youtube_id)"
                                        >
                                            <i :class="expandedDescIds.has(d.youtube_id) ? 'fa-solid fa-chevron-up' : 'fa-regular fa-file-lines'" aria-hidden="true"></i>
                                            <span>Description</span>
                                        </button>
                                        <button
                                            type="button"
                                            class="au-ghost-chip"
                                            :class="{ restore: !d._include }"
                                            :aria-label="d._include ? `Skip ${d.title || d.youtube_id}` : `Restore ${d.title || d.youtube_id}`"
                                            @click="d._include = !d._include"
                                        >
                                            <i :class="d._include ? 'fa-regular fa-eye-slash' : 'fa-solid fa-rotate-left'" aria-hidden="true"></i>
                                            <span>{{ d._include ? 'Skip' : 'Restore' }}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <div v-if="expandedDescIds.has(d.youtube_id)" class="au-draft-desc-panel">
                                <label class="au-label" :for="`desc-${d.youtube_id}`">Description preview / edit</label>
                                <textarea
                                    :id="`desc-${d.youtube_id}`"
                                    v-model="d.description"
                                    class="au-textarea au-textarea-sm"
                                    rows="4"
                                    placeholder="Optional episode description…"
                                ></textarea>
                            </div>
                        </article>
                    </div>

                    <div class="au-footer-bar">
                        <button type="button" class="au-btn au-btn-secondary" @click="resetSync">
                            <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
                            <span>Start Over</span>
                        </button>
                        <div class="au-footer-right">
                            <span class="au-footer-count">
                                {{ includedDrafts.length }} of {{ syncDrafts.length }} selected
                            </span>
                            <button
                                type="button"
                                class="au-btn au-btn-primary"
                                :disabled="includedDrafts.length === 0"
                                @click="saveSyncedVideos"
                            >
                                <span>Save {{ includedDrafts.length }} Video{{ includedDrafts.length === 1 ? '' : 's' }}</span>
                                <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Saving -->
                <div v-else-if="syncState === 'saving'" class="au-center-state">
                    <div class="au-state-title">Saving videos to VlogWorld…</div>
                    <div class="au-progress-wrap">
                        <div
                            class="au-progress-track"
                            role="progressbar"
                            :aria-valuenow="savePct"
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-label="Saving videos progress"
                        >
                            <div class="au-progress-fill" :style="{ width: savePct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ saveProgress.current }} / {{ saveProgress.total }} ({{ savePct }}%)</div>
                    </div>
                </div>

                <!-- Done -->
                <div v-else-if="syncState === 'done'" class="au-center-state">
                    <div class="au-done-badge" aria-hidden="true">
                        <i class="fa-solid fa-check"></i>
                    </div>
                    <h3 class="au-state-title">Saved {{ saveProgress.current }} video{{ saveProgress.current === 1 ? '' : 's' }} to VlogWorld.</h3>
                    <p class="au-state-sub">
                        <span v-if="saveProgress.newCount">{{ saveProgress.newCount }} new</span>
                        <span v-if="saveProgress.newCount && saveProgress.updatedCount"> · </span>
                        <span v-if="saveProgress.updatedCount">{{ saveProgress.updatedCount }} updated</span>
                    </p>
                    <div class="au-actions au-actions-center">
                        <button
                            v-if="syncMeta.hasMore"
                            type="button"
                            class="au-btn au-btn-primary"
                            @click="fetchFromYouTube({ useNextPage: true, appendToReview: false })"
                        >
                            <span>Fetch Next Batch</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                        <button
                            type="button"
                            :class="['au-btn', syncMeta.hasMore ? 'au-btn-secondary' : 'au-btn-primary']"
                            @click="jumpToManage(syncForm.seriesId)"
                        >
                            <span>Manage Videos</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                        <button type="button" class="au-btn au-btn-secondary" @click="resetSync">
                            Sync Another Playlist
                        </button>
                    </div>
                </div>
            </section>

            <!-- ══ TAB 2: MANAGE VIDEOS ══ -->
            <section
                v-if="activeTab === 'manage'"
                id="au-tabpanel-manage"
                role="tabpanel"
                aria-labelledby="au-tab-manage"
                class="au-body"
            >
                <!-- Inline Edit Drawer View -->
                <div v-if="editingVideoId" class="au-edit-drawer">
                    <div class="au-edit-header">
                        <button type="button" class="au-link-btn" @click="cancelEditVideo">
                            <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
                            <span>Back to library</span>
                        </button>
                        <span class="au-pill au-pill-neutral">ID: {{ editingVideoId }}</span>
                    </div>

                    <div class="au-stack-md">
                        <div class="au-grid-2">
                            <div class="au-field">
                                <label class="au-label" for="au-edit-title">Title *</label>
                                <input id="au-edit-title" v-model="editForm.title" type="text" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-creator">Creator *</label>
                                <input id="au-edit-creator" v-model="editForm.creator" type="text" class="au-input" />
                            </div>
                        </div>

                        <div class="au-grid-4">
                            <div class="au-field">
                                <label class="au-label" for="au-edit-city">City</label>
                                <input id="au-edit-city" v-model="editForm.city" type="text" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-country">Country</label>
                                <input id="au-edit-country" v-model="editForm.country" type="text" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-dur">Duration (min)</label>
                                <input id="au-edit-dur" v-model.number="editForm.duration_min" type="number" min="0" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-date">Date Added</label>
                                <input id="au-edit-date" v-model="editForm.date_added" type="date" class="au-input" />
                            </div>
                        </div>

                        <div class="au-grid-3">
                            <div class="au-field">
                                <label class="au-label" for="au-edit-series-id">Series ID</label>
                                <input id="au-edit-series-id" v-model="editForm.series_id" type="text" class="au-input" placeholder="e.g. pamir_highway" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-series-name">Series Name</label>
                                <input id="au-edit-series-name" v-model="editForm.series_name" type="text" class="au-input" placeholder="Display title" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-order">Episode Order</label>
                                <input id="au-edit-order" v-model.number="editForm.order" type="number" min="0" class="au-input" />
                            </div>
                        </div>

                        <div class="au-grid-4">
                            <div class="au-field">
                                <label class="au-label" for="au-edit-km">Distance (km)</label>
                                <input id="au-edit-km" v-model.number="editForm.distance_km" type="number" min="0" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-elev">Max Elevation (m)</label>
                                <input id="au-edit-elev" v-model.number="editForm.elevation_max" type="number" min="0" class="au-input" />
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-season">Season</label>
                                <select id="au-edit-season" v-model="editForm.season" class="au-input">
                                    <option value="">None</option>
                                    <option v-for="s in FILTER_OPTIONS.SEASONS" :key="s" :value="s.toLowerCase()">{{ s }}</option>
                                </select>
                            </div>
                            <div class="au-field">
                                <label class="au-label" for="au-edit-diff">
                                    Difficulty (1–10)
                                    <span v-if="difficultyLabel" class="au-opt">· {{ difficultyLabel }}</span>
                                </label>
                                <input
                                    id="au-edit-diff"
                                    v-model="editForm.difficulty_score"
                                    type="number"
                                    min="1"
                                    max="10"
                                    placeholder="—"
                                    class="au-input"
                                />
                            </div>
                        </div>

                        <div class="au-grid-2">
                            <div class="au-field">
                                <span class="au-label">Landscape tags</span>
                                <div class="au-chip-group">
                                    <button
                                        v-for="tag in FILTER_OPTIONS.LANDSCAPE"
                                        :key="tag"
                                        type="button"
                                        :class="['au-select-chip', { active: isTagSelected(editForm.landscape, tag, normalizeLandscapeTag) }]"
                                        :aria-pressed="isTagSelected(editForm.landscape, tag, normalizeLandscapeTag)"
                                        @click="toggleLandscapeChip(tag)"
                                    >
                                        {{ tag }}
                                    </button>
                                </div>
                            </div>
                            <div class="au-field">
                                <span class="au-label">Weather tags</span>
                                <div class="au-chip-group">
                                    <button
                                        v-for="tag in FILTER_OPTIONS.WEATHER"
                                        :key="tag"
                                        type="button"
                                        :class="['au-select-chip', { active: isTagSelected(editForm.weather, tag, normalizeWeatherTag) }]"
                                        :aria-pressed="isTagSelected(editForm.weather, tag, normalizeWeatherTag)"
                                        @click="toggleWeatherChip(tag)"
                                    >
                                        {{ tag }}
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="au-field">
                            <label class="au-label" for="au-edit-desc">Description</label>
                            <textarea
                                id="au-edit-desc"
                                v-model="editForm.description"
                                rows="4"
                                class="au-textarea au-textarea-sm"
                                placeholder="Episode notes or YouTube description…"
                            ></textarea>
                        </div>

                        <div class="au-field">
                            <label class="au-label" for="au-edit-facts">Quick Facts <span class="au-opt">(one per line)</span></label>
                            <textarea
                                id="au-edit-facts"
                                v-model="editForm.factsText"
                                rows="3"
                                class="au-textarea au-textarea-sm"
                                placeholder="Highest paved pass on the route&#10;Border crossing takes ~2 hours"
                            ></textarea>
                        </div>

                        <div v-if="editError" class="au-alert au-alert-danger" role="alert">
                            <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                            <span>{{ editError }}</span>
                        </div>

                        <div class="au-footer-bar">
                            <button type="button" class="au-btn au-btn-secondary" :disabled="savingEdit" @click="cancelEditVideo">
                                Cancel
                            </button>
                            <button type="button" class="au-btn au-btn-primary" :disabled="savingEdit" @click="saveVideoEdit">
                                <span v-if="savingEdit" class="au-btn-spinner" aria-hidden="true"></span>
                                <span>{{ savingEdit ? 'Saving…' : 'Save Changes' }}</span>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Browse / Search / Delete List View -->
                <div v-else class="au-manage-wrap">
                    <div class="au-manage-toolbar">
                        <div class="au-search-box">
                            <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                            <input
                                v-model="manageQuery"
                                type="search"
                                class="au-search-input"
                                placeholder="Search title, creator, city, country, series…"
                                aria-label="Search videos to manage"
                            />
                            <button
                                v-if="manageQuery"
                                type="button"
                                class="au-search-clear"
                                aria-label="Clear search"
                                @click="manageQuery = ''"
                            >
                                <i class="fa-solid fa-xmark"></i>
                            </button>
                        </div>

                        <select
                            v-model="manageSeriesFilter"
                            class="au-input au-series-select"
                            aria-label="Filter by series"
                        >
                            <option value="">All series</option>
                            <option v-for="s in availableSeriesOptions" :key="s.id" :value="s.id">
                                {{ s.title }} ({{ s.count }})
                            </option>
                        </select>
                    </div>

                    <div class="au-manage-meta-row">
                        <span class="au-count-label">
                            Showing {{ filteredManageVideos.length }} of {{ totalLibraryCount }} video{{ totalLibraryCount === 1 ? '' : 's' }}
                        </span>
                        <button
                            v-if="manageQuery || manageSeriesFilter"
                            type="button"
                            class="au-link-btn"
                            @click="resetManageFilters"
                        >
                            Clear filters
                        </button>
                    </div>

                    <div
                        v-if="manageFeedback.msg"
                        :class="['au-alert', manageFeedback.type === 'error' ? 'au-alert-danger' : 'au-alert-success']"
                        role="status"
                    >
                        <i :class="manageFeedback.type === 'error' ? 'fa-solid fa-circle-exclamation' : 'fa-solid fa-circle-check'" aria-hidden="true"></i>
                        <span class="au-alert-text">{{ manageFeedback.msg }}</span>
                        <button type="button" class="au-alert-dismiss" aria-label="Dismiss notification" @click="clearManageFeedback">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>

                    <div v-if="filteredManageVideos.length === 0" class="au-empty-box">
                        <i class="fa-regular fa-folder-open" aria-hidden="true"></i>
                        <p>No videos match your filter.</p>
                    </div>

                    <div v-else class="au-manage-list">
                        <div
                            v-for="v in displayedManageVideos"
                            :key="v.id || v.youtube_id"
                            class="au-manage-row"
                        >
                            <div class="au-thumb-box au-thumb-sm">
                                <img
                                    v-if="!failedThumbs.has(v.youtube_id)"
                                    :src="getThumb(v.youtube_id)"
                                    :alt="v.title || 'Thumbnail'"
                                    loading="lazy"
                                    @error="markThumbFailed(v.youtube_id)"
                                />
                                <i v-else class="fa-regular fa-image" aria-hidden="true"></i>
                            </div>

                            <div class="au-manage-info">
                                <div class="au-manage-title-line">
                                    <span class="au-manage-title">{{ v.title || 'Untitled' }}</span>
                                    <span v-if="v.series_id" class="au-pill au-pill-sky au-pill-sm">
                                        {{ formatSeriesTitle(v.series_id, store.videos) }}<template v-if="v.series_info?.order"> · Ep {{ v.series_info.order }}</template>
                                    </span>
                                </div>
                                <div class="au-manage-sub-line">
                                    <span>{{ v.creator || 'Unknown creator' }}</span>
                                    <span v-if="v.location?.city || v.location?.country">
                                        · {{ getFlag(v.location?.country) }} {{ [v.location?.city, v.location?.country].filter(Boolean).join(', ') }}
                                    </span>
                                    <span v-if="formatDuration(v.duration_min)">· {{ formatDuration(v.duration_min) }}</span>
                                    <span v-if="formatDateShort(v.date_added)">· {{ formatDateShort(v.date_added) }}</span>
                                </div>
                            </div>

                            <div class="au-manage-actions">
                                <template v-if="confirmDeleteId === String(v.id || v.youtube_id)">
                                    <span class="au-confirm-label">Delete?</span>
                                    <button
                                        type="button"
                                        class="au-mini-btn danger"
                                        :disabled="deletingId === String(v.id || v.youtube_id)"
                                        @click="confirmDeleteVideo(v)"
                                    >
                                        {{ deletingId === String(v.id || v.youtube_id) ? '…' : 'Yes' }}
                                    </button>
                                    <button
                                        type="button"
                                        class="au-mini-btn"
                                        :disabled="deletingId === String(v.id || v.youtube_id)"
                                        @click="confirmDeleteId = null"
                                    >
                                        Cancel
                                    </button>
                                </template>
                                <template v-else>
                                    <button
                                        type="button"
                                        class="au-row-btn"
                                        :aria-label="`Open ${v.title || 'video'}`"
                                        title="Watch video"
                                        @click="openVideoFromAdmin(v)"
                                    >
                                        <i class="fa-solid fa-play" aria-hidden="true"></i>
                                        <span class="au-hide-xs">Open</span>
                                    </button>
                                    <button
                                        type="button"
                                        class="au-row-btn"
                                        :aria-label="`Edit ${v.title || 'video'}`"
                                        title="Edit details"
                                        @click="startEditVideo(v)"
                                    >
                                        <i class="fa-regular fa-pen-to-square" aria-hidden="true"></i>
                                        <span class="au-hide-xs">Edit</span>
                                    </button>
                                    <button
                                        type="button"
                                        class="au-row-btn danger"
                                        :aria-label="`Delete ${v.title || 'video'}`"
                                        title="Delete video"
                                        @click="requestDelete(v)"
                                    >
                                        <i class="fa-regular fa-trash-can" aria-hidden="true"></i>
                                    </button>
                                </template>
                            </div>
                        </div>

                        <div v-if="hasMoreManage" class="au-load-more-wrap">
                            <button type="button" class="au-btn au-btn-secondary" @click="manageLimit += 50">
                                Show more ({{ filteredManageVideos.length - manageLimit }} remaining)
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <!-- ══ TAB 3: JSON UPLOAD ══ -->
            <section
                v-if="activeTab === 'upload'"
                id="au-tabpanel-upload"
                role="tabpanel"
                aria-labelledby="au-tab-upload"
                class="au-body"
            >
                <div v-if="uploadState === 'idle'" class="au-stack-md">
                    <div class="au-field">
                        <label class="au-label" for="au-upload-json">Video JSON array</label>
                        <textarea
                            id="au-upload-json"
                            v-model="uploadJson"
                            class="au-textarea"
                            placeholder='[{"youtube_id":"abc123","title":"Episode 1","creator":"Rider"}]'
                            rows="10"
                        ></textarea>
                    </div>
                    <p class="au-hint">
                        Uses <code>youtube_id</code> as the document ID. Matching <code>series_id</code> + episode <code>order</code> slots with a different video ID will be flagged for replacement before writing.
                    </p>
                    <div class="au-actions">
                        <button
                            type="button"
                            class="au-btn au-btn-primary"
                            :disabled="!uploadJson.trim()"
                            @click="analyzeUpload"
                        >
                            <span>Analyze JSON</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>

                <div v-else-if="uploadState === 'analyzing'" class="au-center-state">
                    <div class="au-spinner" aria-hidden="true"></div>
                    <div class="au-state-title">Checking Firestore for conflicts…</div>
                </div>

                <div v-else-if="uploadState === 'confirm'" class="au-stack-md">
                    <div class="au-summary-grid">
                        <div class="au-stat-card emerald">
                            <div class="au-stat-num">{{ uploadAnalysis.newItems.length }}</div>
                            <div class="au-stat-lbl">New</div>
                        </div>
                        <div class="au-stat-card sky">
                            <div class="au-stat-num">{{ uploadAnalysis.updateItems.length }}</div>
                            <div class="au-stat-lbl">Updates</div>
                        </div>
                        <div class="au-stat-card amber">
                            <div class="au-stat-num">{{ uploadAnalysis.toDelete.length }}</div>
                            <div class="au-stat-lbl">To Replace</div>
                        </div>
                    </div>

                    <div v-if="uploadAnalysis.toDelete.length" class="au-alert au-alert-warning" role="alert">
                        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                        <span>{{ uploadAnalysis.toDelete.length }} conflicting episode slot(s) will be deleted before uploading.</span>
                    </div>

                    <ul class="au-status-list">
                        <li v-for="(ev, i) in uploadAnalysis.events" :key="i" class="au-status-item">
                            <span
                                :class="[
                                    'au-pill au-pill-sm',
                                    ev.type === 'new' ? 'au-pill-emerald' : ev.type === 'update' ? 'au-pill-sky' : 'au-pill-amber'
                                ]"
                            >
                                {{ ev.type === 'new' ? 'New' : ev.type === 'update' ? 'Update' : 'Replace' }}
                            </span>
                            <div class="au-status-copy">
                                <span class="au-status-title">{{ ev.title }}</span>
                                <span class="au-status-detail">{{ ev.detail }}</span>
                            </div>
                        </li>
                    </ul>

                    <div class="au-footer-bar">
                        <button type="button" class="au-btn au-btn-secondary" @click="resetUpload">Cancel</button>
                        <button
                            type="button"
                            :class="['au-btn', uploadAnalysis.toDelete.length ? 'au-btn-danger' : 'au-btn-primary']"
                            @click="runUpload"
                        >
                            Upload {{ uploadAnalysis.data.length }} Video{{ uploadAnalysis.data.length === 1 ? '' : 's' }}
                        </button>
                    </div>
                </div>

                <div v-else-if="uploadState === 'uploading'" class="au-center-state">
                    <div class="au-state-title">Uploading videos…</div>
                    <div class="au-progress-wrap">
                        <div
                            class="au-progress-track"
                            role="progressbar"
                            :aria-valuenow="uploadPct"
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-label="Uploading videos progress"
                        >
                            <div class="au-progress-fill" :style="{ width: uploadPct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ uploadProgress.current }} / {{ uploadProgress.total }} ({{ uploadPct }}%)</div>
                    </div>
                </div>

                <div v-else-if="uploadState === 'done'" class="au-center-state">
                    <div class="au-done-badge" aria-hidden="true">
                        <i class="fa-solid fa-check"></i>
                    </div>
                    <h3 class="au-state-title">Uploaded {{ uploadAnalysis.data.length }} video{{ uploadAnalysis.data.length === 1 ? '' : 's' }}.</h3>
                    <p class="au-state-sub">Changes are now live in VlogWorld.</p>
                    <div class="au-actions au-actions-center">
                        <button type="button" class="au-btn au-btn-primary" @click="jumpToManage()">
                            Manage Videos
                        </button>
                        <button type="button" class="au-btn au-btn-secondary" @click="resetUpload">
                            Upload Another
                        </button>
                    </div>
                </div>

                <div v-else-if="uploadState === 'error'" class="au-stack-md">
                    <div class="au-alert au-alert-danger" role="alert">
                        <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                        <span>{{ uploadError }}</span>
                    </div>
                    <div class="au-actions">
                        <button type="button" class="au-btn au-btn-secondary" @click="uploadState = 'idle'">
                            Back to JSON Editor
                        </button>
                    </div>
                </div>
            </section>

            <!-- ══ TAB 4: CLEAN SERIES ══ -->
            <section
                v-if="activeTab === 'clean'"
                id="au-tabpanel-clean"
                role="tabpanel"
                aria-labelledby="au-tab-clean"
                class="au-body"
            >
                <div v-if="cleanState === 'idle' || cleanState === 'error'" class="au-stack-md">
                    <div class="au-field">
                        <label class="au-label" for="au-clean-select">Select an existing series</label>
                        <select id="au-clean-select" v-model="cleanDropdownValue" class="au-input">
                            <option value="">Choose a series…</option>
                            <option v-for="s in availableSeriesOptions" :key="s.id" :value="s.id">
                                {{ s.title }} ({{ s.count }} episode{{ s.count === 1 ? '' : 's' }})
                            </option>
                        </select>
                    </div>

                    <div class="au-field">
                        <label class="au-label" for="au-clean-manual">Or enter series ID manually</label>
                        <input
                            id="au-clean-manual"
                            v-model="cleanSeriesId"
                            type="text"
                            class="au-input"
                            placeholder="e.g. middle_east_tour"
                            @keyup.enter="searchSeries"
                        />
                    </div>

                    <div v-if="cleanError" class="au-alert au-alert-danger" role="alert">
                        <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
                        <span>{{ cleanError }}</span>
                    </div>

                    <p class="au-hint">
                        Finds every episode matching that <code>series_id</code> and shows a preview list before deleting anything.
                    </p>

                    <div class="au-actions">
                        <button
                            type="button"
                            class="au-btn au-btn-primary"
                            :disabled="!cleanSeriesId.trim()"
                            @click="searchSeries"
                        >
                            <span>Preview Episodes</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>

                <div v-else-if="cleanState === 'searching'" class="au-center-state">
                    <div class="au-spinner" aria-hidden="true"></div>
                    <div class="au-state-title">Searching series "{{ cleanSeriesId }}"…</div>
                </div>

                <div v-else-if="cleanState === 'confirm'" class="au-stack-md">
                    <div class="au-alert au-alert-danger" role="alert">
                        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                        <span>
                            Permanent action: this will delete all <strong>{{ cleanFound.length }}</strong> episode{{ cleanFound.length === 1 ? '' : 's' }} in <strong>{{ cleanSeriesId }}</strong>.
                        </span>
                    </div>

                    <ul class="au-status-list">
                        <li v-for="v in cleanFound" :key="v.id" class="au-status-item">
                            <span class="au-pill au-pill-neutral au-pill-sm">Ep {{ v.series_info?.order || '?' }}</span>
                            <div class="au-status-copy">
                                <span class="au-status-title">{{ v.title || v.id }}</span>
                                <span class="au-status-detail">{{ v.youtube_id || v.id }}</span>
                            </div>
                        </li>
                    </ul>

                    <div class="au-footer-bar">
                        <button type="button" class="au-btn au-btn-secondary" @click="resetClean">Cancel</button>
                        <button type="button" class="au-btn au-btn-danger" @click="runClean">
                            Confirm Delete {{ cleanFound.length }} Episode{{ cleanFound.length === 1 ? '' : 's' }}
                        </button>
                    </div>
                </div>

                <div v-else-if="cleanState === 'deleting'" class="au-center-state">
                    <div class="au-state-title">Deleting series episodes…</div>
                    <div class="au-progress-wrap">
                        <div
                            class="au-progress-track"
                            role="progressbar"
                            :aria-valuenow="cleanPct"
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-label="Deleting series episodes progress"
                        >
                            <div class="au-progress-fill danger" :style="{ width: cleanPct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ cleanProgress.current }} / {{ cleanProgress.total }} deleted ({{ cleanPct }}%)</div>
                    </div>
                </div>

                <div v-else-if="cleanState === 'done'" class="au-center-state">
                    <div class="au-done-badge" aria-hidden="true">
                        <i class="fa-solid fa-check"></i>
                    </div>
                    <h3 class="au-state-title">Series "{{ lastCleanedSeries }}" cleared.</h3>
                    <p class="au-state-sub">Removed {{ cleanProgress.current }} episode{{ cleanProgress.current === 1 ? '' : 's' }} from Firestore.</p>
                    <div class="au-actions au-actions-center">
                        <button type="button" class="au-btn au-btn-secondary" @click="resetClean">Clean Another Series</button>
                        <button type="button" class="au-btn au-btn-primary" @click="jumpToManage()">Manage Videos</button>
                    </div>
                </div>
            </section>

            <!-- ══ TAB 5: VALIDATE ══ -->
            <section
                v-if="activeTab === 'validate'"
                id="au-tabpanel-validate"
                role="tabpanel"
                aria-labelledby="au-tab-validate"
                class="au-body"
            >
                <div class="au-stack-md">
                    <div class="au-field">
                        <label class="au-label" for="au-validate-json">Paste JSON array to validate</label>
                        <textarea
                            id="au-validate-json"
                            v-model="validateJson"
                            class="au-textarea"
                            placeholder='[{"youtube_id":"abc123","title":"Episode 1","creator":"Rider"}]'
                            rows="8"
                        ></textarea>
                    </div>

                    <p class="au-hint">
                        Required: <code>youtube_id</code>, <code>title</code>, <code>creator</code>.
                        Recommended: <code>series_id</code>, <code>series_info</code>, <code>location</code>, <code>description</code>, <code>duration_min</code>, <code>date_added</code>.
                    </p>

                    <div class="au-actions">
                        <button
                            type="button"
                            class="au-btn au-btn-primary"
                            :disabled="!validateJson.trim()"
                            @click="runValidate"
                        >
                            <span>Run Validation</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                        <button
                            v-if="validateDone && validateResult.errCount === 0"
                            type="button"
                            class="au-btn au-btn-secondary"
                            @click="sendToUpload"
                        >
                            <span>Send to JSON Upload</span>
                            <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
                        </button>
                    </div>

                    <div v-if="validateDone" class="au-stack-md">
                        <div class="au-summary-grid">
                            <div class="au-stat-card emerald">
                                <div class="au-stat-num">{{ validateResult.okCount }}</div>
                                <div class="au-stat-lbl">Valid</div>
                            </div>
                            <div class="au-stat-card amber">
                                <div class="au-stat-num">{{ validateResult.warnCount }}</div>
                                <div class="au-stat-lbl">Warnings</div>
                            </div>
                            <div class="au-stat-card danger">
                                <div class="au-stat-num">{{ validateResult.errCount }}</div>
                                <div class="au-stat-lbl">Errors</div>
                            </div>
                        </div>

                        <ul class="au-status-list">
                            <li v-for="(item, i) in validateResult.items" :key="i" class="au-status-item">
                                <span
                                    :class="[
                                        'au-pill au-pill-sm',
                                        item.status === 'ok' ? 'au-pill-emerald' : item.status === 'warn' ? 'au-pill-amber' : 'au-pill-danger'
                                    ]"
                                >
                                    {{ item.status === 'ok' ? 'Valid' : item.status === 'warn' ? 'Warning' : 'Error' }}
                                </span>
                                <div class="au-status-copy">
                                    <span class="au-status-title">{{ item.label }}</span>
                                    <span class="au-status-detail">{{ item.message }}</span>
                                </div>
                            </li>
                        </ul>
                    </div>
                </div>
            </section>
        </div>
    </div>
</template>

<style scoped>
/* ── Local light-theme editorial tokens (safe fallbacks aligned with M2) ── */
.au-backdrop {
    --au-surface: var(--bg-surface, #ffffff);
    --au-canvas: var(--bg-canvas, #fafaf8);
    --au-muted: var(--bg-subtle, #f3f2ee);
    --au-border: var(--border, #e7e5e0);
    --au-border-strong: var(--border-strong, #d6d3cb);
    --au-ink: var(--ink, #18181b);
    --au-ink-2: var(--ink-secondary, #52525b);
    --au-ink-3: var(--ink-muted, #71717a);
    --au-accent: var(--accent, #0284c7);
    --au-accent-hover: var(--accent-hover, #0369a1);
    --au-accent-soft: var(--accent-soft, #e0f2fe);
    --au-font-serif: var(--font-serif, 'Fraunces', Georgia, serif);
    --au-font-sans: var(--font-sans, 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif);

    position: fixed;
    inset: 0;
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px;
    background: rgba(24, 24, 27, 0.28);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    font-family: var(--au-font-sans);
    color: var(--au-ink);
}

.au-backdrop *,
.au-backdrop *::before,
.au-backdrop *::after {
    box-sizing: border-box;
}

.au-backdrop button:focus-visible,
.au-backdrop input:focus-visible,
.au-backdrop select:focus-visible,
.au-backdrop textarea:focus-visible {
    outline: 2px solid var(--au-accent);
    outline-offset: 2px;
}

/* ── Login Card ── */
.au-login-card {
    position: relative;
    width: 100%;
    max-width: 392px;
    background: var(--au-surface);
    border: 1px solid var(--au-border);
    border-radius: 20px;
    padding: 36px 28px 28px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
    box-shadow: 0 24px 64px rgba(24, 24, 27, 0.14), 0 4px 16px rgba(24, 24, 27, 0.05);
}

.au-login-close {
    position: absolute;
    top: 14px;
    right: 14px;
}

.au-login-badge {
    width: 52px;
    height: 52px;
    border-radius: 16px;
    background: var(--au-accent-soft);
    color: var(--au-accent);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.35rem;
}

.au-login-heading {
    text-align: center;
}

.au-serif-title {
    margin: 0;
    font-family: var(--au-font-serif);
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--au-ink);
}

.au-login-sub {
    margin: 6px 0 0;
    font-size: 0.84rem;
    color: var(--au-ink-2);
    line-height: 1.4;
}

.au-login-form {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.au-pass-wrap {
    position: relative;
    display: flex;
    align-items: center;
}

.au-pass-field {
    padding-right: 42px;
}

.au-pass-toggle {
    position: absolute;
    right: 6px;
    width: 32px;
    height: 32px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--au-ink-3);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
}

.au-pass-toggle:hover {
    background: var(--au-muted);
    color: var(--au-ink);
}

.au-login-foot {
    margin: 0;
    font-size: 0.72rem;
    color: var(--au-ink-3);
    text-align: center;
}

.au-login-foot code {
    background: var(--au-muted);
    border: 1px solid var(--au-border);
    padding: 1px 5px;
    border-radius: 5px;
    font-size: 0.69rem;
    color: var(--au-ink-2);
}

/* ── Main Panel ── */
.au-panel {
    width: 100%;
    max-width: 680px;
    max-height: 92vh;
    background: var(--au-surface);
    border: 1px solid var(--au-border);
    border-radius: 20px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 28px 72px rgba(24, 24, 27, 0.15), 0 6px 20px rgba(24, 24, 27, 0.06);
    transition: max-width 0.2s ease;
}

.au-panel.wide {
    max-width: 980px;
}

/* ── Header ── */
.au-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 22px;
    background: var(--au-canvas);
    border-bottom: 1px solid var(--au-border);
    flex-shrink: 0;
}

.au-header-brand {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
}

.au-brand-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: var(--au-accent-soft);
    color: var(--au-accent);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.95rem;
    flex-shrink: 0;
}

.au-header-title {
    margin: 0;
    font-family: var(--au-font-serif);
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--au-ink);
    line-height: 1.2;
}

.au-header-sub {
    margin: 2px 0 0;
    font-size: 0.74rem;
    color: var(--au-ink-3);
    font-weight: 500;
}

.au-header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}

.au-lock-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border-radius: 99px;
    border: 1px solid var(--au-border);
    background: var(--au-surface);
    color: var(--au-ink-2);
    font-size: 0.76rem;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
}

.au-lock-btn:hover {
    border-color: var(--au-border-strong);
    color: var(--au-ink);
    background: var(--au-muted);
}

.au-icon-btn {
    width: 34px;
    height: 34px;
    border-radius: 99px;
    border: 1px solid var(--au-border);
    background: var(--au-surface);
    color: var(--au-ink-2);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.92rem;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
}

.au-icon-btn:hover {
    background: var(--au-muted);
    color: var(--au-ink);
    border-color: var(--au-border-strong);
}

/* ── Tabs ── */
.au-tabs {
    display: flex;
    align-items: stretch;
    gap: 4px;
    padding: 0 18px;
    background: var(--au-surface);
    border-bottom: 1px solid var(--au-border);
    overflow-x: auto;
    scrollbar-width: none;
    flex-shrink: 0;
}

.au-tabs::-webkit-scrollbar {
    display: none;
}

.au-tab {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
    padding: 13px 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--au-ink-3);
    font-family: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: color 0.15s, border-color 0.15s;
}

.au-tab:hover {
    color: var(--au-ink);
}

.au-tab.active {
    color: var(--au-accent);
    border-bottom-color: var(--au-accent);
}

/* ── Body ── */
.au-body {
    flex: 1;
    overflow-y: auto;
    padding: 22px;
    background: var(--au-surface);
    -webkit-overflow-scrolling: touch;
}

.au-stack-lg {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.au-stack-md {
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.au-grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
}

.au-grid-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
}

.au-grid-4 {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
}

.au-align-end {
    align-items: end;
}

/* ── Forms ── */
.au-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
}

.au-label {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--au-ink-2);
    letter-spacing: 0.01em;
}

.au-opt {
    font-weight: 500;
    color: var(--au-ink-3);
}

.au-input,
.au-textarea {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--au-border-strong);
    border-radius: 10px;
    background: var(--au-surface);
    color: var(--au-ink);
    font-family: inherit;
    font-size: 0.86rem;
    transition: border-color 0.15s, box-shadow 0.15s;
}

.au-input:hover,
.au-textarea:hover {
    border-color: #c2beb4;
}

.au-input:focus,
.au-input:focus-visible,
.au-textarea:focus,
.au-textarea:focus-visible {
    border-color: var(--au-accent);
    box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.12);
    outline: none;
}

.au-textarea {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.78rem;
    line-height: 1.55;
    resize: vertical;
}

.au-textarea-sm {
    font-family: var(--au-font-sans);
    font-size: 0.82rem;
}

.au-hint {
    margin: 0;
    font-size: 0.78rem;
    color: var(--au-ink-3);
    line-height: 1.5;
}

.au-mt-0 {
    margin-top: 0;
}

.au-hint code {
    background: var(--au-muted);
    border: 1px solid var(--au-border);
    padding: 1px 5px;
    border-radius: 5px;
    font-size: 0.74rem;
    color: var(--au-ink-2);
}

.au-status-note {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--au-border);
    background: var(--au-canvas);
    color: var(--au-ink-2);
    font-size: 0.76rem;
    font-weight: 500;
    min-height: 40px;
}

.au-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--au-accent);
    flex-shrink: 0;
}

.au-dot.warn {
    background: #d97706;
}

/* ── Buttons ── */
.au-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
}

.au-actions-center {
    justify-content: center;
}

.au-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 10px 18px;
    border-radius: 10px;
    border: 1px solid transparent;
    font-family: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s, transform 0.1s;
}

.au-btn:disabled {
    opacity: 0.48;
    cursor: not-allowed;
}

.au-btn-block {
    width: 100%;
    padding: 12px 18px;
}

.au-btn-primary {
    background: var(--au-accent);
    color: #ffffff;
}

.au-btn-primary:hover:not(:disabled) {
    background: var(--au-accent-hover);
}

.au-btn-secondary {
    background: var(--au-surface);
    color: var(--au-ink);
    border-color: var(--au-border-strong);
}

.au-btn-secondary:hover:not(:disabled) {
    background: var(--au-muted);
}

.au-btn-danger {
    background: #dc2626;
    color: #ffffff;
}

.au-btn-danger:hover:not(:disabled) {
    background: #b91c1c;
}

.au-link-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 2px;
    border: none;
    background: transparent;
    color: var(--au-accent);
    font-family: inherit;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
}

.au-link-btn:hover {
    color: var(--au-accent-hover);
    text-decoration: underline;
}

.au-btn-spinner {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.35);
    border-top-color: #ffffff;
    animation: au-spin 0.65s linear infinite;
}

/* ── Alerts & Pills ── */
.au-alert {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 11px 14px;
    border-radius: 10px;
    border: 1px solid var(--au-border);
    font-size: 0.8rem;
    font-weight: 500;
    line-height: 1.45;
}

.au-alert i {
    margin-top: 2px;
    flex-shrink: 0;
}

.au-alert-text {
    flex: 1;
}

.au-alert-dismiss {
    border: none;
    background: transparent;
    color: inherit;
    opacity: 0.65;
    cursor: pointer;
    padding: 0 2px;
}

.au-alert-dismiss:hover {
    opacity: 1;
}

.au-alert-danger {
    background: #fef2f2;
    border-color: #fecaca;
    color: #991b1b;
}

.au-alert-warning {
    background: #fffbeb;
    border-color: #fde68a;
    color: #92400e;
}

.au-alert-success {
    background: #ecfdf5;
    border-color: #a7f3d0;
    color: #065f46;
}

.au-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: 99px;
    font-size: 0.72rem;
    font-weight: 600;
    white-space: nowrap;
}

.au-pill-sm {
    padding: 2px 8px;
    font-size: 0.68rem;
}

.au-pill-neutral {
    background: var(--au-muted);
    color: var(--au-ink-2);
}

.au-pill-sky {
    background: var(--au-accent-soft);
    color: var(--au-accent-hover);
}

.au-pill-emerald {
    background: #ecfdf5;
    color: #047857;
}

.au-pill-amber {
    background: #fffbeb;
    color: #b45309;
}

.au-pill-danger {
    background: #fef2f2;
    color: #b91c1c;
}

/* ── Center States & Progress ── */
.au-center-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 12px;
    padding: 40px 18px;
}

.au-spinner {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 3px solid var(--au-border);
    border-top-color: var(--au-accent);
    animation: au-spin 0.7s linear infinite;
}

@keyframes au-spin {
    to { transform: rotate(360deg); }
}

.au-done-badge {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: #ecfdf5;
    color: #059669;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.25rem;
}

.au-state-title {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--au-ink);
}

.au-state-sub {
    margin: 0;
    font-size: 0.84rem;
    color: var(--au-ink-2);
}

.au-progress-wrap {
    width: 100%;
    max-width: 380px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.au-progress-track {
    height: 8px;
    background: var(--au-muted);
    border-radius: 99px;
    overflow: hidden;
    border: 1px solid var(--au-border);
}

.au-progress-fill {
    height: 100%;
    background: var(--au-accent);
    border-radius: 99px;
    transition: width 0.25s ease;
}

.au-progress-fill.danger {
    background: #dc2626;
}

.au-progress-label {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--au-ink-2);
}

/* ── YouTube Review List ── */
.au-review-wrap {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.au-review-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
}

.au-review-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}

.au-section-title {
    margin: 0;
    font-size: 0.96rem;
    font-weight: 700;
    color: var(--au-ink);
}

.au-draft-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: 440px;
    overflow-y: auto;
    padding-right: 4px;
}

.au-draft-card {
    border: 1px solid var(--au-border);
    border-radius: 14px;
    padding: 12px;
    background: var(--au-surface);
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color 0.15s, opacity 0.15s, background 0.15s;
}

.au-draft-card:hover {
    border-color: var(--au-border-strong);
}

.au-draft-card.skipped {
    opacity: 0.58;
    background: var(--au-canvas);
}

.au-draft-main {
    display: flex;
    align-items: flex-start;
    gap: 10px;
}

.au-checkbox {
    width: 17px;
    height: 17px;
    margin-top: 14px;
    accent-color: var(--au-accent);
    cursor: pointer;
    flex-shrink: 0;
}

.au-order-input {
    width: 48px;
    margin-top: 6px;
    padding: 6px 4px;
    border: 1px solid var(--au-border-strong);
    border-radius: 8px;
    text-align: center;
    font-family: inherit;
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--au-ink);
    background: var(--au-canvas);
    flex-shrink: 0;
}

.au-thumb-box {
    position: relative;
    width: 108px;
    aspect-ratio: 16 / 9;
    border-radius: 8px;
    overflow: hidden;
    background: var(--au-muted);
    border: 1px solid var(--au-border);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--au-ink-3);
    flex-shrink: 0;
}

.au-thumb-sm {
    width: 96px;
}

.au-thumb-box img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
}

.au-thumb-dur {
    position: absolute;
    right: 4px;
    bottom: 4px;
    padding: 1px 5px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.94);
    color: var(--au-ink);
    font-size: 0.65rem;
    font-weight: 700;
    box-shadow: 0 1px 3px rgba(24, 24, 27, 0.14);
}

.au-draft-fields {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.au-draft-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}

.au-inline-input {
    flex: 1;
    min-width: 180px;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--au-ink);
    font-family: inherit;
    font-size: 0.86rem;
    font-weight: 600;
    transition: border-color 0.15s, background 0.15s;
}

.au-inline-input:hover {
    border-color: var(--au-border);
    background: var(--au-canvas);
}

.au-inline-input:focus {
    border-color: var(--au-accent);
    background: var(--au-surface);
    outline: none;
}

.au-draft-meta-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto auto;
    gap: 6px;
    align-items: center;
}

.au-mini-input {
    width: 100%;
    padding: 6px 9px;
    border: 1px solid var(--au-border);
    border-radius: 8px;
    background: var(--au-canvas);
    color: var(--au-ink);
    font-family: inherit;
    font-size: 0.78rem;
}

.au-mini-input:focus {
    border-color: var(--au-accent);
    background: var(--au-surface);
    outline: none;
}

.au-ghost-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--au-border);
    background: var(--au-surface);
    color: var(--au-ink-2);
    font-family: inherit;
    font-size: 0.74rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
}

.au-ghost-chip:hover {
    background: var(--au-muted);
    color: var(--au-ink);
    border-color: var(--au-border-strong);
}

.au-ghost-chip.restore {
    color: var(--au-accent);
    border-color: var(--au-accent-soft);
    background: var(--au-accent-soft);
}

.au-draft-desc-panel {
    padding-top: 10px;
    border-top: 1px solid var(--au-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
}

/* ── Footer Bar ── */
.au-footer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-top: 14px;
    border-top: 1px solid var(--au-border);
    flex-wrap: wrap;
}

.au-footer-right {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
}

.au-footer-count {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--au-ink-3);
}

/* ── Manage Videos ── */
.au-manage-wrap {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.au-manage-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 230px;
    gap: 10px;
    align-items: center;
}

.au-search-box {
    position: relative;
    display: flex;
    align-items: center;
}

.au-search-box > i {
    position: absolute;
    left: 12px;
    color: var(--au-ink-3);
    font-size: 0.84rem;
    pointer-events: none;
}

.au-search-input {
    width: 100%;
    padding: 10px 36px 10px 36px;
    border: 1px solid var(--au-border-strong);
    border-radius: 10px;
    background: var(--au-canvas);
    color: var(--au-ink);
    font-family: inherit;
    font-size: 0.85rem;
    transition: border-color 0.15s, background 0.15s;
}

.au-search-input:focus {
    background: var(--au-surface);
    border-color: var(--au-accent);
    box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.12);
    outline: none;
}

.au-search-clear {
    position: absolute;
    right: 6px;
    width: 28px;
    height: 28px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--au-ink-3);
    cursor: pointer;
}

.au-search-clear:hover {
    background: var(--au-muted);
    color: var(--au-ink);
}

.au-manage-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.au-count-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--au-ink-3);
}

.au-manage-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.au-manage-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--au-border);
    border-radius: 12px;
    background: var(--au-surface);
    transition: border-color 0.15s, background 0.15s;
}

.au-manage-row:hover {
    border-color: var(--au-border-strong);
    background: var(--au-canvas);
}

.au-manage-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.au-manage-title-line {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}

.au-manage-title {
    font-size: 0.86rem;
    font-weight: 700;
    color: var(--au-ink);
    line-height: 1.3;
}

.au-manage-sub-line {
    font-size: 0.75rem;
    color: var(--au-ink-3);
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}

.au-manage-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}

.au-row-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--au-border);
    background: var(--au-surface);
    color: var(--au-ink-2);
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
}

.au-row-btn:hover {
    background: var(--au-muted);
    color: var(--au-ink);
    border-color: var(--au-border-strong);
}

.au-row-btn.danger:hover {
    background: #fef2f2;
    color: #b91c1c;
    border-color: #fecaca;
}

.au-confirm-label {
    font-size: 0.74rem;
    font-weight: 700;
    color: #b91c1c;
    margin-right: 2px;
}

.au-mini-btn {
    padding: 5px 10px;
    border-radius: 7px;
    border: 1px solid var(--au-border-strong);
    background: var(--au-surface);
    color: var(--au-ink);
    font-family: inherit;
    font-size: 0.73rem;
    font-weight: 700;
    cursor: pointer;
}

.au-mini-btn:hover:not(:disabled) {
    background: var(--au-muted);
}

.au-mini-btn.danger {
    background: #dc2626;
    border-color: #dc2626;
    color: #ffffff;
}

.au-mini-btn.danger:hover:not(:disabled) {
    background: #b91c1c;
}

.au-load-more-wrap {
    display: flex;
    justify-content: center;
    padding-top: 8px;
}

.au-empty-box {
    text-align: center;
    padding: 40px 20px;
    border: 1px dashed var(--au-border-strong);
    border-radius: 14px;
    background: var(--au-canvas);
    color: var(--au-ink-3);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    font-size: 0.86rem;
}

.au-empty-box i {
    font-size: 1.5rem;
}

.au-empty-box p {
    margin: 0;
}

/* ── Inline Edit Drawer ── */
.au-edit-drawer {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.au-edit-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--au-border);
}

.au-chip-group {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.au-select-chip {
    padding: 6px 11px;
    border-radius: 99px;
    border: 1px solid var(--au-border-strong);
    background: var(--au-surface);
    color: var(--au-ink-2);
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.au-select-chip:hover {
    background: var(--au-muted);
    color: var(--au-ink);
}

.au-select-chip.active {
    background: var(--au-accent-soft);
    border-color: var(--au-accent);
    color: var(--au-accent-hover);
}

/* ── Structured Light Status Lists & Summary Cards ── */
.au-summary-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
}

.au-stat-card {
    padding: 14px;
    border-radius: 12px;
    border: 1px solid var(--au-border);
    background: var(--au-canvas);
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.au-stat-card.emerald {
    background: #ecfdf5;
    border-color: #bbf7d0;
    color: #065f46;
}

.au-stat-card.sky {
    background: #f0f9ff;
    border-color: #bae6fd;
    color: #075985;
}

.au-stat-card.amber {
    background: #fffbeb;
    border-color: #fde68a;
    color: #92400e;
}

.au-stat-card.danger {
    background: #fef2f2;
    border-color: #fecaca;
    color: #991b1b;
}

.au-stat-num {
    font-size: 1.45rem;
    font-weight: 800;
    line-height: 1.1;
}

.au-stat-lbl {
    font-size: 0.74rem;
    font-weight: 600;
    opacity: 0.85;
}

.au-status-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--au-border);
    border-radius: 12px;
    background: var(--au-canvas);
    max-height: 280px;
    overflow-y: auto;
}

.au-status-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--au-border);
}

.au-status-item:last-child {
    border-bottom: none;
}

.au-status-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.au-status-title {
    font-size: 0.81rem;
    font-weight: 600;
    color: var(--au-ink);
    word-break: break-word;
}

.au-status-detail {
    font-size: 0.74rem;
    color: var(--au-ink-3);
    word-break: break-word;
}

/* ── Mobile Responsive ── */
@media (max-width: 720px) {
    .au-backdrop {
        padding: 10px;
        align-items: flex-end;
    }

    .au-panel {
        max-height: 94vh;
        border-radius: 20px 20px 14px 14px;
    }

    .au-header {
        padding: 14px 16px;
    }

    .au-body {
        padding: 16px;
    }

    .au-grid-2,
    .au-grid-3,
    .au-grid-4,
    .au-manage-toolbar {
        grid-template-columns: 1fr;
    }

    .au-draft-main {
        flex-wrap: wrap;
    }

    .au-thumb-box {
        width: 88px;
    }

    .au-draft-fields {
        width: 100%;
    }

    .au-draft-meta-row {
        grid-template-columns: 1fr 1fr;
    }

    .au-manage-row {
        flex-wrap: wrap;
        align-items: flex-start;
    }

    .au-manage-actions {
        width: 100%;
        justify-content: flex-end;
        padding-top: 6px;
        border-top: 1px solid var(--au-border);
    }

    .au-hide-xs {
        display: none;
    }
}

.au-toggle-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 11px 13px;
    border-radius: 12px;
    border: 1px solid var(--au-border);
    background: var(--au-surface-subtle, #f7f6f2);
    cursor: pointer;
    font-size: 0.84rem;
    color: var(--au-ink);
    line-height: 1.35;
}

.au-toggle-row input {
    margin-top: 2px;
    flex-shrink: 0;
}

.au-toggle-row strong {
    display: block;
    font-weight: 700;
}

.au-toggle-hint {
    display: block;
    margin-top: 2px;
    font-size: 0.76rem;
    color: var(--au-muted);
    font-weight: 400;
}

.au-load-more-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    border-radius: 12px;
    border: 1px solid #bae6fd;
    background: #f0f9ff;
    color: #0369a1;
    font-size: 0.83rem;
    font-weight: 600;
}

.au-btn-sm {
    min-height: 32px;
    padding: 0 12px;
    font-size: 0.78rem;
}

.au-btn-spinner.dark {
    border-color: rgba(15, 23, 42, 0.2);
    border-top-color: #0284c7;
}
</style>