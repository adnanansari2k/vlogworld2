<script setup>
import { computed, ref, onMounted, watch } from 'vue';
import { store, getters } from '../stores/vlogStore';
import { useCountry } from "../assets/useCountry";

const { getFlag } = useCountry();

// â”€â”€ Data helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const allVideos   = computed(() => store.videos || []);
const userWatched = computed(() => store.userWatched || {});
const watchedIds  = computed(() => new Set(Object.keys(userWatched.value).filter(k => userWatched.value[k])));

const watchedVideos = computed(() => allVideos.value.filter(v => watchedIds.value.has(v.id)));
const watchedCount  = computed(() => watchedIds.value.size);

// Series completion â€” all episodes watched
const completedSeries = computed(() => {
    const map = {};
    allVideos.value.forEach(v => {
        if (!v.series_id) return;
        if (!map[v.series_id]) map[v.series_id] = { total: 0, watched: 0 };
        map[v.series_id].total++;
        if (watchedIds.value.has(v.id)) map[v.series_id].watched++;
    });
    return Object.entries(map)
        .filter(([, s]) => s.watched > 0 && s.watched >= s.total)
        .map(([id, s]) => ({ id, ...s }));
});
const completedSeriesCount = computed(() => completedSeries.value.length);

// Countries watched
const watchedCountries = computed(() => {
    const set = new Set();
    watchedVideos.value.forEach(v => { if (v.location?.country) set.add(v.location.country); });
    return [...set];
});

// â”€â”€ XP â€” +10 per episode, +100 per completed series â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const totalXP = computed(() => (watchedCount.value * 10) + (completedSeriesCount.value * 100));

// â”€â”€ Levels â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const LEVELS = [
    { level: 1, title: 'Tourist',      minXP: 0,    color: '#64748b', bg: '#f1f5f9', ring: '#94a3b8' },
    { level: 2, title: 'Explorer',     minXP: 200,  color: '#3b82f6', bg: '#eff6ff', ring: '#93c5fd' },
    { level: 3, title: 'Adventurer',   minXP: 500,  color: '#8b5cf6', bg: '#f5f3ff', ring: '#c4b5fd' },
    { level: 4, title: 'Nomad',        minXP: 900,  color: '#f59e0b', bg: '#fffbeb', ring: '#fcd34d' },
    { level: 5, title: 'Route Master', minXP: 1500, color: '#10b981', bg: '#ecfdf5', ring: '#6ee7b7' },
];

const currentLevel = computed(() => {
    let lv = LEVELS[0];
    for (const l of LEVELS) { if (totalXP.value >= l.minXP) lv = l; }
    return lv;
});
const nextLevel = computed(() => LEVELS.find(l => l.level === currentLevel.value.level + 1) || null);

const xpProgress = computed(() => {
    if (!nextLevel.value) return 100;
    const from = currentLevel.value.minXP, to = nextLevel.value.minXP, xp = totalXP.value;
    return Math.min(100, Math.round(((xp - from) / (to - from)) * 100));
});
const xpToNext = computed(() => nextLevel.value ? nextLevel.value.minXP - totalXP.value : 0);

// â”€â”€ Country stamps â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const stampedCountries = computed(() => {
    const byCountry = {};
    allVideos.value.forEach(v => {
        const c = v.location?.country;
        if (!c) return;
        if (!byCountry[c]) byCountry[c] = { total: 0, watched: 0 };
        byCountry[c].total++;
        if (watchedIds.value.has(v.id)) byCountry[c].watched++;
    });
    return Object.entries(byCountry).map(([name, d]) => ({
        name, total: d.total, watched: d.watched,
        fully:   d.watched > 0 && d.watched >= d.total,
        partial: d.watched > 0 && d.watched < d.total,
        locked:  d.watched === 0,
    })).sort((a, b) => b.watched - a.watched);
});

