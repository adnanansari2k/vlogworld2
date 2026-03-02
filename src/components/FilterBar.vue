<script setup>
import { computed, ref, reactive } from 'vue';
import { store, actions, getters } from '../stores/vlogStore';

const creators = computed(() => getters.uniqueCreators.value || []);

// â”€â”€ Initialize store.expFilters once â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
if (!store.expFilters) {
    store.expFilters = reactive({ season: '', difficulty: '', landscape: [], weather: [] });
}

const resetExpFilters = () => {
    store.expFilters.season     = '';
    store.expFilters.difficulty = '';
    store.expFilters.landscape  = [];
    store.expFilters.weather    = [];
};

const setFilter = (f) => {
    store.activeSeriesId = null;
    store.filter = f;
    // Reset experience filters whenever tab changes
    resetExpFilters();
};

// â”€â”€ Modal state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const showModal = ref(false);
const draft = reactive({ season: '', difficulty: '', landscape: [], weather: [] });

const openModal = () => {
    draft.season     = store.expFilters.season;
    draft.difficulty = store.expFilters.difficulty;
    draft.landscape  = [...store.expFilters.landscape];
    draft.weather    = [...store.expFilters.weather];
    showModal.value  = true;
};

const applyFilters = () => {
    store.expFilters.season     = draft.season;
    store.expFilters.difficulty = draft.difficulty;
    store.expFilters.landscape  = [...draft.landscape];
    store.expFilters.weather    = [...draft.weather];
    showModal.value = false;
};

const resetDraft = () => {
    draft.season = ''; draft.difficulty = ''; draft.landscape = []; draft.weather = [];
};

const toggleArr = (arr, val) => {
    const i = arr.indexOf(val);
    if (i === -1) arr.push(val);
    else arr.splice(i, 1);
};

const activeCount = computed(() => {
    const f = store.expFilters;
    if (!f) return 0;
    return (f.season ? 1 : 0) + (f.difficulty ? 1 : 0) + (f.landscape?.length || 0) + (f.weather?.length || 0);
});

const SEASONS    = ['Spring', 'Summer', 'Autumn', 'Winter'];
const DIFFICULTY = ['Easy', 'Moderate', 'Hard'];
const LANDSCAPE  = ['Mountain', 'Desert', 'Lake', 'City', 'Forest', 'Highway'];
const WEATHER    = ['Sunny', 'Cloudy', 'Rain', 'Snow', 'Windy', 'Fog'];
</script>

<template>
    <div class="nav-bar-wrapper">
        <div class="scroll-tabs">
            <button :class="['nav-pill', { active: store.filter === 'All' && !store.activeSeriesId }]"
                @click="setFilter('All')">Explore</button>

            <div class="dropdown-pill-container" v-if="creators.length > 0">
                <select v-model="store.selectedCreator" class="nav-pill-select"
                    :class="{ active: store.selectedCreator !== '' }">
                    <option value="">All Creators</option>
                    <option v-for="name in creators" :key="name" :value="name">{{ name }}</option>
                </select>
                <i class="fa-solid fa-chevron-down select-arrow"></i>
            </div>

            <button :class="['nav-pill', { active: store.filter === 'Series' || store.activeSeriesId }]"
                @click="setFilter('Series')">Journeys</button>
            <button :class="['nav-pill', { active: store.filter === 'Bookmarked' }]"
                @click="setFilter('Bookmarked')">Wishlist</button>
            <button :class="['nav-pill', { active: store.filter === 'History' }]"
                @click="setFilter('History')">Recents</button>

            <button :class="['nav-pill', 'exp-pill', { 'exp-on': activeCount > 0 }]" @click="openModal">
                <i class="fa-solid fa-sliders"></i>
                Experience
                <span v-if="activeCount > 0" class="exp-badge">{{ activeCount }}</span>
            </button>
        </div>
    </div>

    <Teleport to="body">
        <Transition name="mfade">
            <div v-if="showModal" class="backdrop" @click.self="showModal = false">
                <div class="fmodal">

                    <div class="mhead">
                        <span class="mtitle">Filter Experience</span>
                        <button class="btnx" @click="showModal = false">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>

                    <!-- Season â€” single -->
                    <div class="fsec">
                        <div class="flabel">Season</div>
                        <div class="chips">
                            <button v-for="s in SEASONS" :key="s"
                                :class="['chip', { on: draft.season === s.toLowerCase() }]"
                                @click="draft.season = draft.season === s.toLowerCase() ? '' : s.toLowerCase()">
                                {{ s }}
                            </button>
                        </div>
                    </div>

                    <!-- Landscape â€” multi -->
                    <div class="fsec">
                        <div class="flabel">Landscape <span class="fsub">multiple</span></div>
                        <div class="chips">
                            <button v-for="l in LANDSCAPE" :key="l"
                                :class="['chip', { on: draft.landscape.includes(l.toLowerCase()) }]"
                                @click="toggleArr(draft.landscape, l.toLowerCase())">
                                {{ l }}
                            </button>
                        </div>
                    </div>

                    <!-- Difficulty â€” single -->
                    <div class="fsec">
                        <div class="flabel">Difficulty</div>
                        <div class="chips">
                            <button v-for="d in DIFFICULTY" :key="d"
                                :class="['chip', `d-${d.toLowerCase()}`, { on: draft.difficulty === d.toLowerCase() }]"
                                @click="draft.difficulty = draft.difficulty === d.toLowerCase() ? '' : d.toLowerCase()">
                                {{ d }}
                            </button>
                        </div>
                    </div>

                    <!-- Weather â€” multi -->
                    <div class="fsec">
                        <div class="flabel">Weather <span class="fsub">multiple</span></div>
                        <div class="chips">
                            <button v-for="w in WEATHER" :key="w"
                                :class="['chip', { on: draft.weather.includes(w.toLowerCase()) }]"
                                @click="toggleArr(draft.weather, w.toLowerCase())">
                                {{ w }}
                            </button>
                        </div>
                    </div>

                    <div class="mactions">
                        <button class="btn-reset" @click="resetDraft">Reset</button>
                        <button class="btn-apply" @click="applyFilters">Filter</button>
                    </div>

                </div>
            </div>
        </Transition>
    </Teleport>
