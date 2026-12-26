<script setup>
import { ref, computed, watch } from 'vue';
import { actions } from '../stores/vlogStore';
import { getThumbnailUrls, formatDuration, formatDateShort, formatSeriesTitle } from '../utils/videoFilters';
import { useCountry } from '../assets/useCountry';

const props = defineProps({
  video: {
    type: Object,
    required: true
  },
  showSeriesName: {
    type: Boolean,
    default: true
  }
});

const { getFlag } = useCountry();

const videoKey = computed(() => props.video?.youtube_id || props.video?.id || '');
const href = computed(() => (videoKey.value ? `?v=${encodeURIComponent(videoKey.value)}` : '#'));

const thumbStep = ref(0);
const thumbFailed = ref(false);

const thumbUrls = computed(() => {
  const urls = getThumbnailUrls(props.video?.youtube_id);
  return [urls.primary, urls.fallback, urls.legacy].filter(Boolean);
});

const currentThumb = computed(() => thumbUrls.value[thumbStep.value] || '');

watch(
  () => props.video?.youtube_id,
  () => {
    thumbStep.value = 0;
    thumbFailed.value = false;
  }
);

const advanceThumb = () => {
  if (thumbStep.value + 1 < thumbUrls.value.length) {
    thumbStep.value += 1;
  } else {
    thumbFailed.value = true;
  }
};

const onThumbLoad = (e) => {
  // YouTube returns a 120x90 gray placeholder with HTTP 200 when sddefault is unavailable
  if (e?.target && e.target.naturalWidth > 0 && e.target.naturalWidth <= 120) {
    advanceThumb();
  }
};

const durationText = computed(() => formatDuration(props.video?.duration_min));
const watched = computed(() => actions.isWatched(props.video));
const progressPct = computed(() => actions.getPlaybackProgress(props.video)?.pct || 0);
const epNumber = computed(() => {
  const n = Number(props.video?.series_info?.order);
  return Number.isFinite(n) && n > 0 ? n : null;
});

const locationText = computed(() => {
  const city = props.video?.location?.city;
  const country = props.video?.location?.country;
  if (city && country) return `${city}, ${country}`;
  return city || country || '';
});

const dateText = computed(() => formatDateShort(props.video?.date_added));
const seriesName = computed(() => {
  if (!props.showSeriesName || !props.video?.series_id) return '';
  return props.video?.series_info?.name || formatSeriesTitle(props.video.series_id);
});

const onCardClick = (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  actions.setVideo(props.video);
};
</script>

<template>
  <a :href="href" class="video-card" @click="onCardClick">
    <div class="thumb-frame">
      <img
        v-if="currentThumb && !thumbFailed"
        :src="currentThumb"
        :alt="video.title || 'Video thumbnail'"
        class="thumb-img"
        loading="lazy"
        decoding="async"
        @error="advanceThumb"
        @load="onThumbLoad"
      />
      <div v-else class="thumb-fallback" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="5 3 19 12 5 21 5 3" />
        </svg>
      </div>

      <span v-if="epNumber" class="ep-badge">Ep {{ epNumber }}</span>

      <span
        v-if="watched"
        class="watched-badge"
        title="Watched"
        aria-label="Watched"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </span>

      <span v-if="durationText" class="duration-pill">{{ durationText }}</span>

      <div
        v-if="progressPct > 0"
        class="resume-track"
        :title="`${progressPct}% watched`"
        aria-hidden="true"
      >
        <div class="resume-fill" :style="{ width: progressPct + '%' }"></div>
      </div>
    </div>

    <div class="card-body">
      <h2 class="card-title">{{ video.title || 'Untitled Episode' }}</h2>

      <div class="card-meta-primary">
        <span v-if="video.creator" class="creator-name">{{ video.creator }}</span>
        <span v-if="video.creator && dateText" class="meta-sep" aria-hidden="true">&middot;</span>
        <span v-if="dateText" class="date-text">{{ dateText }}</span>
      </div>

      <div v-if="locationText || seriesName" class="card-meta-secondary">
        <span v-if="locationText" class="location-line">
          <span class="flag-emoji" aria-hidden="true">{{ getFlag(video.location?.country) }}</span>
          <span class="location-text">{{ locationText }}</span>
        </span>
        <span v-if="seriesName" class="series-tag">{{ seriesName }}</span>
      </div>
    </div>
  </a>
</template>

<style scoped>
.video-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
  transition: transform 0.22s var(--ease), box-shadow 0.22s var(--ease),
    border-color 0.22s var(--ease);
}

.video-card:hover {
  transform: translateY(-3px);
  box-shadow: var(--shadow-md);
  border-color: var(--border-strong);
}

.video-card:active {
  transform: translateY(-1px);
}

.thumb-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--bg-subtle);
  flex-shrink: 0;
}

.thumb-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.35s var(--ease);
}

.video-card:hover .thumb-img {
  transform: scale(1.03);
}

.thumb-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-muted);
  background: var(--bg-subtle);
}

.ep-badge {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 9px;
  border-radius: var(--radius-full);
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  color: var(--ink);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow: 0 2px 6px rgba(24, 24, 27, 0.14);
}

.watched-badge {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--success);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 8px rgba(5, 150, 105, 0.35);
}

/* Compact readability chip over video photography */
.duration-pill {
  position: absolute;
  bottom: 9px;
  right: 9px;
  padding: 3px 7px;
  border-radius: 6px;
  background: rgba(24, 24, 27, 0.78);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  color: #ffffff;
  font-size: 0.72rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.resume-track {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 4px;
  background: rgba(24, 24, 27, 0.35);
}

.resume-fill {
  height: 100%;
  background: var(--accent, #0284c7);
  border-radius: 0 2px 2px 0;
  transition: width 0.25s var(--ease);
}

.card-body {
  padding: 14px 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  flex: 1;
}

.card-title {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 700;
  line-height: 1.38;
  letter-spacing: -0.01em;
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  transition: color 0.15s var(--ease);
}

.video-card:hover .card-title {
  color: var(--accent-hover);
}

.card-meta-primary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  font-size: 0.82rem;
  color: var(--ink-secondary);
}

.creator-name {
  font-weight: 600;
  color: var(--ink-secondary);
}

.meta-sep {
  color: var(--border-strong);
}

.date-text {
  color: var(--ink-muted);
  font-weight: 500;
}

.card-meta-secondary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
  padding-top: 2px;
}

.location-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  color: var(--ink-muted);
  min-width: 0;
}

.flag-emoji {
  font-size: 0.92rem;
  line-height: 1;
  flex-shrink: 0;
}

.location-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.series-tag {
  align-self: flex-start;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 9px;
  border-radius: var(--radius-full);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 0.72rem;
  font-weight: 600;
}
</style>