const countryFlag = (name) => ({
    'Kazakhstan':'ðŸ‡°ðŸ‡¿','Kyrgyzstan':'ðŸ‡°ðŸ‡¬','Uzbekistan':'ðŸ‡ºðŸ‡¿','Tajikistan':'ðŸ‡¹ðŸ‡¯',
    'Turkmenistan':'ðŸ‡¹ðŸ‡²','Mongolia':'ðŸ‡²ðŸ‡³','China':'ðŸ‡¨ðŸ‡³','Turkey':'ðŸ‡¹ðŸ‡·',
    'Iran':'ðŸ‡®ðŸ‡·','Russia':'ðŸ‡·ðŸ‡º','Georgia':'ðŸ‡¬ðŸ‡ª','Japan':'ðŸ‡¯ðŸ‡µ','India':'ðŸ‡®ðŸ‡³',
    'Nepal':'ðŸ‡³ðŸ‡µ','Pakistan':'ðŸ‡µðŸ‡°','Afghanistan':'ðŸ‡¦ðŸ‡«','Iraq':'ðŸ‡®ðŸ‡¶',
    'Jordan':'ðŸ‡¯ðŸ‡´','Saudi Arabia':'ðŸ‡¸ðŸ‡¦','UAE':'ðŸ‡¦ðŸ‡ª','Oman':'ðŸ‡´ðŸ‡²',
}[name] || 'ðŸŒ');

// â”€â”€ 30 Badges â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const BADGES = computed(() => {
    const wc  = watchedCount.value;
    const sc  = completedSeriesCount.value;
    const cc  = watchedCountries.value.length;
    const xp  = totalXP.value;
    const wv  = watchedVideos.value;
    const totalKm = wv.reduce((s, v) => s + (v.distance_km || 0), 0);
    const ls  = (v) => v.experience?.landscape || [];
    const wx  = (v) => v.experience?.weather   || [];

    return [
    // — Watching milestones —
    { id:'ep1',   icon:'🎬', name:'First Steps',        desc:'Watch your first episode',         unlocked: wc >= 1   },
    { id:'ep5',   icon:'🍿', name:'Getting Hooked',     desc:'Watch 5 episodes',                 unlocked: wc >= 5   },
    { id:'ep10',  icon:'📺', name:'Binge Watcher',      desc:'Watch 10 episodes',                unlocked: wc >= 10  },
    { id:'ep25',  icon:'🎯', name:'Dedicated Viewer',   desc:'Watch 25 episodes',                unlocked: wc >= 25  },
    { id:'ep50',  icon:'🏅', name:'Veteran Rider',      desc:'Watch 50 episodes',                unlocked: wc >= 50  },
    { id:'ep100', icon:'💎', name:'Century Club',       desc:'Watch 100 episodes',               unlocked: wc >= 100 },

    // — Series completion —
    { id:'s1',   icon:'🗺️', name:'Route Finisher',     desc:'Complete 1 full series',           unlocked: sc >= 1  },
    { id:'s3',   icon:'🧭', name:'Explorer',           desc:'Complete 3 series',                unlocked: sc >= 3  },
    { id:'s5',   icon:'🌍', name:'World Rider',        desc:'Complete 5 series',                unlocked: sc >= 5  },
    { id:'s10',  icon:'🏆', name:'Legend of the Road', desc:'Complete 10 series',               unlocked: sc >= 10 },

    // — Country milestones —
    { id:'c1',   icon:'🌎', name:'Stamp Collector',    desc:'Visit your first country',         unlocked: cc >= 1  },
    { id:'c3',   icon:'🚧', name:'Border Crosser',     desc:'Ride across 3+ countries',         unlocked: cc >= 3  },
    { id:'c5',   icon:'✈️', name:'Globe Trotter',      desc:'Visit 5 countries',                unlocked: cc >= 5  },
    { id:'c10',  icon:'🌐', name:'Continent Hopper',   desc:'Visit 10 countries',               unlocked: cc >= 10 },

    // — XP milestones —
    { id:'xp500',  icon:'⚡', name:'XP Grinder',       desc:'Earn 500 XP',                      unlocked: xp >= 500  },
    { id:'xp1500', icon:'🔥', name:'Power Rider',      desc:'Reach 1500 XP',                    unlocked: xp >= 1500 },

    // — Terrain —
    { id:'mountain', icon:'🏔️', name:'Mountain Conqueror', desc:'Watch a high-altitude route (2000m+)', unlocked: wv.some(v => (v.elevation?.max_m||0) >= 2000) },
    { id:'highway',  icon:'🛣️', name:'Highway Runner',     desc:'Watch a highway ride',              unlocked: wv.some(v => ls(v).includes('highway'))  },
    { id:'desert',   icon:'🏜️', name:'Desert Rider',       desc:'Brave the desert roads',            unlocked: wv.some(v => ls(v).includes('desert'))   },
    { id:'lake',     icon:'🌊', name:'Lake Chaser',        desc:'Ride along a lake route',           unlocked: wv.some(v => ls(v).includes('lake'))     },
    { id:'city',     icon:'🏙️', name:'Urban Adventurer',   desc:'Navigate city streets',             unlocked: wv.some(v => ls(v).includes('city'))     },
    { id:'forest',   icon:'🌲', name:'Forest Wanderer',     desc:'Ride through forest terrain',       unlocked: wv.some(v => ls(v).includes('forest'))   },

    // — Weather —
    { id:'rain', icon:'🌧️', name:'Rain Rider',     desc:'Ride in the rain',          unlocked: wv.some(v => wx(v).includes('rain')) },
    { id:'snow', icon:'❄️',  name:'Snow Chaser',    desc:'Brave snow conditions',     unlocked: wv.some(v => wx(v).includes('snow')) },
    { id:'wind', icon:'🌬️', name:'Windbreaker',    desc:'Ride in high winds',        unlocked: wv.some(v => wx(v).includes('wind')) },

    // — Season —
    { id:'winter', icon:'🥶', name:'Winter Warrior', desc:'Watch a winter ride', unlocked: wv.some(v => v.experience?.season === 'winter') },
    { id:'summer', icon:'☀️', name:'Summer Cruiser', desc:'Watch a summer ride', unlocked: wv.some(v => v.experience?.season === 'summer') },
    { id:'autumn', icon:'🍂', name:'Autumn Drifter', desc:'Watch an autumn ride', unlocked: wv.some(v => v.experience?.season === 'autumn') },

    // — Difficulty —
    { id:'hard', icon:'💀', name:'Iron Rider',     desc:'Complete a hard-rated route (7+)', unlocked: wv.some(v => (v.experience?.difficulty_score||0) >= 7) },
    { id:'easy', icon:'🌿', name:'Scenic Cruiser', desc:'Watch a chill easy ride (1-3)',     unlocked: wv.some(v => (v.experience?.difficulty_score||0) <= 3 && (v.experience?.difficulty_score||0) > 0) },

    // — Distance —
    { id:'km500',  icon:'📍', name:'500km Club',      desc:'Watch 500 km of riding',  unlocked: totalKm >= 500  },
    { id:'km2000', icon:'🚀', name:'2000km Rider',    desc:'Watch 2000 km of riding', unlocked: totalKm >= 2000 },
    { id:'km5000', icon:'🌟', name:'Silk Road Soul',  desc:'Watch 5000 km of riding', unlocked: totalKm >= 5000 },
];
});