</template>

<style scoped>
.nav-bar-wrapper { padding: 10px 16px; background: white; border-bottom: 1px solid #f1f5f9; position: sticky; top: 0; z-index: 100; }
.scroll-tabs { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; align-items: center; }
.scroll-tabs::-webkit-scrollbar { display: none; }

.nav-pill { padding: 8px 18px; border-radius: 20px; border: 1.5px solid #f1f5f9; background: #f8fafc; color: #64748b; font-size: 0.85rem; font-weight: 800; cursor: pointer; white-space: nowrap; transition: all 0.18s; flex-shrink: 0; }
.nav-pill.active { background: #0f172a; color: white; border-color: #0f172a; }

.exp-pill { display: flex; align-items: center; gap: 6px; }
.exp-pill.exp-on { background: #2563eb; color: white; border-color: #2563eb; }
.exp-badge { background: white; color: #2563eb; font-size: 0.68rem; font-weight: 900; width: 17px; height: 17px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.exp-pill:not(.exp-on) .exp-badge { background: #2563eb; color: white; }

.dropdown-pill-container { position: relative; display: flex; align-items: center; flex-shrink: 0; }
.nav-pill-select { appearance: none; padding: 8px 30px 8px 18px; border-radius: 20px; border: 1.5px solid #f1f5f9; background: #f8fafc; color: #64748b; font-size: 0.85rem; font-weight: 800; cursor: pointer; font-family: inherit; outline: none; white-space: nowrap; }
.nav-pill-select.active { background: #3b82f6; color: white; border-color: #3b82f6; }
.select-arrow { position: absolute; right: 12px; font-size: 0.7rem; pointer-events: none; opacity: 0.6; }
.nav-pill-select.active + .select-arrow { color: white; opacity: 1; }

/* Backdrop */
.backdrop { position: fixed; inset: 0; z-index: 9999; background: rgba(15,23,42,0.5); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 24px; }

/* Modal */
.fmodal { background: white; width: 100%; max-width: 340px; border-radius: 20px; padding: 22px; box-shadow: 0 24px 60px rgba(0,0,0,0.22); display: flex; flex-direction: column; gap: 18px; max-height: 90vh; overflow-y: auto; }
.mhead { display: flex; justify-content: space-between; align-items: center; }
.mtitle { font-size: 1rem; font-weight: 800; color: #0f172a; }
.btnx { background: #f1f5f9; border: none; color: #64748b; width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 0.8rem; display: flex; align-items: center; justify-content: center; transition: background 0.15s; flex-shrink: 0; }
.btnx:hover { background: #e2e8f0; }

.fsec { display: flex; flex-direction: column; gap: 8px; }
.flabel { font-size: 0.63rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.8px; display: flex; align-items: center; gap: 7px; }
.fsub { font-size: 0.6rem; color: #cbd5e1; text-transform: none; letter-spacing: 0; font-weight: 600; }

.chips { display: flex; flex-wrap: wrap; gap: 7px; }
.chip { padding: 6px 14px; border-radius: 20px; border: 1.5px solid #e2e8f0; background: #f8fafc; color: #64748b; font-size: 0.8rem; font-weight: 700; cursor: pointer; transition: background 0.14s, color 0.14s, border-color 0.14s, transform 0.1s; user-select: none; }
.chip:active { transform: scale(0.95); }
.chip.on { background: #0f172a !important; color: white !important; border-color: #0f172a !important; }

.d-easy     { border-color: #bbf7d0; color: #059669; }
.d-moderate { border-color: #fde68a; color: #b45309; }
.d-hard     { border-color: #fecaca; color: #dc2626; }

.mactions { display: flex; gap: 10px; }
.btn-reset { flex: 1; padding: 11px 0; border-radius: 12px; border: 1.5px solid #e2e8f0; background: #f8fafc; color: #64748b; font-size: 0.85rem; font-weight: 700; cursor: pointer; transition: background 0.14s; }
.btn-reset:hover { background: #f1f5f9; }
.btn-apply { flex: 2; padding: 11px 0; border-radius: 12px; border: none; background: #0f172a; color: white; font-size: 0.85rem; font-weight: 800; cursor: pointer; transition: background 0.14s; }
.btn-apply:hover { background: #1e293b; }

.mfade-enter-active { transition: opacity 0.18s ease, transform 0.18s ease; }
.mfade-leave-active { transition: opacity 0.14s ease, transform 0.14s ease; }
.mfade-enter-from, .mfade-leave-to { opacity: 0; transform: scale(0.95) translateY(8px); }
</style>