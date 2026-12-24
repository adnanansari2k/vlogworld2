<script setup>
import { ref, computed, reactive, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import L from 'leaflet';
import {
    doc, setDoc, collection,
    getDocs, deleteDoc, query, where
} from 'firebase/firestore';
import { db } from '../firebase/init';

const SESSION_KEY = 'vw_admin_token';

// ── Auth gate (verified server-side via Netlify Function) ─────
const authenticated = ref(false);
const checkingAuth = ref(false);
const authToken = ref(sessionStorage.getItem(SESSION_KEY) || '');
const passwordInput = ref('');
const authError = ref('');
const serverFeatures = reactive({ youtubeApi: true, geminiAi: false });

const verifyExistingToken = async () => {
    if (!authToken.value) return;
    checkingAuth.value = true;
    try {
        const res = await fetch('/api/admin-auth', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authToken.value}`
            },
            body: JSON.stringify({ action: 'verify' })
        });
        if (res.ok) {
            authenticated.value = true;
        } else {
            sessionStorage.removeItem(SESSION_KEY);
            authToken.value = '';
        }
    } catch {
        // Keep user on login screen if function endpoint is unreachable
        authToken.value = '';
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
        const res = await fetch('/api/admin-auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: passwordInput.value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
            authError.value = data.error || 'Login failed. Check ADMIN_PASSWORD on Netlify.';
            passwordInput.value = '';
            return;
        }
        authToken.value = data.token;
        sessionStorage.setItem(SESSION_KEY, data.token);
        if (data.features) {
            serverFeatures.youtubeApi = !!data.features.youtubeApi;
            serverFeatures.geminiAi = !!data.features.geminiAi;
        }
        authenticated.value = true;
        passwordInput.value = '';
    } catch {
        authError.value = 'Could not reach /api/admin-auth. Make sure this is running on Netlify.';
    } finally {
        checkingAuth.value = false;
    }
};

const logout = () => {
    authenticated.value = false;
    authToken.value = '';
    sessionStorage.removeItem(SESSION_KEY);
};

// ── Tabs ──────────────────────────────────────────────────────
const activeTab = ref('sync'); // 'sync' | 'upload' | 'clean' | 'validate'

// ── Shared log helper ─────────────────────────────────────────
const log = reactive({ lines: [], error: false });
const addLog = (msg, isErr = false) => { log.lines.push({ msg, isErr }); log.error = isErr; };
const clearLog = () => { log.lines = []; log.error = false; };

// ─────────────────────────────────────────────────────────────
// TAB 1 — YOUTUBE SYNC (Netlify Function + Interactive Pin Map)
// ─────────────────────────────────────────────────────────────
const syncForm = reactive({
    url: '',
    seriesId: '',
    creatorName: '',
    maxVideos: 25
});
const syncState = ref('idle'); // idle | fetching | review | saving | done | error
const syncError = ref('');
const syncMeta = reactive({ playlistTitle: '', extractionMode: '', geocodedCount: 0, total: 0 });
const syncDrafts = ref([]);
const selectedDraftIdx = ref(null);
const geocodingIdx = ref(null);
const saveProgress = reactive({ current: 0, total: 0 });

const previewMapEl = ref(null);
let previewMap = null;
let previewMarkers = [];
let previewLine = null;

const isValidCoord = (lat, lng) =>
    typeof lat === 'number' && Number.isFinite(lat) &&
    typeof lng === 'number' && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

const includedDrafts = computed(() =>
    syncDrafts.value.filter((d) => d._include)
);
const includedMappedCount = computed(() =>
    includedDrafts.value.filter((d) => isValidCoord(d.location?.lat, d.location?.lng)).length
);
const savePct = computed(() =>
    saveProgress.total > 0 ? Math.round((saveProgress.current / saveProgress.total) * 100) : 0
);

const destroyPreviewMap = () => {
    if (previewMap) {
        previewMap.remove();
        previewMap = null;
        previewMarkers = [];
        previewLine = null;
    }
};

const refreshPreviewMap = (fit = false) => {
    if (!previewMap) return;
    previewMarkers.forEach((m) => previewMap.removeLayer(m));
    previewMarkers = [];
    if (previewLine) {
        previewMap.removeLayer(previewLine);
        previewLine = null;
    }

    const mapped = syncDrafts.value
        .map((d, idx) => ({ d, idx }))
        .filter(({ d }) => d._include && isValidCoord(d.location?.lat, d.location?.lng))
        .sort((a, b) => (a.d.series_info?.order || 0) - (b.d.series_info?.order || 0));

    const pts = [];
    mapped.forEach(({ d, idx }) => {
        const isSel = selectedDraftIdx.value === idx;
        const pos = [d.location.lat, d.location.lng];
        pts.push(pos);

        const icon = L.divIcon({
            className: 'custom-icon',
            html: `<div class="au-pin ${isSel ? 'selected' : ''}">${d.series_info?.order || idx + 1}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });

        const m = L.marker(pos, { icon, draggable: true }).addTo(previewMap);
        m.bindTooltip(`${d.series_info?.order || idx + 1}. ${d.location.city || d.title}`, {
            direction: 'top',
            offset: [0, -10]
        });
        m.on('click', () => {
            selectedDraftIdx.value = idx;
            refreshPreviewMap(false);
        });
        m.on('dragend', () => {
            const ll = m.getLatLng();
            d.location.lat = Number(ll.lat.toFixed(5));
            d.location.lng = Number(ll.lng.toFixed(5));
            selectedDraftIdx.value = idx;
            refreshPreviewMap(false);
        });
        previewMarkers.push(m);
    });

    if (pts.length >= 2) {
        previewLine = L.polyline(pts, {
            color: '#38bdf8',
            weight: 2.5,
            opacity: 0.75,
            dashArray: '6, 8'
        }).addTo(previewMap);
    }

    if (fit && pts.length > 0) {
        const bounds = L.latLngBounds(pts);
        if (bounds.isValid()) previewMap.fitBounds(bounds, { padding: [36, 36], maxZoom: 10 });
    }
};

