<script setup>
import { computed } from 'vue';
import { store, getters, actions } from '../stores/vlogStore';
import VideoCard from './VideoCard.vue';

const allFiltered = computed(() => getters.filteredVideos.value || []);
const visibleVideos = computed(() => getters.paginatedVideos.value || []);
const hasMore = computed(() => getters.hasMoreVideos.value);
const activeSeries = computed(() => getters.activeSeries.value);
const hasFilters = computed(() => getters.hasAnyActiveFilter.value);

const seriesProgressPct = computed(() => {
  const s = activeSeries.value;
  if (!s || !s.count) return 0;
  return Math.min(100, Math.round((s.watchedCount / s.count) * 100));
});

const fmtKm = (km) => {
  const n = Number(km) || 0;
  if (n <= 0) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k km` : `${Math.round(n)} km`;
};

const pageHeading = computed(() => {
  if (store.filter === 'Bookmarked') return 'Saved Videos';
  if (store.filter === 'History') return 'Watch History';
  return 'Motorcycle Travel Routes & Adventure Vlogs';
});

const emptyTitle = computed(() => {
  if (store.videos.length === 0) return 'No videos yet';
  if (hasFilters.value) return 'No matching videos';
  if (store.filter === 'Bookmarked') return 'No saved videos yet';
  if (store.filter === 'History') return 'Your watch history is empty';
  if (store.activeSeriesId) return 'No episodes match these filters';
  return 'No videos found';
});

const emptyBody = computed(() => {
  if (store.videos.length === 0) {
    return 'Check back soon for new motorcycle travel episodes and series.';
  }
  if (hasFilters.value) {
    return 'Try adjusting your search query, creator, country, or experience filters.';
  }
  if (store.filter === 'Bookmarked') {
    return 'Click Save on any episode while watching to bookmark it for later.';
  }
  if (store.filter === 'History') {
    return 'Episodes you open or mark as watched will show up right here.';
  }
  return 'Try switching collections or clearing your filters.';
});
</script>

<template>
  <section class="container feed-section">
    <!-- Active Series Header Banner -->
    <div v-if="store.activeSeriesId && activeSeries" class="series-banner">
      <div class="series-banner-top">
        <button type="button" class="back-series-btn" @click="actions.setSeries(null)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          All Series
        </button>
      </div>

      <div class="series-banner-main">
        <div class="series-banner-copy">
          <h1 class="series-banner-title font-editorial">{{ activeSeries.title }}</h1>
          <div class="series-banner-meta">
            <span v-if="activeSeries.creator" class="meta-creator">{{ activeSeries.creator }}</span>
            <span v-if="activeSeries.creator" class="meta-dot" aria-hidden="true">&middot;</span>
            <span>{{ activeSeries.count }} {{ activeSeries.count === 1 ? 'Episode' : 'Episodes' }}</span>
            <span class="meta-dot" aria-hidden="true">&middot;</span>
            <span>{{ activeSeries.watchedCount }} watched</span>
            <template v-if="activeSeries.totalKm > 0">
              <span class="meta-dot" aria-hidden="true">&middot;</span>
              <span>{{ fmtKm(activeSeries.totalKm) }}</span>
            </template>
          </div>
        </div>

        <div class="series-progress-box">
          <div class="series-progress-meta">
            <span>Series progress</span>
            <strong>{{ seriesProgressPct }}%</strong>
          </div>
          <div class="series-progress-track" role="progressbar" :aria-valuenow="seriesProgressPct" aria-valuemin="0" aria-valuemax="100">
            <div class="series-progress-fill" :style="{ width: seriesProgressPct + '%' }"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- Standard Section Header -->
    <div v-else class="feed-header">
      <h1 class="feed-title font-editorial">{{ pageHeading }}</h1>
      <span v-if="!store.loading && allFiltered.length > 0" class="feed-count">
        {{ allFiltered.length }} {{ allFiltered.length === 1 ? 'video' : 'videos' }}
      </span>
    </div>

    <!-- Skeleton Loading Grid -->
    <div v-if="store.loading" class="video-grid" aria-busy="true" aria-label="Loading videos">
      <div v-for="n in 8" :key="n" class="skeleton-card">
        <div class="vw-skeleton skeleton-thumb"></div>
        <div class="skeleton-body">
          <div class="vw-skeleton skeleton-line w-90"></div>
          <div class="vw-skeleton skeleton-line w-65"></div>
          <div class="vw-skeleton skeleton-line w-45 sm"></div>
        </div>
      </div>
    </div>

    <!-- Video Grid -->
    <template v-else-if="visibleVideos.length > 0">
      <div class="video-grid">
        <VideoCard
          v-for="video in visibleVideos"
          :key="video.id || video.youtube_id"
          :video="video"
          :show-series-name="!store.activeSeriesId"
        />
      </div>

      <!-- Pagination -->
      <div v-if="hasMore" class="load-more-wrap">
        <p class="showing-text">
          Showing {{ visibleVideos.length }} of {{ allFiltered.length }} videos
        </p>
        <button
          id="btn-load-more"
          type="button"
          class="vw-btn vw-btn-soft load-more-btn"
          @click="actions.loadMore()"
        >
          Load more videos
        </button>
      </div>
    </template>

    <!-- Context-aware Empty State -->
    <div v-else class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <svg v-if="store.filter === 'Bookmarked'" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </svg>
        <svg v-else-if="store.filter === 'History'" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
        <svg v-else width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      </div>
      <h2 class="empty-title font-editorial">{{ emptyTitle }}</h2>
      <p class="empty-body">{{ emptyBody }}</p>
      <div class="empty-actions">
        <button
          v-if="hasFilters"
          type="button"
          class="vw-btn vw-btn-primary"
          @click="actions.resetAllFilters()"
        >
          Clear filters
        </button>
        <button
          v-if="store.filter !== 'All' || store.activeSeriesId"
          type="button"
          class="vw-btn"
          @click="actions.setFilter('All')"
        >
          Browse All Videos
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.feed-section {
  padding-block: 24px 56px;
}

/* Feed Heading */
.feed-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  margin-bottom: 20px;
}

.feed-title {
  margin: 0;
  font-size: clamp(1.35rem, 2.2vw, 1.7rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--ink);
}

.feed-count {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--ink-muted);
  white-space: nowrap;
}

/* Series Header Banner */
.series-banner {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 20px 24px 22px;
  margin-bottom: 24px;
  box-shadow: var(--shadow-xs);
}

.series-banner-top {
  margin-bottom: 12px;
}

.back-series-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px 5px 6px;
  border: none;
  border-radius: var(--radius-full);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 0.82rem;
  font-weight: 600;
  transition: background-color 0.15s var(--ease), color 0.15s var(--ease);
}

.back-series-btn:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.series-banner-main {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px 28px;
}

.series-banner-copy {
  min-width: 0;
  flex: 1 1 320px;
}

.series-banner-title {
  margin: 0 0 8px;
  font-size: clamp(1.45rem, 2.5vw, 1.95rem);
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.18;
  color: var(--ink);
}

.series-banner-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 0.88rem;
  color: var(--ink-secondary);
}

.meta-creator {
  font-weight: 600;
  color: var(--accent-hover);
}

.meta-dot {
  color: var(--border-strong);
}

.series-progress-box {
  width: 240px;
  max-width: 100%;
  flex-shrink: 0;
}

.series-progress-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--ink-muted);
  margin-bottom: 6px;
}

.series-progress-meta strong {
  color: var(--accent-hover);
  font-variant-numeric: tabular-nums;
}

.series-progress-track {
  height: 7px;
  border-radius: var(--radius-full);
  background: var(--bg-subtle);
  overflow: hidden;
}

.series-progress-fill {
  height: 100%;
  border-radius: var(--radius-full);
  background: var(--accent);
  transition: width 0.35s var(--ease);
}

/* Responsive Grid: 1 -> 2 -> 3 -> 4 cols */
.video-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 20px;
}

@media (min-width: 560px) {
  .video-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
  }
}

@media (min-width: 900px) {
  .video-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 22px;
  }
}

@media (min-width: 1280px) {
  .video-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 24px;
  }
}

/* Skeleton Cards */
.skeleton-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.skeleton-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 0;
}

.skeleton-body {
  padding: 14px 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.skeleton-line {
  height: 14px;
}

.skeleton-line.sm {
  height: 11px;
}

.w-90 {
  width: 90%;
}

.w-65 {
  width: 65%;
}

.w-45 {
  width: 45%;
}

/* Pagination */
.load-more-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 36px;
}

.showing-text {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--ink-muted);
}

.load-more-btn {
  min-height: 42px;
  padding: 0 28px;
  font-size: 0.9rem;
}

/* Empty State */
.empty-state {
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