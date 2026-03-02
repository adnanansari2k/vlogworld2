<script setup>
import { computed } from 'vue';
import { getters, actions, store } from '../stores/vlogStore';

const LANDSCAPE_ALIASES = {
    mountain: ['mountain', 'plateau', 'national_park'],
    desert:   ['desert', 'canyon'],
    lake:     ['lake'],
    city:     ['city'],
    forest:   ['forest', 'national_park'],
    highway:  ['highway', 'road'],
};

const videoList = computed(() => {
    const base = getters.filteredVideos.value || [];
    const f = store.expFilters;
    if (!f) return base;

    const { season, difficulty_score, landscape } = f;
    if (!season && !difficulty_score && (!landscape || !landscape.length)) return base;

    return base.filter(v => {
        const ex = v.experience;
        if (!ex) return false;

        // Season â€” exact match on ex.season
        if (season && ex.season !== season) return false;

        // difficulty_score â€” score range
        if (difficulty_score) {
            const score = ex.difficulty_score_score;
            if (score == null) return false;
            if (difficulty_score === 'easy'     && !(score >= 1 && score <= 3)) return false;
            if (difficulty_score === 'moderate' && !(score >= 4 && score <= 6)) return false;
            if (difficulty_score === 'hard'     && !(score >= 7 && score <= 10)) return false;
        }

        // Landscape â€” OR logic, any selected must match
        if (landscape && landscape.length) {
            const ep = ex.landscape || [];
            const match = landscape.some(sel =>
                (LANDSCAPE_ALIASES[sel] || [sel]).some(a => ep.includes(a))
            );
            if (!match) return false;
        }

        return true;
    });
});

// Key for TransitionGroup â€” changes when filters change
const listKey = computed(() => {
    const f = store.expFilters;
    return store.filter +
        (store.activeSeriesId || '') +
        (f ? f.season + f.difficulty_score + (f.landscape || []).join(',') : '');
});
</script>

<template>
    <div class="feed-container">
        <TransitionGroup
            v-if="videoList.length > 0"
            name="card"
            tag="div"
            class="video-grid"
            :key="listKey"
        >
            <div
                v-for="video in videoList"
                :key="video.id"
                class="video-card"
                @click="actions.setVideo(video)"
            >
                <div class="thumb-wrap">
                    <img :src="`https://img.youtube.com/vi/${video.youtube_id}/mqdefault.jpg`" alt="Thumbnail" loading="lazy">
                    <div class="duration" v-if="video.duration_min">{{ video.duration_min }}m</div>
                    <div v-if="video.watched" class="watched-badge"><i class="fa-solid fa-check"></i></div>
                </div>
                <div class="card-body">
                    <div class="title">{{ video.title }}</div>
                    <div class="loc" v-if="video.location">
                        <i class="fa-solid fa-location-dot"></i> {{ video.location.city }}
                    </div>
                </div>
            </div>
        </TransitionGroup>

        <div v-else-if="!store.loading" class="empty-state">
            <i class="fa-solid fa-ghost"></i>
            <p v-if="store.filter === 'History'">You haven't watched any videos yet.</p>
            <p v-else-if="store.filter === 'Bookmarked'">Your saved videos will appear here.</p>
            <p v-else>No videos match these filters.</p>
            <button @click="actions.resetFilters" class="btn-reset">Back to Explore</button>
        </div>
    </div>
</template>

<style scoped>
.feed-container { padding: 12px; }

.video-grid { display: grid; gap: 16px; grid-template-columns: 1fr; }

/* Subtle card animation on filter change */
.card-enter-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.card-leave-active { transition: opacity 0.15s ease, transform 0.15s ease; position: absolute; width: 100%; }
.card-enter-from   { opacity: 0; transform: translateY(6px); }
.card-leave-to     { opacity: 0; transform: translateY(-4px); }
.card-move         { transition: transform 0.22s ease; }

.video-card { background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.05); cursor: pointer; transition: transform 0.2s; }
.video-card:active { transform: scale(0.98); }

.thumb-wrap { position: relative; aspect-ratio: 16/9; background: #f1f5f9; }
.thumb-wrap img { width: 100%; height: 100%; object-fit: cover; }
.duration { position: absolute; bottom: 8px; right: 8px; background: rgba(0,0,0,0.8); color: white; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; }
.watched-badge { position: absolute; top: 8px; right: 8px; background: #f59e0b; color: white; width: 24px; height: 24px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; box-shadow: 0 2px 5px rgba(0,0,0,0.2); }

.card-body { padding: 12px; }
.title { font-weight: 700; font-size: 0.95rem; line-height: 1.4; color: #1e293b; margin-bottom: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.loc { font-size: 0.8rem; color: #64748b; font-weight: 500; }

.empty-state { text-align: center; padding: 60px 20px; color: #94a3b8; }
.empty-state i { font-size: 3rem; margin-bottom: 15px; opacity: 0.3; display: block; }
.btn-reset { margin-top: 20px; background: #2563eb; color: white; border: none; padding: 10px 24px; border-radius: 20px; font-weight: 700; cursor: pointer; }

@media (min-width: 640px) { .video-grid { grid-template-columns: repeat(2, 1fr); } }
</style>