const initPreviewMap = async () => {
    await nextTick();
    if (!previewMapEl.value) return;
    destroyPreviewMap();

    previewMap = L.map(previewMapEl.value, {
        zoomControl: true,
        attributionControl: false
    }).setView([26, 56], 3);

    const cartoKey = import.meta.env.VITE_CARTO_API_KEY || 'cb1_4qrd_1_49799b197c576d366235040f';
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`, {
        maxZoom: 19,
        subdomains: 'abcd'
    }).addTo(previewMap);

    // Click on map to place or move the currently selected episode pin
    previewMap.on('click', (e) => {
        if (selectedDraftIdx.value == null) return;
        const target = syncDrafts.value[selectedDraftIdx.value];
        if (!target) return;
        target.location.lat = Number(e.latlng.lat.toFixed(5));
        target.location.lng = Number(e.latlng.lng.toFixed(5));
        target._include = true;
        refreshPreviewMap(false);
    });

    refreshPreviewMap(true);
    setTimeout(() => { if (previewMap) previewMap.invalidateSize(true); }, 200);
};

watch(syncState, (val) => {
    if (val === 'review') initPreviewMap();
    else if (val === 'idle' || val === 'done') destroyPreviewMap();
});

watch(activeTab, (tab) => {
    if (tab === 'sync' && syncState.value === 'review') initPreviewMap();
    else destroyPreviewMap();
});

const fetchFromYouTube = async () => {
    if (!syncForm.url.trim()) return;
    syncState.value = 'fetching';
    syncError.value = '';
    syncDrafts.value = [];
    selectedDraftIdx.value = null;

    try {
        const res = await fetch('/api/youtube-sync', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authToken.value}`
            },
            body: JSON.stringify({
                url: syncForm.url.trim(),
                seriesId: syncForm.seriesId.trim(),
                creatorName: syncForm.creatorName.trim(),
                maxVideos: syncForm.maxVideos
            })
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
            logout();
            authError.value = 'Session expired. Please log in again.';
            return;
        }
        if (!res.ok || !data.ok) {
            throw new Error(data.error || 'Failed to sync from YouTube.');
        }

        syncDrafts.value = (data.videos || []).map((v) => ({
            ...v,
            _include: true
        }));
        syncMeta.playlistTitle = data.playlistTitle || '';
        syncMeta.extractionMode = data.extractionMode || 'smart-parser';
        syncMeta.geocodedCount = data.geocodedCount || 0;
        syncMeta.total = data.total || syncDrafts.value.length;
        if (!syncForm.seriesId && data.seriesId) syncForm.seriesId = data.seriesId;
        if (!syncForm.creatorName && data.channelTitle) syncForm.creatorName = data.channelTitle;
        if (syncDrafts.value.length > 0) selectedDraftIdx.value = 0;

        syncState.value = 'review';
    } catch (e) {
        syncError.value = e.message || 'Could not fetch playlist.';
        syncState.value = 'error';
    }
};

