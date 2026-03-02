<script setup>
import { computed } from 'vue';
import { store, actions, getters } from '../stores/vlogStore';
import PlayerStatsCard from './PlayerStatsCard.vue';

const fmtKm = (km) => {
    if (!km) return '0 km';
    return km >= 1000 ? `${(km / 1000).toFixed(1)}k km` : `${Math.round(km)} km`;
};

const nextEp = computed(() => getters.nextEpisode.value);

// â”€â”€ Experience tags â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const weatherMap   = { clear: 'Clear sky', cold: 'Cold', rain: 'Rain', cloudy: 'Cloudy', wind: 'Windy', snow: 'Snow' };
const seasonMap    = { autumn: 'Autumn', spring: 'Spring', summer: 'Summer', winter: 'Winter' };
const landscapeMap = { canyon: 'Canyon', mountain: 'Mountain', lake: 'Lake', city: 'City', border: 'Border', plateau: 'Plateau', border_region: 'Border region' };
const colorMap = {
    clear:  { bg: '#fef9ec', text: '#92660a' }, cold: { bg: '#eff6ff', text: '#1d4ed8' },
    rain:   { bg: '#f0f9ff', text: '#075985' }, cloudy: { bg: '#f8fafc', text: '#475569' },
    wind:   { bg: '#f0fdf4', text: '#166534' }, snow: { bg: '#eff6ff', text: '#3b82f6' },
    autumn: { bg: '#fff7ed', text: '#9a3412' }, spring: { bg: '#f0fdf4', text: '#15803d' },
    summer: { bg: '#fefce8', text: '#a16207' }, winter: { bg: '#eff6ff', text: '#1d4ed8' },
    canyon: { bg: '#fff7ed', text: '#c2410c' }, mountain: { bg: '#f0fdf4', text: '#166534' },
    lake:   { bg: '#eff6ff', text: '#1d4ed8' }, city: { bg: '#faf5ff', text: '#6d28d9' },
    border: { bg: '#f8fafc', text: '#475569' }, plateau: { bg: '#fefce8', text: '#a16207' },
    border_region: { bg: '#faf5ff', text: '#6d28d9' },
};

const experienceTags = computed(() => {
    const exp = store.currentVideo?.experience;
    if (!exp) return [];
    const tags = [];
    (exp.weather || []).forEach(w => tags.push({ label: weatherMap[w] || w, ...(colorMap[w] || { bg: '#f8fafc', text: '#475569' }) }));
    if (exp.season) tags.push({ label: seasonMap[exp.season] || exp.season, ...(colorMap[exp.season] || { bg: '#f8fafc', text: '#475569' }) });
    (exp.landscape || []).forEach(l => tags.push({ label: landscapeMap[l] || l.replace('_', ' '), ...(colorMap[l] || { bg: '#f8fafc', text: '#475569' }) }));
    return tags;
});

const difficultyInfo = computed(() => {
    const d = store.currentVideo?.experience?.difficulty_score;
    if (!d) return null;
    if (d <= 3) return { text: 'Easy',        bg: '#dcfce7', color: '#15803d' };
    if (d <= 5) return { text: 'Moderate',    bg: '#fef3c7', color: '#b45309' };
    if (d <= 7) return { text: 'Challenging', bg: '#fee2e2', color: '#b91c1c' };
    return             { text: 'Extreme',     bg: '#f3e8ff', color: '#7c3aed' };
});
</script>

