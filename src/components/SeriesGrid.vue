<script setup>
import { reactive, computed } from 'vue';
import { store, getters, actions } from '../stores/vlogStore';
import { getThumbnailUrls } from '../utils/videoFilters';

const list = computed(() => getters.seriesList.value || []);
const thumbSteps = reactive({});
const thumbFailed = reactive({});

const getThumbUrls = (videoId) => {
  const urls = getThumbnailUrls(videoId);
  return [urls.primary, urls.fallback, urls.legacy].filter(Boolean);
};

const getCurrentThumb = (series) => {
  const urls = getThumbUrls(series.thumbnail);
  const step = thumbSteps[series.id] || 0;
  return urls[step] || '';
};

const advanceThumb = (series) => {
  const urls = getThumbUrls(series.thumbnail);
  const step = thumbSteps[series.id] || 0;
  if (step + 1 < urls.length) {
    thumbSteps[series.id] = step + 1;
  } else {
    thumbFailed[series.id] = true;
  }
};

const onThumbLoad = (e, series) => {
  if (e?.target && e.target.naturalWidth > 0 && e.target.naturalWidth <= 120) {
    advanceThumb(series);
  }
};

const progressPct = (s) => {
  if (!s || !s.count) return 0;
  return Math.min(100, Math.round((s.watchedCount / s.count) * 100));
};