const geocodeDraft = async (idx) => {
    const d = syncDrafts.value[idx];
    if (!d) return;
    const queryStr = [d.location.city, d.location.country].filter(Boolean).join(', ');
    if (!queryStr) return;

    geocodingIdx.value = idx;
    try {
        const res = await fetch('/api/youtube-sync', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authToken.value}`
            },
            body: JSON.stringify({ action: 'geocode', query: queryStr })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok && data.result) {
            d.location.lat = data.result.lat;
            d.location.lng = data.result.lng;
            if (!d.location.country && data.result.country) d.location.country = data.result.country;
            selectedDraftIdx.value = idx;
            refreshPreviewMap(false);
            previewMap?.panTo([data.result.lat, data.result.lng]);
        } else {
            syncError.value = data.error || `No coordinates found for "${queryStr}".`;
        }
    } catch {
        syncError.value = 'Geocoding request failed.';
    } finally {
        geocodingIdx.value = null;
    }
};

const selectDraft = (idx) => {
    selectedDraftIdx.value = idx;
    const d = syncDrafts.value[idx];
    if (d && isValidCoord(d.location?.lat, d.location?.lng) && previewMap) {
        previewMap.panTo([d.location.lat, d.location.lng], { animate: true });
    }
    refreshPreviewMap(false);
};

const saveSyncedVideos = async () => {
    const toSave = includedDrafts.value;
    if (!toSave.length) return;
    syncState.value = 'saving';
    syncError.value = '';
    saveProgress.current = 0;
    saveProgress.total = toSave.length;

    try {
        const seriesId = syncForm.seriesId.trim() || toSave[0].series_id;
        for (const d of toSave) {
            const payload = {
                youtube_id: d.youtube_id,
                title: d.title,
                creator: syncForm.creatorName.trim() || d.creator,
                duration_min: Number(d.duration_min) || 0,
                date_added: d.date_added || new Date().toISOString().split('T')[0],
                series_id: seriesId,
                series_info: {
                    order: Number(d.series_info?.order) || 1,
                    name: d.series_info?.name || seriesId
                },
                location: {
                    city: d.location?.city || '',
                    country: d.location?.country || '',
                    lat: isValidCoord(d.location?.lat, d.location?.lng) ? d.location.lat : null,
                    lng: isValidCoord(d.location?.lat, d.location?.lng) ? d.location.lng : null
                },
                distance_km: Number(d.distance_km) || 0,
                elevation: d.elevation || { max_m: 0 },
                experience: d.experience || { season: '', difficulty_score: null, landscape: [], weather: [] }
            };
            if (d.route_start?.coordinates && isValidCoord(d.route_start.coordinates[0], d.route_start.coordinates[1])) {
                payload.route_start = {
                    name: d.route_start_name || d.route_start.name || '',
                    coordinates: d.route_start.coordinates
                };
            }
            await setDoc(doc(db, 'vlogs', d.youtube_id), payload);
            saveProgress.current++;
        }
        syncState.value = 'done';
    } catch (e) {
        syncError.value = 'Firestore save failed: ' + e.message;
        syncState.value = 'review';
    }
};

const resetSync = () => {
    destroyPreviewMap();
    syncState.value = 'idle';
    syncError.value = '';
    syncDrafts.value = [];
    selectedDraftIdx.value = null;
    saveProgress.current = 0;
    saveProgress.total = 0;
};

// ─────────────────────────────────────────────────────────────
// TAB 2 — SMART JSON UPLOAD
// ─────────────────────────────────────────────────────────────
const uploadJson = ref('');
const uploadState = ref('idle'); // idle | analyzing | confirm | uploading | done | error
const uploadAnalysis = reactive({ toDelete: [], data: [] });
const uploadProgress = reactive({ current: 0, total: 0 });

const parseUploadJson = () => {
    try {
        const parsed = JSON.parse(uploadJson.value);
        if (!Array.isArray(parsed)) throw new Error('Data must be a JSON array [ ]');
        return parsed;
    } catch (e) {
        throw new Error('Invalid JSON: ' + e.message);
    }
};

const analyzeUpload = async () => {
    clearLog();
    uploadState.value = 'analyzing';
    uploadAnalysis.toDelete = [];
    uploadAnalysis.data = [];
    try {
        const data = parseUploadJson();
        addLog(`🔍 Analyzing ${data.length} videos...`);
        const today = new Date().toISOString().split('T')[0];
        data.forEach((v) => { if (!v.date_added) v.date_added = today; });

        addLog('📡 Checking database for existing episodes...');
        const snapshot = await getDocs(collection(db, 'vlogs'));
        const existing = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));

        const toDelete = [];
        data.forEach((newV) => {
            const match = existing.find((old) =>
                old.series_id === newV.series_id &&
                old.series_info?.order === newV.series_info?.order
            );
            if (match && match.youtube_id !== newV.youtube_id) {
                toDelete.push({ id: match.id, title: match.title, order: match.series_info?.order });
            }
        });

        if (toDelete.length) {
            addLog(`⚠️ Found ${toDelete.length} old episode(s) to replace:`);
            toDelete.forEach((d) => addLog(`   • Ep ${d.order}: ${d.title}`));
        } else {
            addLog('✅ No conflicting episodes found.');
        }

        uploadAnalysis.toDelete = toDelete;
        uploadAnalysis.data = data;
        addLog(`\n✅ Ready to upload ${data.length} videos.`);
        uploadState.value = 'confirm';
    } catch (e) {
        addLog('❌ ' + e.message, true);
        uploadState.value = 'error';
    }
};

const runUpload = async () => {
    uploadState.value = 'uploading';
    uploadProgress.current = 0;
    uploadProgress.total = uploadAnalysis.data.length;

    try {
        if (uploadAnalysis.toDelete.length) {
            addLog('🧹 Removing old duplicates...');
            for (const item of uploadAnalysis.toDelete) {
                await deleteDoc(doc(db, 'vlogs', item.id));
            }
        }

        addLog('📤 Uploading...');
        for (const video of uploadAnalysis.data) {
            await setDoc(doc(db, 'vlogs', video.youtube_id), video);
            uploadProgress.current++;
        }

        addLog(`✅ Done! ${uploadAnalysis.data.length} videos uploaded successfully.`);
        uploadState.value = 'done';
    } catch (e) {
        addLog('❌ Upload failed: ' + e.message, true);
        uploadState.value = 'error';
    }
};

const resetUpload = () => {
    uploadJson.value = '';
    uploadState.value = 'idle';
    uploadAnalysis.toDelete = [];
    uploadAnalysis.data = [];
    uploadProgress.current = 0;
    uploadProgress.total = 0;
    clearLog();
};

// ─────────────────────────────────────────────────────────────
// TAB 3 — SERIES CLEANER
// ─────────────────────────────────────────────────────────────
const cleanSeriesId = ref('');
const cleanState = ref('idle'); // idle | searching | confirm | deleting | done | error
const cleanFound = ref([]);
const cleanProgress = reactive({ current: 0, total: 0 });

const searchSeries = async () => {
    clearLog();
    cleanState.value = 'searching';
    cleanFound.value = [];
    const sid = cleanSeriesId.value.trim();
    if (!sid) { addLog('❌ Enter a series ID first.', true); cleanState.value = 'error'; return; }

    try {
        addLog(`🔍 Searching for series: "${sid}"...`);
        const q = query(collection(db, 'vlogs'), where('series_id', '==', sid));
        const snap = await getDocs(q);

        if (snap.empty) {
            addLog('❌ No videos found with that series ID.', true);
            cleanState.value = 'error';
            return;
        }

        cleanFound.value = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        addLog(`✅ Found ${cleanFound.value.length} videos in "${sid}":`);
        cleanFound.value
            .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0))
            .forEach((v) => addLog(`   • Ep ${v.series_info?.order || '?'}: ${v.title}`));
        addLog(`\n⚠️ This will permanently delete all ${cleanFound.value.length} episodes.`);
        cleanState.value = 'confirm';
    } catch (e) {
        addLog('❌ Error: ' + e.message, true);
        cleanState.value = 'error';
    }
};

const runClean = async () => {
    cleanState.value = 'deleting';
    cleanProgress.current = 0;
    cleanProgress.total = cleanFound.value.length;
    try {
        addLog('\n🗑️ Deleting...');
        for (const v of cleanFound.value) {
            await deleteDoc(doc(db, 'vlogs', v.id));
            cleanProgress.current++;
        }
        addLog(`\n✅ Done! Series "${cleanSeriesId.value}" has been cleared. You can now re-upload.`);
        cleanState.value = 'done';
    } catch (e) {
        addLog('❌ Delete failed: ' + e.message, true);
        cleanState.value = 'error';
    }
};

const resetClean = () => {
    cleanSeriesId.value = '';
    cleanState.value = 'idle';
    cleanFound.value = [];
    cleanProgress.current = 0;
    cleanProgress.total = 0;
    clearLog();
};

// ─────────────────────────────────────────────────────────────
// TAB 4 — JSON VALIDATOR (bug fixed)
// ─────────────────────────────────────────────────────────────
const validateJson = ref('');
const validateResult = reactive({ ok: [], warn: [], errors: [] });
const validateDone = ref(false);

const REQUIRED_FIELDS = ['youtube_id', 'title', 'creator'];
const RECOMMENDED_FIELDS = ['location', 'series_id', 'series_info', 'experience', 'distance_km'];

const runValidate = () => {
    validateResult.ok = [];
    validateResult.warn = [];
    validateResult.errors = [];
    validateDone.value = false;

    try {
        const data = JSON.parse(validateJson.value);
        if (!Array.isArray(data)) throw new Error('Must be a JSON array [ ]');

        data.forEach((v, i) => {
            const label = `[${i}] ${v.title || v.youtube_id || 'unknown'}`;
            const missing = REQUIRED_FIELDS.filter((f) => !v[f]);
            const missingRec = RECOMMENDED_FIELDS.filter((f) => !v[f]);

            if (missing.length) {
                validateResult.errors.push(`❌ ${label} — Missing required: ${missing.join(', ')}`);
            } else if (missingRec.length) {
                validateResult.warn.push(`⚠️ ${label} — Missing recommended: ${missingRec.join(', ')}`);
            } else {
                validateResult.ok.push(`✅ ${label}`);
            }
        });

        validateDone.value = true;
    } catch (e) {
        validateResult.errors.push('❌ JSON parse error: ' + e.message);
        validateDone.value = true;
    }
};

const copyToUpload = () => {
    uploadJson.value = validateJson.value;
    activeTab.value = 'upload';
};

const uploadPct = computed(() =>
    uploadProgress.total > 0 ? Math.round((uploadProgress.current / uploadProgress.total) * 100) : 0
);
const cleanPct = computed(() =>
    cleanProgress.total > 0 ? Math.round((cleanProgress.current / cleanProgress.total) * 100) : 0
);

const isWidePanel = computed(() => activeTab.value === 'sync' && syncState.value === 'review');

onMounted(() => {
    verifyExistingToken();
});
onBeforeUnmount(() => {
    destroyPreviewMap();
});
</script>

<template>
    <!-- ── Auth gate ── -->
    <div v-if="!authenticated" class="au-gate" @click.self="$emit('close')">
        <div class="au-login">
            <div class="au-login-icon">🔐</div>
            <div class="au-login-title">Admin Access</div>
            <div class="au-login-sub">VlogWorld Data Manager</div>
            <input
                v-model="passwordInput"
                type="password"
                placeholder="Enter admin password"
                class="au-pass-input"
                :disabled="checkingAuth"
                @keyup.enter="tryLogin"
                autofocus
            />
            <div v-if="authError" class="au-auth-error">{{ authError }}</div>
            <button class="au-login-btn" :disabled="checkingAuth" @click="tryLogin">
                {{ checkingAuth ? 'Verifying...' : 'Unlock' }}
            </button>
            <div class="au-login-hint">
                Verified securely via <code>ADMIN_PASSWORD</code> on Netlify.
            </div>
        </div>
    </div>

    <!-- ── Main panel ── -->
    <div v-else class="au-overlay" @click.self="$emit('close')">
        <div class="au-panel" :class="{ wide: isWidePanel }">

            <!-- Header -->
            <div class="au-header">
                <div class="au-header-left">
                    <span class="au-header-icon">⚙️</span>
                    <div>
                        <div class="au-title">Data Manager</div>
                        <div class="au-sub">VlogWorld Admin</div>
                    </div>
                </div>
                <div class="au-header-actions">
                    <button class="au-logout" @click="logout" title="Lock admin panel">Lock</button>
                    <button class="au-close" @click="$emit('close')">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>

            <!-- Tabs -->
            <div class="au-tabs">
                <button :class="['au-tab', { active: activeTab === 'sync' }]" @click="activeTab = 'sync'">
                    ▶️ YouTube Sync
                </button>
                <button :class="['au-tab', { active: activeTab === 'upload' }]" @click="activeTab = 'upload'">
                    📤 JSON Upload
                </button>
                <button :class="['au-tab', { active: activeTab === 'clean' }]" @click="activeTab = 'clean'">
                    🗑️ Clean Series
                </button>
                <button :class="['au-tab', { active: activeTab === 'validate' }]" @click="activeTab = 'validate'">
                    🔍 Validate
                </button>
            </div>

            <!-- ══ TAB: YOUTUBE SYNC ══ -->
            <div v-if="activeTab === 'sync'" class="au-body">
                <div v-if="syncState === 'idle' || syncState === 'error'" class="au-sync-form">
                    <div class="au-field-label">YouTube Playlist URL, Channel URL, or @handle</div>
                    <input
                        v-model="syncForm.url"
                        class="au-input"
                        placeholder="https://youtube.com/playlist?list=PL... or @channelhandle"
                        @keyup.enter="fetchFromYouTube"
                    />

                    <div class="au-row-2">
                        <div>
                            <div class="au-field-label">Series ID (optional)</div>
                            <input
                                v-model="syncForm.seriesId"
                                class="au-input"
                                placeholder="auto from playlist title"
                            />
                        </div>
                        <div>
                            <div class="au-field-label">Creator Name (optional)</div>
                            <input
                                v-model="syncForm.creatorName"
                                class="au-input"
                                placeholder="auto from channel"
                            />
                        </div>
                    </div>

                    <div class="au-row-2">
                        <div>
                            <div class="au-field-label">Max Videos</div>
                            <select v-model.number="syncForm.maxVideos" class="au-input">
                                <option :value="10">10 videos</option>
                                <option :value="25">25 videos</option>
                                <option :value="50">50 videos</option>
                            </select>
                        </div>
                        <div class="au-ai-pill">
                            <span class="au-ai-dot" :class="{ on: serverFeatures.geminiAi }"></span>
                            <span>
                                {{ serverFeatures.geminiAi ? 'Gemini AI extraction active' : 'Smart parser + OpenStreetMap (add GEMINI_API_KEY for AI)' }}
                            </span>
                        </div>
                    </div>

                    <div v-if="syncError" class="au-danger-box">{{ syncError }}</div>

                    <div class="au-hint">
                        Fetches titles, durations, thumbnails, and order automatically via YouTube Data API, guesses city &amp; country coordinates, and lets you review/adjust every pin on a map before saving.
                    </div>

                    <button class="au-btn-primary" @click="fetchFromYouTube" :disabled="!syncForm.url.trim()">
                        Fetch &amp; Auto-Locate →
                    </button>
                </div>

                <!-- Fetching -->
                <div v-else-if="syncState === 'fetching'" class="au-status-wrap" style="padding: 36px 0;">
                    <div class="au-spinner"></div>
                    <div class="au-sync-loading-text">Fetching videos from YouTube &amp; locating stops...</div>
                </div>

                <!-- Review with interactive map -->
                <div v-else-if="syncState === 'review'" class="au-review-wrap">
                    <div class="au-review-bar">
                        <div class="au-review-meta">
                            <strong>{{ syncMeta.playlistTitle || syncForm.seriesId }}</strong>
                            <span class="au-chip">
                                {{ syncMeta.extractionMode === 'gemini-ai' ? '✨ Gemini AI' : '🧭 Smart Parser' }}
                            </span>
                            <span class="au-chip ok">{{ includedMappedCount }} / {{ includedDrafts.length }} pinned</span>
                        </div>
                        <div class="au-hint" style="margin:0;">
                            Select an episode and <strong>click the map</strong> (or drag any pin) to set/adjust its location.
                        </div>
                    </div>

                    <div v-if="syncError" class="au-danger-box">{{ syncError }}</div>

                    <div class="au-review-grid">
                        <div class="au-preview-map-wrap">
                            <div ref="previewMapEl" class="au-preview-map"></div>
                        </div>

                        <div class="au-draft-list">
                            <div
                                v-for="(d, idx) in syncDrafts"
                                :key="d.youtube_id"
                                class="au-draft-row"
                                :class="{ selected: selectedDraftIdx === idx, excluded: !d._include }"
                                @click="selectDraft(idx)"
                            >
                                <div class="au-draft-top">
                                    <input type="checkbox" v-model="d._include" @click.stop @change="refreshPreviewMap(false)" />
                                    <input
                                        type="number"
                                        min="1"
                                        v-model.number="d.series_info.order"
                                        class="au-order-input"
                                        @click.stop
                                        @change="refreshPreviewMap(false)"
                                    />
                                    <img :src="`https://img.youtube.com/vi/${d.youtube_id}/default.jpg`" class="au-draft-thumb" alt="" />
                                    <div class="au-draft-title-wrap">
                                        <input v-model="d.title" class="au-draft-title-input" @click.stop />
                                        <div class="au-draft-status-line">
                                            <span :class="['au-pin-status', isValidCoord(d.location.lat, d.location.lng) ? 'ok' : 'miss']">
                                                {{ isValidCoord(d.location.lat, d.location.lng) ? `${d.location.lat}, ${d.location.lng}` : 'Needs pin — click map or Geocode' }}
                                            </span>
                                            <span v-if="d.duration_min" class="au-dur-chip">{{ d.duration_min }}m</span>
                                        </div>
                                    </div>
                                </div>

                                <div class="au-draft-loc-row" @click.stop>
                                    <input v-model="d.location.city" class="au-mini-input" placeholder="City" />
                                    <input v-model="d.location.country" class="au-mini-input" placeholder="Country" />
                                    <button
                                        class="au-geo-btn"
                                        :disabled="geocodingIdx === idx"
                                        @click="geocodeDraft(idx)"
                                    >
                                        {{ geocodingIdx === idx ? '...' : 'Locate' }}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="au-btn-row au-review-actions">
                        <button class="au-btn-secondary" @click="resetSync">← Start Over</button>
                        <button
                            class="au-btn-primary"
                            :disabled="includedDrafts.length === 0"
                            @click="saveSyncedVideos"
                        >
                            Save {{ includedDrafts.length }} Videos to Firestore →
                        </button>
                    </div>
                </div>

                <!-- Saving -->
                <div v-else-if="syncState === 'saving'" class="au-status-wrap" style="padding: 28px 0;">
                    <div class="au-sync-loading-text">Saving episodes to Firestore...</div>
                    <div class="au-progress-wrap" style="width: 100%;">
                        <div class="au-progress-bar">
                            <div class="au-progress-fill" :style="{ width: savePct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ saveProgress.current }} / {{ saveProgress.total }} ({{ savePct }}%)</div>
                    </div>
                </div>

                <!-- Done -->
                <div v-else-if="syncState === 'done'" class="au-done-box">
                    <div class="au-done-icon">🎉</div>
                    <div class="au-done-title">Saved {{ saveProgress.current }} videos!</div>
                    <div class="au-hint">They're live in Firestore and plotted on your VlogWorld map right now.</div>
                    <button class="au-btn-secondary" @click="resetSync">Sync Another Playlist</button>
                </div>
            </div>

            <!-- ══ TAB: UPLOAD ══ -->
            <div v-if="activeTab === 'upload'" class="au-body">

                <div v-if="uploadState === 'idle'">
                    <div class="au-field-label">Paste your JSON array</div>
                    <textarea
                        v-model="uploadJson"
                        class="au-textarea"
                        placeholder='[{"youtube_id":"abc","title":"Ep 1",...}, ...]'
                        rows="10"
                    ></textarea>
                    <div class="au-hint">
                        Uses <strong>youtube_id</strong> as document ID. Same series + order = auto-replace old doc.
                    </div>
                    <button class="au-btn-primary" @click="analyzeUpload" :disabled="!uploadJson.trim()">
                        Analyze →
                    </button>
                </div>

                <div v-if="uploadState === 'analyzing'" class="au-status-wrap">
                    <div class="au-spinner"></div>
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                </div>

                <div v-if="uploadState === 'confirm'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div v-if="uploadAnalysis.toDelete.length" class="au-warning-box">
                        ⚠️ {{ uploadAnalysis.toDelete.length }} old episode(s) will be deleted before upload.
                    </div>
                    <div class="au-btn-row">
                        <button class="au-btn-secondary" @click="resetUpload">Cancel</button>
                        <button class="au-btn-danger" @click="runUpload">
                            Upload {{ uploadAnalysis.data.length }} videos
                        </button>
                    </div>
                </div>

                <div v-if="uploadState === 'uploading'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div class="au-progress-wrap">
                        <div class="au-progress-bar">
                            <div class="au-progress-fill" :style="{ width: uploadPct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ uploadProgress.current }} / {{ uploadProgress.total }} ({{ uploadPct }}%)</div>
                    </div>
                </div>

                <div v-if="uploadState === 'done' || uploadState === 'error'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <button class="au-btn-secondary" @click="resetUpload">Upload Another</button>
                </div>
            </div>

            <!-- ══ TAB: CLEAN SERIES ══ -->
            <div v-if="activeTab === 'clean'" class="au-body">

                <div v-if="cleanState === 'idle' || cleanState === 'error'">
                    <div class="au-field-label">Series ID to wipe</div>
                    <input
                        v-model="cleanSeriesId"
                        class="au-input"
                        placeholder="e.g. middle_east_tour"
                        @keyup.enter="searchSeries"
                    />
                    <div class="au-hint">
                        This will find <strong>all</strong> episodes with that <code>series_id</code> and delete them. Use before re-uploading a corrected series.
                    </div>
                    <button class="au-btn-primary" @click="searchSeries" :disabled="!cleanSeriesId.trim()">
                        Search →
                    </button>
                    <div v-if="log.lines.length" class="au-log-box" style="margin-top:12px">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                </div>

                <div v-if="cleanState === 'searching'" class="au-status-wrap">
                    <div class="au-spinner"></div>
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" class="au-log-line">{{ l.msg }}</div>
                    </div>
                </div>

                <div v-if="cleanState === 'confirm'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div class="au-danger-box">
                        ⛔ This action is <strong>permanent</strong>. All {{ cleanFound.length }} episodes in
                        <strong>"{{ cleanSeriesId }}"</strong> will be deleted from Firestore.
                    </div>
                    <div class="au-btn-row">
                        <button class="au-btn-secondary" @click="resetClean">Cancel</button>
                        <button class="au-btn-danger" @click="runClean">
                            Delete {{ cleanFound.length }} episodes
                        </button>
                    </div>
                </div>

                <div v-if="cleanState === 'deleting'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div class="au-progress-wrap">
                        <div class="au-progress-bar">
                            <div class="au-progress-fill red" :style="{ width: cleanPct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ cleanProgress.current }} / {{ cleanProgress.total }} deleted ({{ cleanPct }}%)</div>
                    </div>
                </div>

                <div v-if="cleanState === 'done'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <button class="au-btn-secondary" @click="resetClean">Clean Another</button>
                </div>
            </div>

            <!-- ══ TAB: VALIDATE JSON ══ -->
            <div v-if="activeTab === 'validate'" class="au-body">

                <div class="au-field-label">Paste JSON to validate before uploading</div>
                <textarea
                    v-model="validateJson"
                    class="au-textarea"
                    placeholder='[{"youtube_id":"...","title":"..."}]'
                    rows="8"
                ></textarea>

                <div class="au-btn-row">
                    <button class="au-btn-primary" @click="runValidate" :disabled="!validateJson.trim()">
                        Validate →
                    </button>
                    <button v-if="validateDone && !validateResult.errors.length" class="au-btn-secondary" @click="copyToUpload">
                        Copy to Upload tab →
                    </button>
                </div>

                <div v-if="validateDone" class="au-validate-results">
                    <div class="au-validate-summary">
                        <span class="vs-ok">✅ {{ validateResult.ok.length }} valid</span>
                        <span class="vs-warn">⚠️ {{ validateResult.warn.length }} warnings</span>
                        <span class="vs-err">❌ {{ validateResult.errors.length }} errors</span>
                    </div>
                    <div class="au-log-box">
                        <div v-for="(e, i) in validateResult.errors" :key="'e'+i" class="au-log-line error">{{ e }}</div>
                        <div v-for="(w, i) in validateResult.warn"   :key="'w'+i" class="au-log-line warn">{{ w }}</div>
                        <div v-for="(o, i) in validateResult.ok"     :key="'o'+i" class="au-log-line ok">{{ o }}</div>
                    </div>
                </div>
            </div>

        </div>
    </div>
</template>

<style>
.au-pin {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: #0ea5e9;
    color: white;
    border: 2px solid white;
    font-size: 10px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 12px rgba(14, 165, 233, 0.7), 0 3px 8px rgba(0, 0, 0, 0.5);
    cursor: grab;
}
.au-pin.selected {
    background: #f59e0b;
    transform: scale(1.18);
    box-shadow: 0 0 16px rgba(245, 158, 11, 0.9), 0 3px 10px rgba(0, 0, 0, 0.6);
}
</style>

<style scoped>
/* ── Auth gate ── */
.au-gate {
    position: fixed; inset: 0;
    background: rgba(15,23,42,0.72);
    backdrop-filter: blur(8px);
    z-index: 9999;
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
}
.au-login {
    background: white; border-radius: 20px; padding: 32px 28px;
    width: 100%; max-width: 340px;
    display: flex; flex-direction: column; align-items: center; gap: 12px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.28);
}
.au-login-icon { font-size: 2rem; }
.au-login-title { font-size: 1.05rem; font-weight: 900; color: #0f172a; }
.au-login-sub { font-size: 0.72rem; color: #94a3b8; font-weight: 600; margin-top: -6px; }
.au-pass-input { width: 100%; padding: 11px 14px; border-radius: 10px; border: 1.5px solid #e2e8f0; font-size: 0.9rem; outline: none; }
.au-pass-input:focus { border-color: #3b82f6; }
.au-auth-error { font-size: 0.75rem; color: #ef4444; font-weight: 600; text-align: center; }
.au-login-btn { width: 100%; padding: 12px; border-radius: 10px; border: none; background: #0f172a; color: white; font-weight: 800; font-size: 0.9rem; cursor: pointer; }
.au-login-btn:hover { background: #1e293b; }
.au-login-btn:disabled { opacity: 0.55; cursor: wait; }
.au-login-hint { font-size: 0.68rem; color: #94a3b8; text-align: center; }
.au-login-hint code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; color: #475569; }

/* ── Overlay + panel ── */
.au-overlay {
    position: fixed; inset: 0;
    background: rgba(15,23,42,0.68);
    backdrop-filter: blur(8px);
    z-index: 9999;
    display: flex; align-items: center; justify-content: center;
    padding: 16px;
}
.au-panel {
    background: white; border-radius: 20px;
    width: 100%; max-width: 520px; max-height: 92vh;
    display: flex; flex-direction: column;
    box-shadow: 0 28px 70px rgba(0,0,0,0.28);
    overflow: hidden;
    transition: max-width 0.2s ease;
}
.au-panel.wide { max-width: 980px; }

/* ── Header ── */
.au-header {
    background: #0f172a; padding: 14px 18px;
    display: flex; align-items: center; justify-content: space-between;
    flex-shrink: 0;
}
.au-header-left { display: flex; align-items: center; gap: 10px; }
.au-header-actions { display: flex; align-items: center; gap: 8px; }
.au-header-icon { font-size: 1.2rem; }
.au-title { font-size: 0.88rem; font-weight: 800; color: white; }
.au-sub { font-size: 0.6rem; color: rgba(255,255,255,0.45); letter-spacing: 0.8px; text-transform: uppercase; }
.au-logout { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.14); color: rgba(255,255,255,0.72); padding: 5px 10px; border-radius: 99px; font-size: 0.68rem; font-weight: 700; cursor: pointer; }
.au-logout:hover { background: rgba(255,255,255,0.16); color: white; }
.au-close { background: rgba(255,255,255,0.1); border: none; color: rgba(255,255,255,0.65); width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 0.8rem; display: flex; align-items: center; justify-content: center; }
.au-close:hover { background: rgba(255,255,255,0.2); color: white; }

/* ── Tabs ── */
.au-tabs { display: flex; border-bottom: 1px solid #f1f5f9; flex-shrink: 0; overflow-x: auto; }
.au-tab { flex: 1; white-space: nowrap; padding: 10px 8px; background: none; border: none; font-size: 0.72rem; font-weight: 700; color: #94a3b8; cursor: pointer; border-bottom: 2px solid transparent; transition: color 0.15s, border-color 0.15s; }
.au-tab.active { color: #0f172a; border-color: #0f172a; }

/* ── Scrollable body ── */
.au-body { flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 12px; -webkit-overflow-scrolling: touch; }

/* ── YouTube Sync ── */
.au-sync-form { display: flex; flex-direction: column; gap: 12px; }
.au-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: end; }
.au-ai-pill { display: flex; align-items: center; gap: 7px; font-size: 0.68rem; color: #64748b; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 10px; line-height: 1.3; }
.au-ai-dot { width: 8px; height: 8px; border-radius: 50%; background: #38bdf8; flex-shrink: 0; }
.au-ai-dot.on { background: #10b981; box-shadow: 0 0 8px rgba(16, 185, 129, 0.7); }
.au-sync-loading-text { font-size: 0.82rem; font-weight: 700; color: #475569; }

.au-review-wrap { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.au-review-bar { display: flex; flex-direction: column; gap: 4px; }
.au-review-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.88rem; color: #0f172a; }
.au-chip { font-size: 0.68rem; font-weight: 800; padding: 3px 8px; border-radius: 99px; background: #f1f5f9; color: #475569; }
.au-chip.ok { background: #ecfdf5; color: #047857; }

.au-review-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
@media (min-width: 780px) {
    .au-review-grid { grid-template-columns: 1fr 1.15fr; }
}
.au-preview-map-wrap { border-radius: 14px; overflow: hidden; border: 1px solid #e2e8f0; min-height: 260px; height: 100%; background: #0b1120; }
.au-preview-map { width: 100%; height: 100%; min-height: 260px; }

.au-draft-list { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; padding-right: 4px; }
.au-draft-row {
    border: 1.5px solid #e2e8f0;
    border-radius: 12px;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
}
.au-draft-row.selected { border-color: #f59e0b; background: #fffbeb; }
.au-draft-row.excluded { opacity: 0.52; }
.au-draft-top { display: flex; align-items: center; gap: 8px; }
.au-order-input { width: 42px; padding: 4px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.72rem; font-weight: 700; text-align: center; }
.au-draft-thumb { width: 56px; height: 34px; object-fit: cover; border-radius: 6px; flex-shrink: 0; background: #e2e8f0; }
.au-draft-title-wrap { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.au-draft-title-input { width: 100%; border: 1px solid transparent; background: transparent; font-size: 0.76rem; font-weight: 700; color: #0f172a; padding: 2px 4px; border-radius: 5px; }
.au-draft-title-input:focus { border-color: #3b82f6; background: white; outline: none; }
.au-draft-status-line { display: flex; align-items: center; gap: 6px; font-size: 0.64rem; padding-left: 4px; }
.au-pin-status.ok { color: #059669; font-weight: 700; }
.au-pin-status.miss { color: #b45309; font-weight: 700; }
.au-dur-chip { color: #64748b; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-weight: 700; }

.au-draft-loc-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 6px; }
.au-mini-input { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 7px; font-size: 0.72rem; outline: none; width: 100%; }
.au-mini-input:focus { border-color: #3b82f6; }
.au-geo-btn { padding: 6px 10px; border: none; border-radius: 7px; background: #0f172a; color: white; font-size: 0.7rem; font-weight: 700; cursor: pointer; }
.au-geo-btn:hover { background: #2563eb; }
.au-geo-btn:disabled { opacity: 0.5; cursor: wait; }

.au-review-actions { justify-content: space-between; padding-top: 6px; border-top: 1px solid #f1f5f9; }
.au-done-box { text-align: center; padding: 28px 16px; display: flex; flex-direction: column; align-items: center; gap: 10px; }
.au-done-icon { font-size: 2.2rem; }
.au-done-title { font-size: 1.05rem; font-weight: 900; color: #0f172a; }

/* ── Form elements ── */
.au-field-label { font-size: 0.65rem; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.7px; margin-bottom: 4px; }
.au-textarea {
    width: 100%; border-radius: 10px; border: 1.5px solid #e2e8f0;
    font-size: 0.78rem; font-family: 'Courier New', monospace; color: #0f172a;
    padding: 10px 12px; resize: vertical; outline: none; line-height: 1.5;
    box-sizing: border-box;
}
.au-textarea:focus { border-color: #3b82f6; }
.au-input {
    width: 100%; padding: 10px 12px; border-radius: 10px; border: 1.5px solid #e2e8f0;
    font-size: 0.84rem; color: #0f172a; outline: none; box-sizing: border-box; background: white;
}
.au-input:focus { border-color: #3b82f6; }
.au-hint { font-size: 0.7rem; color: #64748b; line-height: 1.5; margin: 6px 0; }
.au-hint code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 0.68rem; }
.au-hint strong { color: #334155; }

/* ── Buttons ── */
.au-btn-primary { padding: 11px 20px; border-radius: 10px; border: none; background: #0f172a; color: white; font-weight: 800; font-size: 0.84rem; cursor: pointer; transition: background 0.15s; align-self: flex-start; }
.au-btn-primary:hover { background: #1e293b; }
.au-btn-primary:disabled { opacity: 0.4; cursor: not-allowed; }
.au-btn-secondary { padding: 11px 20px; border-radius: 10px; border: 1.5px solid #e2e8f0; background: #f8fafc; color: #475569; font-weight: 700; font-size: 0.84rem; cursor: pointer; }
.au-btn-secondary:hover { background: #f1f5f9; }
.au-btn-danger { padding: 11px 20px; border-radius: 10px; border: none; background: #ef4444; color: white; font-weight: 800; font-size: 0.84rem; cursor: pointer; }
.au-btn-danger:hover { background: #dc2626; }
.au-btn-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }

/* ── Log box ── */
.au-log-box {
    background: #0f172a; border-radius: 10px; padding: 12px 14px;
    font-family: 'Courier New', monospace; font-size: 0.72rem; line-height: 1.7;
    max-height: 220px; overflow-y: auto; color: rgba(255,255,255,0.75);
}
.au-log-line { color: rgba(255,255,255,0.7); }
.au-log-line.error { color: #f87171; }
.au-log-line.warn { color: #fbbf24; }
.au-log-line.ok { color: #34d399; }

/* ── Progress ── */
.au-progress-wrap { display: flex; flex-direction: column; gap: 6px; }
.au-progress-bar { height: 8px; background: #e2e8f0; border-radius: 99px; overflow: hidden; }
.au-progress-fill { height: 100%; background: linear-gradient(90deg, #3b82f6, #06b6d4); border-radius: 99px; transition: width 0.3s ease; }
.au-progress-fill.red { background: linear-gradient(90deg, #ef4444, #f97316); }
.au-progress-label { font-size: 0.7rem; font-weight: 700; color: #64748b; text-align: center; }

/* ── Alerts ── */
.au-warning-box { background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 10px 14px; font-size: 0.78rem; color: #92400e; font-weight: 600; }
.au-danger-box { background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 10px; padding: 10px 14px; font-size: 0.78rem; color: #991b1b; font-weight: 600; line-height: 1.5; }

/* ── Spinner ── */
.au-status-wrap { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.au-spinner {
    width: 28px; height: 28px; border-radius: 50%;
    border: 3px solid #e2e8f0; border-top-color: #3b82f6;
    animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* ── Validate results ── */
.au-validate-results { display: flex; flex-direction: column; gap: 10px; }
.au-validate-summary { display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.76rem; font-weight: 700; }
.vs-ok { color: #059669; }
.vs-warn { color: #b45309; }
.vs-err { color: #dc2626; }
</style>