const unlockedBadges = computed(() => BADGES.value.filter(b => b.unlocked));
const lockedBadges   = computed(() => BADGES.value.filter(b => !b.unlocked));

// â”€â”€ Active tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const activeTab = ref('overview');

// â”€â”€ Badge unlock animation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Detect newly unlocked badges when the modal opens
const animatingBadges = ref(new Set());
const prevUnlocked    = ref(new Set());

const checkNewUnlocks = () => {
    const current = new Set(unlockedBadges.value.map(b => b.id));
    const fresh   = [...current].filter(id => !prevUnlocked.value.has(id));
    if (fresh.length) {
        animatingBadges.value = new Set(fresh);
        setTimeout(() => { animatingBadges.value = new Set(); }, 2400);
    }
    prevUnlocked.value = current;
};

watch(() => store.showPassport, (open) => {
    if (open) {
        activeTab.value = 'overview';
        setTimeout(checkNewUnlocks, 80);
    }
});
onMounted(checkNewUnlocks);
</script>

<template>
    <div class="modal-overlay" @click.self="store.showPassport = false">
        <div class="passport-modal">

            <!-- â”€â”€ Header â”€â”€ -->
            <div class="pm-header">
                <div class="pm-header-left">
                    <div class="pm-avatar"
                        :style="{ background: currentLevel.bg, color: currentLevel.color, boxShadow: `0 0 0 3px ${currentLevel.ring}` }">
                        {{ currentLevel.level }}
                    </div>
                    <div>
                        <div class="pm-level-name">{{ currentLevel.title }}</div>
                        <div class="pm-user-id">Rider #{{ (store.userId || '??????').substring(0,6).toUpperCase() }}</div>
                    </div>
                </div>
                <div class="pm-xp-pill">
                    <span class="pm-xp-val">{{ totalXP.toLocaleString() }}</span>
                    <span class="pm-xp-lbl">XP</span>
                </div>
                <button class="pm-close" @click="store.showPassport = false">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>

            <!-- â”€â”€ XP progress â”€â”€ -->
            <div class="pm-xp-bar-wrap">
                <div class="pm-xp-bar-meta">
                    <span class="pm-lv-label">Lv {{ currentLevel.level }}</span>
                    <span class="pm-to-next" v-if="nextLevel">{{ xpToNext }} XP to <strong>{{ nextLevel.title }}</strong></span>
                    <span class="pm-to-next" v-else>ðŸ† Max Level Reached</span>
                    <span class="pm-lv-label" v-if="nextLevel">Lv {{ nextLevel.level }}</span>
                </div>
                <div class="pm-xp-track">
                    <div class="pm-xp-fill" :style="{ width: xpProgress + '%', background: currentLevel.color }"></div>
                </div>
            </div>

            <!-- â”€â”€ Stats row â”€â”€ -->
            <div class="pm-stats">
                <div class="pm-stat">
                    <div class="pm-stat-val">{{ watchedCount }}</div>
                    <div class="pm-stat-lbl">Episodes</div>
                </div>
                <div class="pm-stat-div"></div>
                <div class="pm-stat">
                    <div class="pm-stat-val" style="color:#10b981">{{ completedSeriesCount }}</div>
                    <div class="pm-stat-lbl">Series Done</div>
                </div>
                <div class="pm-stat-div"></div>
                <div class="pm-stat">
                    <div class="pm-stat-val" style="color:#3b82f6">{{ watchedCountries.length }}</div>
                    <div class="pm-stat-lbl">Countries</div>
                </div>
                <div class="pm-stat-div"></div>
                <div class="pm-stat">
                    <div class="pm-stat-val" style="color:#f59e0b">{{ unlockedBadges.length }}</div>
                    <div class="pm-stat-lbl">Badges</div>
                </div>
            </div>

            <!-- â”€â”€ Tabs â”€â”€ -->
            <div class="pm-tabs">
                <button :class="['pm-tab', { active: activeTab === 'overview' }]" @click="activeTab = 'overview'">Overview</button>
                <button :class="['pm-tab', { active: activeTab === 'badges' }]" @click="activeTab = 'badges'">
                    Badges
                    <span v-if="unlockedBadges.length" class="pm-tab-pill">{{ unlockedBadges.length }}</span>
                </button>
                <button :class="['pm-tab', { active: activeTab === 'stamps' }]" @click="activeTab = 'stamps'">Countries</button>
            </div>

            <!-- â”€â”€ Scrollable content â”€â”€ -->
            <div class="pm-body">

                <!-- â•â• OVERVIEW â•â• -->
                <div v-if="activeTab === 'overview'" class="pm-section">

                    <!-- Level road -->
                    <div class="pm-row-label">Level Journey</div>
                    <div class="level-road">
                        <div class="road-line"></div>
                        <div v-for="lv in LEVELS" :key="lv.level"
                            :class="['road-node', { done: totalXP >= lv.minXP, current: currentLevel.level === lv.level }]">
                            <div class="road-circle"
                                :style="totalXP >= lv.minXP ? { background: lv.color, borderColor: lv.color } : {}">
                                <span v-if="totalXP >= lv.minXP" style="color:white">{{ lv.level }}</span>
                                <i v-else class="fa-solid fa-lock" style="font-size:0.48rem; color:#94a3b8"></i>
                            </div>
                            <div class="road-title">{{ lv.title }}</div>
                            <div class="road-xp">{{ lv.minXP === 0 ? 'Start' : lv.minXP + ' XP' }}</div>
                        </div>
                    </div>

                    <!-- XP breakdown card -->
                    <div class="pm-row-label" style="margin-top:20px">XP Breakdown</div>
                    <div class="xp-card">
                        <div class="xp-line">
                            <span class="xp-emoji">▶️</span>
                            <span class="xp-desc">{{ watchedCount }} episodes Ã— 10 XP</span>
                            <span class="xp-amt">+{{ watchedCount * 10 }}</span>
                        </div>
                        <div class="xp-line">
                            <span class="xp-emoji">🏁</span>
                            <span class="xp-desc">{{ completedSeriesCount }} series Ã— 100 XP</span>
                            <span class="xp-amt">+{{ completedSeriesCount * 100 }}</span>
                        </div>
                        <div class="xp-total">
                            <span>Total XP</span>
                            <span class="xp-total-num">{{ totalXP.toLocaleString() }}</span>
                        </div>
                    </div>

                    <!-- Recent badges preview -->
                    <template v-if="unlockedBadges.length">
                        <div class="pm-row-label" style="margin-top:20px">Recent Badges</div>
                        <div class="badge-shelf">
                            <div v-for="b in unlockedBadges.slice(0,6)" :key="b.id"
                                :class="['shelf-badge', { 'shelf-pop': animatingBadges.has(b.id) }]"
                                :title="b.name + ' â€” ' + b.desc">
                                <span class="shelf-icon">{{ b.icon }}</span>
                                <span class="shelf-name">{{ b.name }}</span>
                            </div>
                            <button v-if="unlockedBadges.length > 6" class="shelf-more" @click="activeTab = 'badges'">
                                +{{ unlockedBadges.length - 6 }} more â†’
                            </button>
                        </div>
                    </template>
                </div>

                <!-- â•â• BADGES â•â• -->
                <div v-if="activeTab === 'badges'" class="pm-section">

                    <!-- Unlocked -->
                    <div class="pm-row-label">Unlocked Â· {{ unlockedBadges.length }}</div>
                    <div v-if="!unlockedBadges.length" class="empty-msg">Watch episodes to earn your first badge.</div>
                    <div class="badge-grid">
                        <div v-for="b in unlockedBadges" :key="b.id"
                            :class="['badge-card', 'badge-on', { 'badge-pop': animatingBadges.has(b.id) }]">
                            <div class="badge-icon-wrap">
                                <span class="badge-icon">{{ b.icon }}</span>
                                <div v-if="animatingBadges.has(b.id)" class="badge-burst"></div>
                            </div>
                            <div class="badge-name">{{ b.name }}</div>
                            <div class="badge-desc">{{ b.desc }}</div>
                        </div>
                    </div>

                    <!-- Locked -->
                    <div class="pm-row-label" style="margin-top:20px">Locked Â· {{ lockedBadges.length }}</div>
                    <div class="badge-grid">
                        <div v-for="b in lockedBadges" :key="b.id" class="badge-card badge-off">
                            <div class="badge-icon-wrap">
                                <span class="badge-icon" style="filter:grayscale(1);opacity:0.35">{{ b.icon }}</span>
                                <i class="fa-solid fa-lock badge-lock-ico"></i>
                            </div>
                            <div class="badge-name">{{ b.name }}</div>
                            <div class="badge-desc">{{ b.desc }}</div>
                        </div>
                    </div>
                </div>

                <!-- â•â• STAMPS â•â• -->
                <div v-if="activeTab === 'stamps'" class="pm-section">
                    <div class="pm-row-label">
                        Stamp Collection
                        <span class="legend">
                            <span class="leg-dot green"></span>Done
                            <span class="leg-dot amber"></span>Active
                            <span class="leg-dot gray"></span>Locked
                        </span>
                    </div>
                    <div v-if="!stampedCountries.length" class="empty-msg">Start watching to collect stamps.</div>
                    <div class="stamp-grid">
                        <div v-for="c in stampedCountries" :key="c.name"
                            :class="['stamp-card', { 'stamp-full': c.fully, 'stamp-partial': c.partial, 'stamp-locked': c.locked }]">
                            <div class="stamp-circle">
                                <span class="stamp-flag">{{getFlag(c.name)}}</span>
                                <div v-if="c.fully" class="stamp-check">✈️“</div>
                            </div>
                            <div class="stamp-name">{{ c.name.length > 10 ? c.name.substring(0,9)+'...' : c.name }}</div>
                            <div class="stamp-progress">
                                <div class="stamp-track">
                                    <div class="stamp-fill"
                                        :style="{ width: (c.watched / c.total * 100) + '%' }"
                                        :class="{ 'fill-green': c.fully, 'fill-amber': c.partial }"></div>
                                </div>
                                <span class="stamp-count">{{ c.watched }}/{{ c.total }}</span>
                            </div>
                        </div>
                    </div>
                </div>

            </div>
        </div>
    </div>
