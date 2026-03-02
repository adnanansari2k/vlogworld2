<script setup>
import { ref, computed, reactive } from 'vue';
import {
    getFirestore, doc, setDoc, collection,
    getDocs, deleteDoc, query, where
} from 'firebase/firestore';
import { initializeApp, getApps } from 'firebase/app';

// â”€â”€ Firebase (reuse existing app if already initialized) â”€â”€â”€â”€â”€â”€
const firebaseConfig = {
    apiKey: "AIzaSyA2mmqlIH5zZ5qleK_Ax_osQcu1cc5riUE",
    authDomain: "vlog-a463e.firebaseapp.com",
    projectId: "vlog-a463e",
    storageBucket: "vlog-a463e.firebasestorage.app",
    messagingSenderId: "135677829461",
    appId: "1:135677829461:web:d09ea08c67dad2fb750fdc",
};
const firebaseApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

// â”€â”€ Auth gate â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const ADMIN_PASS     = 'admin123';
const authenticated  = ref(false);
const passwordInput  = ref('');
const authError      = ref('');

const tryLogin = () => {
    if (passwordInput.value === ADMIN_PASS) {
        authenticated.value = true;
        authError.value = '';
    } else {
        authError.value = 'Wrong password.';
        passwordInput.value = '';
    }
};

// â”€â”€ Tabs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const activeTab = ref('upload'); // 'upload' | 'clean' | 'validate'

// â”€â”€ Shared log helper â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const log = reactive({ lines: [], error: false });
const addLog  = (msg, isErr = false) => { log.lines.push({ msg, isErr }); log.error = isErr; };
const clearLog = () => { log.lines = []; log.error = false; };

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// TAB 1 â€” SMART UPLOAD (mirrors smart_upload.js)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const uploadJson   = ref('');
const uploadState  = ref('idle'); // idle | analyzing | confirm | uploading | done | error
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
        addLog(`ðŸ” Analyzing ${data.length} videosâ€¦`);
        const today = new Date().toISOString().split('T')[0];
        data.forEach(v => { if (!v.date_added) v.date_added = today; });

        addLog('ðŸ“¡ Checking database for existing episodesâ€¦');
        const snapshot = await getDocs(collection(db, 'vlogs'));
        const existing = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

        const toDelete = [];
        data.forEach(newV => {
            const match = existing.find(old =>
                old.series_id === newV.series_id &&
                old.series_info?.order === newV.series_info?.order
            );
            if (match && match.youtube_id !== newV.youtube_id) {
                toDelete.push({ id: match.id, title: match.title, order: match.series_info?.order });
            }
        });

        if (toDelete.length) {
            addLog(`🔍  Found ${toDelete.length} old episodes to replace:`);
            toDelete.forEach(d => addLog(`   â€¢ Ep ${d.order}: ${d.title}`));
        } else {
            addLog('✅ No conflicting episodes found.');
        }

        uploadAnalysis.toDelete = toDelete;
        uploadAnalysis.data = data;
        addLog(`\n✅ Ready to upload ${data.length} videos.`);
        uploadState.value = 'confirm';
    } catch (e) {
        addLog('❌' + e.message, true);
        uploadState.value = 'error';
    }
};