const fmtKm = (km) => {
  const n = Number(km) || 0;
  if (n <= 0) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k km` : `${Math.round(n)} km`;
};

const onOpenSeries = (e, id) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  actions.setSeries(id);
};
</script>

<template>
  <section class="container series-section">
    <div class="series-header">
      <h1 class="series-heading font-editorial">Series &amp; Journeys</h1>
      <span v-if="!store.loading && list.length > 0" class="series-count">
        {{ list.length }} series
      </span>
    </div>

    <!-- Skeletons while loading -->
    <div v-if="store.loading" class="series-grid" aria-busy="true" aria-label="Loading series">
      <div v-for="n in 6" :key="n" class="skeleton-series">
        <div class="vw-skeleton skeleton-thumb"></div>
        <div class="skeleton-body">
          <div class="vw-skeleton skeleton-line w-75"></div>
          <div class="vw-skeleton skeleton-line w-50 sm"></div>
          <div class="vw-skeleton skeleton-bar"></div>
        </div>
      </div>
    </div>

    <!-- Series Cards -->
    <div v-else-if="list.length > 0" class="series-grid">
      <a
        v-for="s in list"
        :key="s.id"
        :href="`?series=${encodeURIComponent(s.id)}`"
        class="series-card"
        @click="onOpenSeries($event, s.id)"
      >
        <div class="stack-wrap">
          <div class="stack-layer back" aria-hidden="true"></div>
          <div class="stack-layer mid" aria-hidden="true"></div>
          <div class="series-thumb">
            <img
              v-if="getCurrentThumb(s) && !thumbFailed[s.id]"
              :src="getCurrentThumb(s)"
              :alt="s.title"
              loading="lazy"
              decoding="async"
              @error="advanceThumb(s)"
              @load="onThumbLoad($event, s)"
            />
            <div v-else class="thumb-placeholder" aria-hidden="true">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                <path d="M16 3H8" />
              </svg>
            </div>

            <span class="episode-pill">
              {{ s.count }} {{ s.count === 1 ? 'Episode' : 'Episodes' }}
            </span>

            <span v-if="s.totalKm > 0" class="km-pill">
              {{ fmtKm(s.totalKm) }}
            </span>
          </div>
        </div>

        <div class="series-body">
          <h2 class="series-title">{{ s.title }}</h2>
          <p v-if="s.creator" class="series-creator">{{ s.creator }}</p>

          <div class="series-progress">
            <div class="progress-track" role="progressbar" :aria-valuenow="progressPct(s)" aria-valuemin="0" aria-valuemax="100">
              <div class="progress-fill" :style="{ width: progressPct(s) + '%' }"></div>
            </div>
            <span class="progress-text">{{ s.watchedCount }} / {{ s.count }} watched</span>
          </div>

          <div class="series-cta">
            <span>Watch series</span>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </div>
        </div>
      </a>
    </div>

    <!-- Empty State -->
    <div v-else class="empty-series">
      <div class="empty-icon" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      </div>
      <h2 class="empty-title font-editorial">No series found</h2>
      <p class="empty-body">
        {{ getters.hasAnyActiveFilter.value ? 'Try clearing your search or creator/country filters to view all series.' : 'Multi-episode journeys will appear here as soon as videos are grouped into series.' }}
      </p>
      <div class="empty-actions">
        <button
          v-if="getters.hasAnyActiveFilter.value"
          type="button"
          class="vw-btn vw-btn-primary"
          @click="actions.resetAllFilters()"
        >
          Clear filters
        </button>
        <button type="button" class="vw-btn" @click="actions.setFilter('All')">
          Browse All Videos
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.series-section {
  padding-block: 24px 56px;
}

.series-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  margin-bottom: 22px;
}

.series-heading {
  margin: 0;
  font-size: clamp(1.35rem, 2.2vw, 1.7rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
}

.series-count {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--ink-muted);
}

.series-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 26px;
}

@media (min-width: 640px) {
  .series-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 24px;
  }
}

@media (min-width: 1080px) {
  .series-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 28px;
  }
}

.series-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 12px 12px 18px;
  box-shadow: var(--shadow-xs);
  transition: transform 0.22s var(--ease), box-shadow 0.22s var(--ease),
    border-color 0.22s var(--ease);
}

.series-card:hover {
  transform: translateY(-3px);
  box-shadow: var(--shadow-md);
  border-color: var(--border-strong);
}

.stack-wrap {
  position: relative;
  padding-top: 12px;
  margin-bottom: 14px;
}

.stack-layer {
  position: absolute;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  pointer-events: none;
}

.stack-layer.back {
  top: 0;
  left: 7%;
  right: 7%;
  height: 24px;
  background: var(--bg-subtle);
  z-index: 1;
}

.stack-layer.mid {
  top: 6px;
  left: 3.5%;
  right: 3.5%;
  height: 24px;
  background: #f6f5f2;
  z-index: 2;
}

.series-thumb {
  position: relative;
  z-index: 3;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.series-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.35s var(--ease);
}

.series-card:hover .series-thumb img {
  transform: scale(1.03);
}

.thumb-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-muted);
}

.episode-pill {
  position: absolute;
  bottom: 10px;
  right: 10px;
  padding: 4px 10px;
  border-radius: var(--radius-full);
  background: rgba(24, 24, 27, 0.8);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  color: #ffffff;
  font-size: 0.74rem;
  font-weight: 700;
}

.km-pill {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 9px;
  border-radius: var(--radius-full);
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  color: var(--ink);
  font-size: 0.72rem;
  font-weight: 700;
  box-shadow: 0 2px 6px rgba(24, 24, 27, 0.12);
}

.series-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-inline: 6px;
  flex: 1;
}

.series-title {
  margin: 0;
  font-size: 1.08rem;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--ink);
  transition: color 0.15s var(--ease);
}

.series-card:hover .series-title {
  color: var(--accent-hover);
}

.series-creator {
  margin: 0;
  font-size: 0.84rem;
  font-weight: 500;
  color: var(--ink-muted);
}

.series-progress {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 4px;
}

.progress-track {
  height: 5px;
  border-radius: var(--radius-full);
  background: var(--bg-subtle);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: var(--radius-full);
  background: var(--accent);
  transition: width 0.35s var(--ease);
}

.progress-text {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--ink-muted);
}

.series-cta {
  margin-top: auto;
  padding-top: 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.86rem;
  font-weight: 600;
  color: var(--accent-hover);
  transition: gap 0.16s var(--ease);
}

.series-card:hover .series-cta {
  gap: 10px;
}

/* Skeletons */
.skeleton-series {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 12px 12px 18px;
}

.skeleton-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-md);
}

.skeleton-body {
  padding: 14px 6px 2px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-line {
  height: 15px;
}

.skeleton-line.sm {
  height: 12px;
}

.skeleton-bar {
  height: 6px;
  width: 100%;
  margin-top: 6px;
}

.w-75 {
  width: 75%;
}

.w-50 {
  width: 50%;
}

/* Empty State */
.empty-series {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 64px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
}

.empty-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 16px;
}

.empty-title {
  margin: 0 0 8px;
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--ink);
}

.empty-body {
  margin: 0 0 22px;
  max-width: 420px;
  font-size: 0.92rem;
  color: var(--ink-secondary);
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}
</style>