</template>

<style scoped>
/* â”€â”€ Overlay â”€â”€ */
.modal-overlay {
    position: fixed; inset: 0;
    background: rgba(15,23,42,0.55);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    z-index: 2000;
    display: flex; align-items: center; justify-content: center;
    padding: 20px;
}

/* â”€â”€ Card â”€â”€ */
.passport-modal {
    background: #ffffff;
    width: 100%; max-width: 400px; max-height: 88vh;
    border-radius: 24px; overflow: hidden;
    display: flex; flex-direction: column;
    box-shadow: 0 28px 70px rgba(0,0,0,0.2);
}

/* â”€â”€ Header â”€â”€ */
.pm-header {
    background: #0f172a;
    padding: 16px 18px;
    display: flex; align-items: center; gap: 10px;
    flex-shrink: 0;
}
.pm-header-left { display: flex; align-items: center; gap: 11px; flex: 1; min-width: 0; }
.pm-avatar {
    width: 40px; height: 40px; border-radius: 12px;
    display: flex; align-items: center; justify-content: center;
    font-size: 1.1rem; font-weight: 900; flex-shrink: 0;
}
.pm-level-name { font-size: 0.85rem; font-weight: 800; color: #ffffff; }
.pm-user-id    { font-size: 0.58rem; color: rgba(255,255,255,0.32); letter-spacing: 1px; margin-top: 1px; text-transform: uppercase; }
.pm-xp-pill    { background: rgba(255,255,255,0.1); border-radius: 20px; padding: 5px 12px; display: flex; align-items: baseline; gap: 4px; flex-shrink: 0; }
.pm-xp-val     { font-size: 1rem; font-weight: 900; color: #fcd34d; }
.pm-xp-lbl     { font-size: 0.58rem; font-weight: 800; color: rgba(255,255,255,0.4); letter-spacing: 1px; }
.pm-close      { background: rgba(255,255,255,0.1); border: none; color: rgba(255,255,255,0.5); width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 0.78rem; display: flex; align-items: center; justify-content: center; transition: background 0.15s; flex-shrink: 0; }
.pm-close:hover { background: rgba(255,255,255,0.2); color: white; }

/* â”€â”€ XP bar â”€â”€ */
.pm-xp-bar-wrap { background: #0f172a; padding: 0 18px 14px; flex-shrink: 0; }
.pm-xp-bar-meta { display: flex; align-items: center; justify-content: space-between; font-size: 0.58rem; margin-bottom: 6px; }
.pm-lv-label  { font-weight: 800; color: rgba(255,255,255,0.55); }
.pm-to-next   { color: rgba(255,255,255,0.38); }
.pm-to-next strong { color: rgba(255,255,255,0.65); }
.pm-xp-track  { height: 6px; background: rgba(255,255,255,0.1); border-radius: 99px; overflow: hidden; }
.pm-xp-fill   { height: 100%; border-radius: 99px; transition: width 1s cubic-bezier(0.4,0,0.2,1); }

/* â”€â”€ Stats â”€â”€ */
.pm-stats { display: flex; align-items: center; padding: 12px 16px; border-bottom: 1px solid #f1f5f9; flex-shrink: 0; }
.pm-stat { flex: 1; text-align: center; }
.pm-stat-div { width: 1px; height: 24px; background: #e2e8f0; }
.pm-stat-val { font-size: 1.2rem; font-weight: 900; color: #0f172a; line-height: 1; }
.pm-stat-lbl { font-size: 0.56rem; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.4px; margin-top: 3px; }

/* â”€â”€ Tabs â”€â”€ */
.pm-tabs { display: flex; padding: 0 16px; border-bottom: 1px solid #f1f5f9; flex-shrink: 0; }
.pm-tab  { flex: 1; padding: 10px 0; background: none; border: none; font-size: 0.75rem; font-weight: 700; color: #94a3b8; cursor: pointer; border-bottom: 2px solid transparent; transition: color 0.15s, border-color 0.15s; display: flex; align-items: center; justify-content: center; gap: 5px; }
.pm-tab.active { color: #0f172a; border-color: #0f172a; }
.pm-tab-pill { background: #0f172a; color: white; font-size: 0.56rem; font-weight: 900; width: 16px; height: 16px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }

/* â”€â”€ Body â”€â”€ */
.pm-body { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; min-height: 0; }
.pm-section { padding: 16px 16px 24px; }
.pm-row-label { font-size: 0.62rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between; }

/* â”€â”€ Level road â”€â”€ */
.level-road { display: flex; justify-content: space-between; align-items: flex-start; position: relative; padding: 0 6px; }
.road-line  { position: absolute; top: 13px; left: 22px; right: 22px; height: 2px; background: #e2e8f0; z-index: 0; }
.road-node  { display: flex; flex-direction: column; align-items: center; gap: 5px; position: relative; z-index: 1; flex: 1; }
.road-circle {
    width: 27px; height: 27px; border-radius: 50%;
    border: 2px solid #e2e8f0; background: #f8fafc;
    display: flex; align-items: center; justify-content: center;
    font-size: 0.72rem; font-weight: 900; color: #94a3b8;
    transition: all 0.35s;
}
.road-node.current .road-circle { box-shadow: 0 0 0 4px rgba(59,130,246,0.2); }
.road-title { font-size: 0.52rem; font-weight: 700; color: #94a3b8; text-align: center; line-height: 1.2; }
.road-node.done .road-title { color: #1e293b; font-weight: 800; }
.road-xp    { font-size: 0.48rem; color: #cbd5e1; }

/* â”€â”€ XP Card â”€â”€ */
.xp-card { background: #f8fafc; border: 1px solid #e8edf2; border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 9px; }
.xp-line  { display: flex; align-items: center; gap: 10px; font-size: 0.78rem; }
.xp-emoji { font-size: 0.9rem; width: 22px; text-align: center; }
.xp-desc  { flex: 1; color: #475569; font-weight: 600; }
.xp-amt   { font-weight: 800; color: #0f172a; }
.xp-total { display: flex; justify-content: space-between; align-items: center; padding-top: 9px; border-top: 1px solid #e2e8f0; font-size: 0.76rem; font-weight: 800; color: #64748b; }
.xp-total-num { font-size: 1rem; font-weight: 900; color: #0f172a; }

/* â”€â”€ Badge shelf (overview) â”€â”€ */
.badge-shelf { display: flex; flex-wrap: wrap; gap: 8px; }
.shelf-badge {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    width: 62px; padding: 10px 6px;
    background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 14px;
    cursor: default; transition: transform 0.15s;
}
.shelf-badge:hover { transform: scale(1.06); }
.shelf-icon { font-size: 1.35rem; }
.shelf-name { font-size: 0.5rem; font-weight: 700; color: #475569; text-align: center; line-height: 1.2; }
.shelf-more { background: none; border: none; color: #3b82f6; font-size: 0.72rem; font-weight: 700; cursor: pointer; padding: 10px 4px; }

/* shelf pop animation */
.shelf-pop { animation: badge-pop-in 0.55s cubic-bezier(0.34,1.56,0.64,1) forwards; border-color: #fbbf24 !important; background: #fffbeb !important; }

/* â”€â”€ Badge grid â”€â”€ */
.badge-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; }

.badge-card {
    display: flex; flex-direction: column; align-items: center; gap: 5px;
    padding: 12px 8px 10px; border-radius: 14px; border: 1.5px solid #e2e8f0;
    background: #f8fafc; text-align: center; transition: transform 0.15s;
}
.badge-card:hover { transform: scale(1.03); }

.badge-on { border-color: #c7d2fe; background: #eef2ff; }
.badge-off { opacity: 0.5; }

.badge-icon-wrap { position: relative; width: 42px; height: 42px; display: flex; align-items: center; justify-content: center; }
.badge-icon { font-size: 1.5rem; line-height: 1; }
.badge-name { font-size: 0.61rem; font-weight: 800; color: #1e293b; line-height: 1.2; }
.badge-desc { font-size: 0.54rem; color: #94a3b8; font-weight: 600; line-height: 1.3; }
.badge-lock-ico { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.65rem; color: #94a3b8; }

/* â”€â”€ Badge unlock animations â”€â”€ */
@keyframes badge-pop-in {
    0%   { transform: scale(0.4) rotate(-12deg); opacity: 0; }
    65%  { transform: scale(1.18) rotate(4deg);  opacity: 1; }
    100% { transform: scale(1)    rotate(0deg);  opacity: 1; }
}
@keyframes burst-pulse {
    0%, 100% { opacity: 0.7; transform: scale(0.9); }
    50%       { opacity: 0;   transform: scale(1.8); }
}

.badge-pop {
    animation: badge-pop-in 0.6s cubic-bezier(0.34,1.56,0.64,1) forwards;
    border-color: #fbbf24 !important;
    background: #fffbeb !important;
    box-shadow: 0 0 0 3px rgba(251,191,36,0.25);
}
.badge-burst {
    position: absolute; inset: -8px; border-radius: 50%;
    background: radial-gradient(circle, rgba(251,191,36,0.5) 0%, transparent 70%);
    animation: burst-pulse 0.7s ease-out 3;
    pointer-events: none;
}

/* â”€â”€ Stamps (same as original PassportModal, verbatim) â”€â”€ */
.legend { display: flex; align-items: center; gap: 7px; font-size: 0.6rem; color: #94a3b8; text-transform: none; letter-spacing: 0; font-weight: 600; }
.leg-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; margin-right: 2px; }
.leg-dot.green { background: #10b981; }
.leg-dot.amber { background: #f59e0b; }
.leg-dot.gray  { background: #cbd5e1; }

.stamp-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.stamp-card { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 10px 6px 8px; border-radius: 14px; border: 1.5px solid #e2e8f0; background: #f8fafc; transition: transform 0.15s; }
.stamp-card:hover { transform: scale(1.03); }
.stamp-full    { border-color: #6ee7b7; background: #ecfdf5; }
.stamp-partial { border-color: #fde68a; background: #fffbeb; }
.stamp-locked  { border-color: #e2e8f0; background: #f8fafc; opacity: 0.6; }
.stamp-circle { position: relative; width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: white; border: 2px solid #e2e8f0; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
.stamp-full .stamp-circle    { border-color: #10b981; box-shadow: 0 0 0 3px #d1fae5; }
.stamp-partial .stamp-circle { border-color: #f59e0b; }
.stamp-flag  { font-size: 1.3rem; line-height: 1; }
.stamp-check { position: absolute; bottom: -4px; right: -4px; width: 16px; height: 16px; background: #10b981; color: white; border-radius: 50%; border: 2px solid white; font-size: 8px; font-weight: 900; display: flex; align-items: center; justify-content: center; }
.stamp-name  { font-size: 0.65rem; font-weight: 700; color: #475569; text-align: center; line-height: 1.2; }
.stamp-full .stamp-name { color: #065f46; }
.stamp-progress { width: 100%; display: flex; align-items: center; gap: 4px; }
.stamp-track { flex: 1; height: 3px; background: #e2e8f0; border-radius: 99px; overflow: hidden; }
.stamp-fill  { height: 100%; border-radius: 99px; background: #cbd5e1; transition: width 0.6s ease; }
.fill-green  { background: #10b981; }
.fill-amber  { background: #f59e0b; }
.stamp-count { font-size: 0.55rem; font-weight: 700; color: #94a3b8; white-space: nowrap; }

.empty-msg { text-align: center; padding: 30px 20px; color: #cbd5e1; font-size:0.85rem;font-style:italic;}
</style>