const runUpload = async () => {
    uploadState.value = 'uploading';
    uploadProgress.current = 0;
    uploadProgress.total = uploadAnalysis.data.length;

    try {
        // Delete old conflicting docs first
        if (uploadAnalysis.toDelete.length) {
            addLog('\✅ï¸  Removing old duplicatesâ€¦');
            for (const item of uploadAnalysis.toDelete) {
                await deleteDoc(doc(db, 'vlogs', item.id));
            }
        }

        addLog('🔍 Uploadingâ€¦');
        for (const video of uploadAnalysis.data) {
            await setDoc(doc(db, 'vlogs', video.youtube_id), video);
            uploadProgress.current++;
        }

        addLog(`\✅¨ Done! ${uploadAnalysis.data.length} videos uploaded successfully.`);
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

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// TAB 2 â€” SERIES CLEANER (mirrors cleanup_series.js)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const cleanSeriesId   = ref('');
const cleanState      = ref('idle'); // idle | searching | confirm | deleting | done | error
const cleanFound      = ref([]);
const cleanProgress   = reactive({ current: 0, total: 0 });

const searchSeries = async () => {
    clearLog();
    cleanState.value = 'searching';
    cleanFound.value = [];
    const sid = cleanSeriesId.value.trim();
    if (!sid) { addLog('❌ Enter a series ID first.', true); cleanState.value = 'error'; return; }

    try {
        addLog(`🔍 Searching for series: "${sid}"â€¦`);
        const q = query(collection(db, 'vlogs'), where('series_id', '==', sid));
        const snap = await getDocs(q);

        if (snap.empty) {
            addLog('❌ No videos found with that series ID.', true);
            cleanState.value = 'error';
            return;
        }

        cleanFound.value = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        addLog(`✅Found ${cleanFound.value.length} videos in "${sid}":`);
        cleanFound.value
            .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0))
            .forEach(v => addLog(`   â€¢ Ep ${v.series_info?.order || '?'}: ${v.title}`));
        addLog(`\n⚠️  This will permanently delete all ${cleanFound.value.length} episodes.`);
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
        addLog('\n🚀 Deletingâ€¦');
        for (const v of cleanFound.value) {
            await deleteDoc(doc(db, 'vlogs', v.id));
            cleanProgress.current++;
        }
        addLog(`\n✈️¨ Done! Series "${cleanSeriesId.value}" has been cleared. You can now re-upload.`);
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

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// TAB 3 â€” JSON VALIDATOR
// Parses and checks for missing required fields before uploading
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const validateJson  = ref('');
const validateResult = reactive({ ok: [], warn: [], errors: [] });
const validateDone  = ref(false);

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
            const missing = REQUIRED_FIELDS.filter(f => !v[f]);
            const missingRec = RECOMMENDED_FIELDS.filter(f => !v[f]);

            if (missing.length) {
            } else if (missingRec.length) {
                validateResult.errors.push(`❌ ${label} â€” Missing required: ${missing.join(', ')}`);
                validateResult.warn.push(`⚠️  ${label} â€” Missing recommended: ${missingRec.join(', ')}`);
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

// â”€â”€ Upload progress bar % â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const uploadPct = computed(() =>
    uploadProgress.total > 0 ? Math.round((uploadProgress.current / uploadProgress.total) * 100) : 0
);
const cleanPct = computed(() =>
    cleanProgress.total > 0 ? Math.round((cleanProgress.current / cleanProgress.total) * 100) : 0
);
</script>

<template>
    <!-- â”€â”€ Auth gate â”€â”€ -->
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
                @keyup.enter="tryLogin"
                autofocus
            />
            <div v-if="authError" class="au-auth-error">{{ authError }}</div>
            <button class="au-login-btn" @click="tryLogin">Unlock</button>
        </div>
    </div>

    <!-- â”€â”€ Main panel â”€â”€ -->
    <div v-else class="au-overlay" @click.self="$emit('close')">
        <div class="au-panel">

            <!-- Header -->
            <div class="au-header">
                <div class="au-header-left">
                    <span class="au-header-icon">⚙️</span>
                    <div>
                        <div class="au-title">Data Manager</div>
                        <div class="au-sub">VlogWorld Admin</div>
                    </div>
                </div>
                <button class="au-close" @click="$emit('close')">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>

            <!-- Tabs -->
            <div class="au-tabs">
                <button :class="['au-tab', { active: activeTab === 'upload' }]" @click="activeTab = 'upload'">
                    📤Upload
                </button>
                <button :class="['au-tab', { active: activeTab === 'clean' }]" @click="activeTab = 'clean'">
                    🗑️Clean Series
                </button>
                <button :class="['au-tab', { active: activeTab === 'validate' }]" @click="activeTab = 'validate'">
                    🔍 Validate JSON
                </button>
            </div>

            <!-- â•â• TAB: UPLOAD â•â• -->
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

                <!-- Analyzing spinner -->
                <div v-if="uploadState === 'analyzing'" class="au-status-wrap">
                    <div class="au-spinner"></div>
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                </div>

                <!-- Confirm -->
                <div v-if="uploadState === 'confirm'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div v-if="uploadAnalysis.toDelete.length" class="au-warning-box">
                        ⚡️ {{ uploadAnalysis.toDelete.length }} old episode(s) will be deleted before upload.
                    </div>
                    <div class="au-btn-row">
                        <button class="au-btn-secondary" @click="resetUpload">Cancel</button>
                        <button class="au-btn-danger" @click="runUpload">
                            Upload {{ uploadAnalysis.data.length }} videos
                        </button>
                    </div>
                </div>

                <!-- Uploading -->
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

                <!-- Done / Error -->
                <div v-if="uploadState === 'done' || uploadState === 'error'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <button class="au-btn-secondary" @click="resetUpload">Upload Another</button>
                </div>
            </div>

            <!-- â•â• TAB: CLEAN SERIES â•â• -->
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

                <!-- Confirm delete -->
                <div v-if="cleanState === 'confirm'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <div class="au-danger-box">
                        ⛔”This action is <strong>permanent</strong>. All {{ cleanFound.length }} episodes in
                        <strong>"{{ cleanSeriesId }}"</strong> will be deleted from Firestore.
                    </div>
                    <div class="au-btn-row">
                        <button class="au-btn-secondary" @click="resetClean">Cancel</button>
                        <button class="au-btn-danger" @click="runClean">
                            Delete {{ cleanFound.length }} episodes
                        </button>
                    </div>
                </div>

                <!-- Deleting -->
                <div v-if="cleanState === 'deleting'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" class="au-log-line">{{ l.msg }}</div>
                    </div>
                    <div class="au-progress-wrap">
                        <div class="au-progress-bar">
                            <div class="au-progress-fill red" :style="{ width: cleanPct + '%' }"></div>
                        </div>
                        <div class="au-progress-label">{{ cleanProgress.current }} / {{ cleanProgress.total }} deleted ({{ cleanPct }}%)</div>
                    </div>
                </div>

                <!-- Done -->
                <div v-if="cleanState === 'done'">
                    <div class="au-log-box">
                        <div v-for="(l, i) in log.lines" :key="i" :class="['au-log-line', { error: l.isErr }]">{{ l.msg }}</div>
                    </div>
                    <button class="au-btn-secondary" @click="resetClean">Clean Another</button>
                </div>
            </div>

<!-- â•â• TAB: VALIDATE JSON â•â• -->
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

                <!-- Results -->
                <div v-if="validateDone" class="au-validate-results">
                    <div class="au-validate-summary">
                        <span class="vs-ok">✅{{ validateResult.ok.length }} valid</span>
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

<style scoped>
/* â”€â”€ Auth gate â”€â”€ */
.au-gate {
    position: fixed; inset: 0;
    background: rgba(15,23,42,0.7);
    backdrop-filter: blur(8px);
    z-index: 9999;
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
}
.au-login {
    background: white; border-radius: 20px; padding: 32px 28px;
    width: 100%; max-width: 320px;
    display: flex; flex-direction: column; align-items: center; gap: 12px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.25);
}
.au-login-icon  { font-size: 2rem; }
.au-login-title { font-size: 1rem;  font-weight: 900; color: #0f172a; }
.au-login-sub   { font-size: 0.7rem; color: #94a3b8; font-weight: 600; margin-top: -6px; }
.au-pass-input  { width: 100%; padding: 11px 14px; border-radius: 10px; border: 1.5px solid #e2e8f0; font-size: 0.9rem; outline: none; }
.au-pass-input:focus { border-color: #3b82f6; }
.au-auth-error  { font-size: 0.75rem; color: #ef4444; font-weight: 600; }
.au-login-btn   { width: 100%; padding: 12px; border-radius: 10px; border: none; background: #0f172a; color: white; font-weight: 800; font-size: 0.9rem; cursor: pointer; }
.au-login-btn:hover { background: #1e293b; }

/* â”€â”€ Overlay + panel â”€â”€ */
.au-overlay {
    position: fixed; inset: 0;
    background: rgba(15,23,42,0.6);
    backdrop-filter: blur(8px);
    z-index: 9999;
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
}
.au-panel {
    background: white; border-radius: 20px;
    width: 100%; max-width: 480px; max-height: 90vh;
    display: flex; flex-direction: column;
    box-shadow: 0 28px 70px rgba(0,0,0,0.22);
    overflow: hidden;
}

/* â”€â”€ Header â”€â”€ */
.au-header {
    background: #0f172a; padding: 14px 18px;
    display: flex; align-items: center; justify-content: space-between;
    flex-shrink: 0;
}
.au-header-left { display: flex; align-items: center; gap: 10px; }
.au-header-icon { font-size: 1.2rem; }
.au-title { font-size: 0.85rem; font-weight: 800; color: white; }
.au-sub   { font-size: 0.6rem;  color: rgba(255,255,255,0.38); letter-spacing: 0.8px; text-transform: uppercase; }
.au-close { background: rgba(255,255,255,0.1); border: none; color: rgba(255,255,255,0.55); width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 0.8rem; display: flex; align-items: center; justify-content: center; }
.au-close:hover { background: rgba(255,255,255,0.2); color: white; }

/* â”€â”€ Tabs â”€â”€ */
.au-tabs { display: flex; border-bottom: 1px solid #f1f5f9; flex-shrink: 0; }
.au-tab  { flex: 1; padding: 10px 4px; background: none; border: none; font-size: 0.72rem; font-weight: 700; color: #94a3b8; cursor: pointer; border-bottom: 2px solid transparent; transition: color 0.15s, border-color 0.15s; }
.au-tab.active { color: #0f172a; border-color: #0f172a; }

/* â”€â”€ Scrollable body â”€â”€ */
.au-body { flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 12px; -webkit-overflow-scrolling: touch; }

/* â”€â”€ Form elements â”€â”€ */
.au-field-label { font-size: 0.65rem; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.7px; }
.au-textarea {
    width: 100%; border-radius: 10px; border: 1.5px solid #e2e8f0;
    font-size: 0.78rem; font-family: 'Courier New', monospace; color: #0f172a;
    padding: 10px 12px; resize: vertical; outline: none; line-height: 1.5;
    box-sizing: border-box;
}
.au-textarea:focus { border-color: #3b82f6; }
.au-input {
    width: 100%; padding: 11px 14px; border-radius: 10px; border: 1.5px solid #e2e8f0;
    font-size: 0.88rem; color: #0f172a; outline: none; box-sizing: border-box;
}
.au-input:focus { border-color: #3b82f6; }
.au-hint { font-size: 0.7rem; color: #94a3b8; line-height: 1.5; }
.au-hint code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 0.68rem; }
.au-hint strong { color: #475569; }

/* â”€â”€ Buttons â”€â”€ */
.au-btn-primary   { padding: 11px 20px; border-radius: 10px; border: none; background: #0f172a; color: white; font-weight: 800; font-size: 0.84rem; cursor: pointer; transition: background 0.15s; align-self: flex-start; }
.au-btn-primary:hover   { background: #1e293b; }
.au-btn-primary:disabled { opacity: 0.4; cursor: not-allowed; }
.au-btn-secondary { padding: 11px 20px; border-radius: 10px; border: 1.5px solid #e2e8f0; background: #f8fafc; color: #475569; font-weight: 700; font-size: 0.84rem; cursor: pointer; }
.au-btn-secondary:hover { background: #f1f5f9; }
.au-btn-danger    { padding: 11px 20px; border-radius: 10px; border: none; background: #ef4444; color: white; font-weight: 800; font-size: 0.84rem; cursor: pointer; }
.au-btn-danger:hover { background: #dc2626; }
.au-btn-row { display: flex; gap: 8px; flex-wrap: wrap; }

/* â”€â”€ Log box â”€â”€ */
.au-log-box {
    background: #0f172a; border-radius: 10px; padding: 12px 14px;
    font-family: 'Courier New', monospace; font-size: 0.72rem; line-height: 1.7;
    max-height: 220px; overflow-y: auto; color: rgba(255,255,255,0.75);
}
.au-log-line       { color: rgba(255,255,255,0.7); }
.au-log-line.error { color: #f87171; }
.au-log-line.warn  { color: #fbbf24; }
.au-log-line.ok    { color: #34d399; }

/* â”€â”€ Progress â”€â”€ */
.au-progress-wrap { display: flex; flex-direction: column; gap: 6px; }
.au-progress-bar  { height: 8px; background: #e2e8f0; border-radius: 99px; overflow: hidden; }
.au-progress-fill { height: 100%; background: linear-gradient(90deg, #3b82f6, #06b6d4); border-radius: 99px; transition: width 0.3s ease; }
.au-progress-fill.red { background: linear-gradient(90deg, #ef4444, #f97316); }
.au-progress-label { font-size: 0.7rem; font-weight: 700; color: #64748b; text-align: center; }

/* â”€â”€ Alerts â”€â”€ */
.au-warning-box { background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 10px 14px; font-size: 0.78rem; color: #92400e; font-weight: 600; }
.au-danger-box  { background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 10px; padding: 10px 14px; font-size: 0.78rem; color: #991b1b; font-weight: 600; line-height: 1.5; }

/* â”€â”€ Spinner â”€â”€ */
.au-status-wrap { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.au-spinner {
    width: 28px; height: 28px; border-radius: 50%;
    border: 3px solid #e2e8f0; border-top-color: #3b82f6;
    animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

/* â”€â”€ Validate results â”€â”€ */
.au-validate-results { display: flex; flex-direction: column; gap: 10px; }
.au-validate-summary { display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.76rem; font-weight: 700; }
.vs-ok   { color: #059669; }
.vs-warn { color: #b45309; }
.vs-err  { color: #dc2626; }
</style>