<template>
    <div class="player-body">

        <!-- 1. Video embed -->
        <div class="video-hero">
            <iframe :src="`https://www.youtube.com/embed/${store.currentVideo.youtube_id}?autoplay=1&rel=0`"
                frameborder="0" allow="autoplay; encrypted-media" allowfullscreen></iframe>
        </div>

        <!-- 2. Title + meta -->
        <div class="title-block">
            <h2 class="v-title">{{ store.currentVideo.title }}</h2>
            <div class="v-meta-line">
                <span class="v-creator">{{ store.currentVideo.creator }}</span>
                <span class="v-dot">Â·</span>
                <span class="v-city">{{ store.currentVideo.location?.city }}, {{ store.currentVideo.location?.country }}</span>
            </div>
        </div>

        <!-- 3. Stats card (own component) -->
        <PlayerStatsCard />

        <!-- 4. Experience tags -->
        <div class="exp-section" v-if="experienceTags.length || difficultyInfo">
            <div class="exp-tags">
                <span v-for="tag in experienceTags" :key="tag.label" class="exp-tag"
                    :style="{ background: tag.bg, color: tag.text }">
                    {{ tag.label }}
                </span>
                <span v-if="difficultyInfo" class="exp-tag"
                    :style="{ background: difficultyInfo.bg, color: difficultyInfo.color, fontWeight: 700 }">
                    {{ difficultyInfo.text }}
                </span>
            </div>
        </div>

        <!-- 5. Actions -->
        <div class="action-section">
            <button class="action-pill visited" :class="{ active: store.currentVideo.watched }"
                @click="actions.markAsWatched(store.currentVideo)">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                <span>{{ store.currentVideo.watched ? 'Visited' : 'Mark Visited' }}</span>
            </button>
            <button class="action-pill bookmark" :class="{ active: store.currentVideo.isBookmarked }"
                @click="actions.toggleBookmark(store.currentVideo)">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                <span>{{ store.currentVideo.isBookmarked ? 'Saved' : 'Save Trip' }}</span>
            </button>
        </div>

        <!-- 6. Description + facts -->
        <div class="description-section">
            <p class="v-description">{{ store.currentVideo.description }}</p>
            <div v-if="store.currentVideo.facts?.length" class="v-insights">
                <div class="insights-head">TRIP NOTES</div>
                <ul class="insights-list">
                    <li v-for="f in store.currentVideo.facts" :key="f">{{ f }}</li>
                </ul>
            </div>
        </div>

        <!-- 7. Up next -->
        <div class="up-next-section" v-if="nextEp">
            <div class="next-up-teaser" @click="actions.setVideo(nextEp)">
                <div class="teaser-content">
                    <span class="teaser-label">UP NEXT</span>
                    <div class="teaser-title">{{ nextEp.title }}</div>
                    <div class="teaser-meta" v-if="nextEp.location?.city">
                        {{ nextEp.location.city }}<span v-if="nextEp.distance_km"> Â· {{ fmtKm(nextEp.distance_km) }}</span>
                    </div>
                </div>
                <div class="teaser-arrow">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
                </div>
            </div>
        </div>

        <div class="v-spacer"></div>
    </div>
</template>

<style scoped>
* { box-sizing: border-box; }

.player-body { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; min-height: 0; }

.video-hero { width: 100%; aspect-ratio: 16/9; background: #000; flex-shrink: 0; }
.video-hero iframe { width: 100%; height: 100%; display: block; }

.title-block { padding: 16px 18px 10px; }
.v-title { font-size: 1.1rem; font-weight: 800; margin: 0 0 5px; line-height: 1.3; color: #0f172a; }
.v-meta-line { font-size: 0.76rem; font-weight: 600; display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.v-creator { color: #3b82f6; }
.v-dot { color: #dde3ea; }
.v-city { color: #64748b; }

.exp-section { padding: 4px 14px 14px; }
.exp-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.exp-tag { font-size: 0.71rem; font-weight: 600; padding: 5px 12px; border-radius: 99px; white-space: nowrap; letter-spacing: 0.1px; }

.action-section { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 0 14px 18px; }
.action-pill { display: flex; align-items: center; justify-content: center; gap: 7px; padding: 12px 10px; border-radius: 12px; border: 1.5px solid #e2e8f0; background: #f8fafc; cursor: pointer; font-size: 0.78rem; font-weight: 700; color: #64748b; transition: all 0.15s; }
.action-pill svg { flex-shrink: 0; }
.action-pill.visited.active { background: #dcfce7; border-color: #86efac; color: #166534; }
.action-pill.bookmark.active { background: #fffbeb; border-color: #fde68a; color: #92400e; }

.description-section { padding: 0 16px 16px; }
.v-description { font-size: 0.87rem; color: #475569; line-height: 1.65; margin: 0 0 16px; }
.v-insights { background: #f8fafc; padding: 14px 16px; border-radius: 12px; border: 1px solid #e8edf2; }
.insights-head { font-size: 0.58rem; font-weight: 800; color: #94a3b8; margin-bottom: 8px; letter-spacing: 1px; text-transform: uppercase; }
.insights-list { padding-left: 16px; margin: 0; color: #475569; font-size: 0.83rem; line-height: 1.75; }

.up-next-section { padding: 0 14px 8px; }
.next-up-teaser { display: flex; justify-content: space-between; align-items: center; background: #0f172a; color: white; padding: 16px 18px; border-radius: 16px; cursor: pointer; transition: background 0.15s; gap: 12px; }
.next-up-teaser:active { background: #1e293b; }
.teaser-content { flex: 1; min-width: 0; }
.teaser-label { font-size: 0.55rem; font-weight: 800; opacity: 0.4; display: block; letter-spacing: 1.5px; margin-bottom: 4px; text-transform: uppercase; }
.teaser-title { font-size: 0.88rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.teaser-meta { font-size: 0.67rem; color: rgba(255,255,255,0.4); margin-top: 4px; }
.teaser-arrow { width: 34px; height: 34px; border-radius: 50%; background: rgba(59,130,246,0.18); display: flex; align-items: center; justify-content: center; color: #60a5fa; flex-shrink: 0; }

.v-spacer { height: 36px; }
</style>