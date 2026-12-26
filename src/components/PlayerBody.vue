<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { store, actions } from '../stores/vlogStore';
import {
  formatDuration,
  formatDateShort,
  formatTimestamp,
  normalizeWeatherTag,
  normalizeLandscapeTag
} from '../utils/videoFilters';
import { loadYouTubeIframeApi } from '../utils/youtubeApi';
import { useCountry } from '../assets/useCountry';
import PlayerStatsCard from './PlayerStatsCard.vue';

const props = defineProps({
  video: {
    type: Object,
    required: true
  }
});

const emit = defineEmits(['edit', 'delete']);
const { getFlag } = useCountry();

const v = computed(() => props.video || store.currentVideo);
const videoKey = computed(() => String(v.value?.youtube_id || v.value?.id || ''));

// Frozen per video so polling savePlaybackProgress never reloads the iframe
const iframeRef = ref(null);
const initialStartSeconds = ref(0);
const resumedFromSeconds = ref(0);
const playerVersion = ref(0);

let activeTrackedVideo = null;
let ytPlayer = null;
let pollTimer = null;
let playerDestroyed = false;

const captureAndSaveProgress = ({ immediateSync = false } = {}) => {
  if (!ytPlayer || !activeTrackedVideo) return;
  try {
    const cur = typeof ytPlayer.getCurrentTime === 'function' ? ytPlayer.getCurrentTime() : 0;
    const dur = typeof ytPlayer.getDuration === 'function' ? ytPlayer.getDuration() : 0;
    if (Number.isFinite(cur) && cur > 0) {
      actions.savePlaybackProgress(activeTrackedVideo, cur, dur, { immediateSync });
    }
  } catch {
    // Player may already be torn down
  }
};

const stopPolling = () => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
};

const startPolling = () => {
  stopPolling();
  pollTimer = setInterval(() => {
    captureAndSaveProgress({ immediateSync: false });
  }, 2000);
};

const teardownPlayer = ({ saveFirst = true } = {}) => {
  stopPolling();
  if (saveFirst) captureAndSaveProgress({ immediateSync: true });
  playerDestroyed = true;
  if (ytPlayer) {
    try {
      if (typeof ytPlayer.destroy === 'function') ytPlayer.destroy();
    } catch {
      // Ignore destroy errors
    }
    ytPlayer = null;
  }
};

const attachPlayer = async () => {
  const targetVideo = v.value;
  if (!targetVideo?.youtube_id || !iframeRef.value) return;

  activeTrackedVideo = targetVideo;
  playerDestroyed = false;
  const expectedId = String(targetVideo.youtube_id);

  try {
    const YT = await loadYouTubeIframeApi();
    if (playerDestroyed || !iframeRef.value || String(v.value?.youtube_id || '') !== expectedId) {
      return;
    }

    ytPlayer = new YT.Player(iframeRef.value, {
      events: {
        onReady: (e) => {
          if (playerDestroyed) return;
          ytPlayer = e.target;
          // In case YouTube ignored start param on some browsers, seek once if needed
          if (initialStartSeconds.value >= 5) {
            try {
              const cur = typeof e.target.getCurrentTime === 'function' ? e.target.getCurrentTime() : 0;
              if (cur < Math.max(0, initialStartSeconds.value - 3)) {
                e.target.seekTo(initialStartSeconds.value, true);
              }
            } catch {
              // Ignore seek errors
            }
          }
        },
        onStateChange: (e) => {
          if (playerDestroyed || !window.YT?.PlayerState) return;
          const PS = window.YT.PlayerState;
          if (e.data === PS.PLAYING) {
            startPolling();
          } else if (e.data === PS.PAUSED || e.data === PS.BUFFERING) {
            stopPolling();
            if (e.data === PS.PAUSED) {
              captureAndSaveProgress({ immediateSync: true });
            }
          } else if (e.data === PS.ENDED) {
            stopPolling();
            if (activeTrackedVideo) {
              actions.clearPlaybackProgress(activeTrackedVideo, { immediateSync: true });
            }
            resumedFromSeconds.value = 0;
          }
        }
      }
    });
  } catch {
    // Graceful fallback: plain iframe still plays and respects start=<seconds>
  }
};

const prepareVideoPlayback = (videoObj, { preserveResume = true } = {}) => {
  const saved = preserveResume && videoObj ? actions.getPlaybackProgress(videoObj) : null;
  const startSec = saved?.seconds >= 5 ? saved.seconds : 0;
  initialStartSeconds.value = startSec;
  resumedFromSeconds.value = startSec;
  playerVersion.value += 1;
};

const startOverFromBeginning = () => {
  if (!v.value) return;
  actions.clearPlaybackProgress(v.value, { immediateSync: true });
  resumedFromSeconds.value = 0;
  initialStartSeconds.value = 0;
  if (ytPlayer && typeof ytPlayer.seekTo === 'function') {
    try {
      ytPlayer.seekTo(0, true);
      if (typeof ytPlayer.playVideo === 'function') ytPlayer.playVideo();
      return;
    } catch {
      // Fallback: reload iframe at 0s
    }
  }
  teardownPlayer({ saveFirst: false });
  prepareVideoPlayback(v.value, { preserveResume: false });
  nextTick(attachPlayer);
};

const embedUrl = computed(() => {
  const id = encodeURIComponent(String(v.value?.youtube_id || '').trim());
  if (!id) return '';
  const params = new URLSearchParams({
    autoplay: '1',
    rel: '0',
    modestbranding: '1',
    enablejsapi: '1'
  });
  if (typeof window !== 'undefined' && window.location?.origin) {
    params.set('origin', window.location.origin);
  }
  if (initialStartSeconds.value >= 5) {
    params.set('start', String(Math.floor(initialStartSeconds.value)));
  }
  return `https://www.youtube-nocookie.com/embed/${id}?${params.toString()}`;
});

const resumedLabel = computed(() =>
  resumedFromSeconds.value >= 5 ? formatTimestamp(resumedFromSeconds.value) : ''
);

const onVisibilityChange = () => {
  if (document.visibilityState === 'hidden') {
    captureAndSaveProgress({ immediateSync: true });
  }
};

const onPageHide = () => {
  captureAndSaveProgress({ immediateSync: true });
};

watch(
  videoKey,
  (newKey, oldKey) => {
    if (oldKey) {
      teardownPlayer({ saveFirst: true });
    }
    if (newKey && v.value) {
      prepareVideoPlayback(v.value);
      nextTick(attachPlayer);
    }
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);
});

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('beforeunload', onPageHide);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  teardownPlayer({ saveFirst: true });
});

const durationText = computed(() => formatDuration(v.value?.duration_min));
const dateText = computed(() => formatDateShort(v.value?.date_added));
const isWatched = computed(() => actions.isWatched(v.value));
const isSaved = computed(() => actions.isBookmarked(v.value));

const locationLabel = computed(() => {
  const city = v.value?.location?.city;
  const country = v.value?.location?.country;
  if (city && country) return `${city}, ${country}`;
  return city || country || '';
});

// Share button feedback
const copied = ref(false);
let copyTimer = null;

const shareVideo = async () => {
  const key = v.value?.youtube_id || v.value?.id;
  if (!key) return;
  const url = `${window.location.origin}${window.location.pathname}?v=${encodeURIComponent(key)}`;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url);
    } else {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 2200);
  } catch {
    // Silent fallback — avoid disruptive browser dialogs
  }
};

// Filter navigation from metadata
const filterByCreator = () => {
  if (!v.value?.creator) return;
  actions.setCreator(v.value.creator);
  actions.setFilter('All');
};

const filterByCountry = () => {
  if (!v.value?.location?.country) return;
  actions.setCountry(v.value.location.country);
  actions.setFilter('All');
};

// Description expand/collapse
const descExpanded = ref(false);
watch(
  () => v.value?.youtube_id || v.value?.id,
  () => {
    descExpanded.value = false;
    copied.value = false;
  }
);

const isLongDescription = computed(() => {
  const text = String(v.value?.description || '');
  return text.length > 340 || text.split('\n').length > 6;
});

// Normalized Experience Chips (consistent light pastel tokens)
const WEATHER_LABELS = {
  sunny: 'Sunny',
  cloudy: 'Cloudy',
  rain: 'Rain',
  snow: 'Snow',
  windy: 'Windy',
  fog: 'Fog'
};

const WEATHER_STYLE = {
  sunny: { bg: '#fef3c7', color: '#92400e', border: '#fde68a' },
  cloudy: { bg: '#f3f2ee', color: '#52525b', border: '#e7e5e0' },
  rain: { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
  snow: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  windy: { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  fog: { bg: '#f4f4f5', color: '#3f3f46', border: '#e4e4e7' }
};

const SEASON_STYLE = {
  spring: { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  summer: { bg: '#fef3c7', color: '#92400e', border: '#fde68a' },
  autumn: { bg: '#ffedd5', color: '#9a3412', border: '#fed7aa' },
  winter: { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' }
};

const LANDSCAPE_LABELS = {
  mountain: 'Mountain',
  desert: 'Desert',
  lake: 'Lake',
  city: 'City',
  forest: 'Forest',
  highway: 'Highway',
  national_park: 'National Park',
  border: 'Border',
  border_region: 'Border Region'
};

const capitalize = (str) => {
  const s = String(str || '').replace(/_/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

const experienceTags = computed(() => {
  const exp = v.value?.experience;
  if (!exp) return [];
  const tags = [];
  const seen = new Set();

  if (exp.season) {
    const key = String(exp.season).trim().toLowerCase();
    const label = capitalize(key);
    if (label && !seen.has(`s-${key}`)) {
      seen.add(`s-${key}`);
      const st = SEASON_STYLE[key] || { bg: '#f3f2ee', color: '#52525b', border: '#e7e5e0' };
      tags.push({ key: `s-${key}`, label, ...st });
    }
  }

  (Array.isArray(exp.weather) ? exp.weather : []).forEach((raw) => {
    const norm = normalizeWeatherTag(raw);
    if (!norm || seen.has(`w-${norm}`)) return;
    seen.add(`w-${norm}`);
    const label = WEATHER_LABELS[norm] || capitalize(raw);
    const st = WEATHER_STYLE[norm] || { bg: '#f3f2ee', color: '#52525b', border: '#e7e5e0' };
    tags.push({ key: `w-${norm}`, label, ...st });
  });

  (Array.isArray(exp.landscape) ? exp.landscape : []).forEach((raw) => {
    const norm = normalizeLandscapeTag(raw);
    if (!norm || seen.has(`l-${norm}`)) return;
    seen.add(`l-${norm}`);
    const label = LANDSCAPE_LABELS[norm] || capitalize(raw);
    tags.push({ key: `l-${norm}`, label, bg: '#f3f2ee', color: '#3f3f46', border: '#e7e5e0' });
  });

  return tags;
});

const difficultyBadge = computed(() => {
  const exp = v.value?.experience;
  const score = Number(exp?.difficulty_score);
  if (Number.isFinite(score) && score > 0) {
    if (score <= 3) return { label: `Easy (${score}/10)`, bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
    if (score <= 6) return { label: `Moderate (${score}/10)`, bg: '#fef3c7', color: '#92400e', border: '#fde68a' };
    return { label: `Hard (${score}/10)`, bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
  }
  const label = String(exp?.difficulty || '').trim().toLowerCase();
  if (!label) return null;
  if (label === 'easy') return { label: 'Easy', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
  if (label === 'moderate') return { label: 'Moderate', bg: '#fef3c7', color: '#92400e', border: '#fde68a' };
  return { label: capitalize(label), bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
});
</script>

<template>
  <article class="player-body">
    <!-- 16:9 YouTube Privacy-Enhanced Embed -->
    <div class="embed-frame">
      <iframe
        v-if="embedUrl"
        :key="`${videoKey}-${playerVersion}`"
        ref="iframeRef"
        :src="embedUrl"
        :title="v.title || 'VlogWorld video player'"
        frameborder="0"
        referrerpolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowfullscreen
      ></iframe>
      <div v-else class="embed-empty">
        <p>Video embed unavailable.</p>
      </div>
    </div>

    <div v-if="resumedLabel" class="resume-banner">
      <span class="resume-text">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="1 4 1 10 7 10" />
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
        </svg>
        Resumed at <strong>{{ resumedLabel }}</strong>
      </span>
      <button type="button" class="resume-reset-btn" @click="startOverFromBeginning">
        Start over
      </button>
    </div>

    <!-- Title & Metadata -->
    <header class="video-head">
      <h1 class="video-title font-editorial">{{ v.title || 'Untitled Episode' }}</h1>

      <div class="meta-line">
        <button
          v-if="v.creator"
          type="button"
          class="meta-link creator"
          @click="filterByCreator"
        >
          {{ v.creator }}
        </button>

        <span v-if="v.creator && locationLabel" class="meta-sep" aria-hidden="true">&middot;</span>

        <button
          v-if="locationLabel"
          type="button"
          class="meta-link location"
          :disabled="!v.location?.country"
          @click="filterByCountry"
        >
          <span aria-hidden="true">{{ getFlag(v.location?.country) }}</span>
          <span>{{ locationLabel }}</span>
        </button>

        <template v-if="durationText">
          <span class="meta-sep" aria-hidden="true">&middot;</span>
          <span class="meta-plain">{{ durationText }}</span>
        </template>

        <template v-if="dateText">
          <span class="meta-sep" aria-hidden="true">&middot;</span>
          <span class="meta-plain">{{ dateText }}</span>
        </template>
      </div>
    </header>

    <!-- Action Bar -->
    <div class="action-bar">
      <div class="action-primary">
        <button
          id="btn-toggle-watch"
          type="button"
          class="vw-btn action-btn"
          :class="{ 'is-watched': isWatched }"
          :aria-pressed="isWatched"
          @click="actions.toggleWatch(v).catch(() => {})"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </svg>
          <span>{{ isWatched ? 'Watched' : 'Mark Watched' }}</span>
        </button>

        <button
          id="btn-toggle-save"
          type="button"
          class="vw-btn action-btn"
          :class="{ 'is-saved': isSaved }"
          :aria-pressed="isSaved"
          @click="actions.toggleBookmark(v).catch(() => {})"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            :fill="isSaved ? 'currentColor' : 'none'"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
          </svg>
          <span>{{ isSaved ? 'Saved' : 'Save' }}</span>
        </button>

        <button
          id="btn-share-video"
          type="button"
          class="vw-btn action-btn"
          :class="{ 'is-copied': copied }"
          @click="shareVideo"
        >
          <svg v-if="!copied" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
          </svg>
          <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{{ copied ? 'Copied!' : 'Share' }}</span>
        </button>
      </div>

      <!-- Conditional Admin Controls (only when signed into Admin session) -->
      <div v-if="store.isAdminAuthed" class="admin-actions">
        <button
          id="btn-edit-video"
          type="button"
          class="vw-btn action-btn"
          @click="emit('edit')"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
          <span>Edit</span>
        </button>
        <button
          id="btn-delete-video"
          type="button"
          class="vw-btn vw-btn-danger action-btn"
          @click="emit('delete')"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
          </svg>
          <span>Delete</span>
        </button>
      </div>
    </div>

    <!-- Auto-hidden Ride Stats Card -->
    <PlayerStatsCard :video="v" />

    <!-- Experience Tags -->
    <div v-if="experienceTags.length || difficultyBadge" class="tags-row">
      <span
        v-if="difficultyBadge"
        class="exp-chip"
        :style="{
          background: difficultyBadge.bg,
          color: difficultyBadge.color,
          borderColor: difficultyBadge.border
        }"
      >
        {{ difficultyBadge.label }}
      </span>
      <span
        v-for="tag in experienceTags"
        :key="tag.key"
        class="exp-chip"
        :style="{
          background: tag.bg,
          color: tag.color,
          borderColor: tag.border
        }"
      >
        {{ tag.label }}
      </span>
    </div>

    <!-- Description Card (plain text, safe against XSS) -->
    <section v-if="v.description" class="content-card">
      <h2 class="card-heading">About this Episode</h2>
      <p
        class="description-text"
        :class="{ clamped: isLongDescription && !descExpanded }"
      >{{ v.description }}</p>
      <button
        v-if="isLongDescription"
        type="button"
        class="toggle-more-btn"
        @click="descExpanded = !descExpanded"
      >
        {{ descExpanded ? 'Show less' : 'Show more' }}
      </button>
    </section>

    <!-- Trip Notes -->
    <section v-if="Array.isArray(v.facts) && v.facts.length" class="content-card notes-card">
      <h2 class="card-heading">Trip Notes</h2>
      <ul class="notes-list">
        <li v-for="(fact, idx) in v.facts" :key="`${idx}-${fact}`">{{ fact }}</li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.player-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.embed-frame {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-xl);
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  box-shadow: var(--shadow-sm);
}

.embed-frame iframe {
  width: 100%;
  height: 100%;
  display: block;
}

.embed-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-muted);
  font-size: 0.92rem;
}

.resume-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 9px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--accent-border, #bae6fd);
  background: var(--accent-soft, #f0f9ff);
  color: var(--accent-hover, #0369a1);
  font-size: 0.84rem;
}

.resume-text {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-variant-numeric: tabular-nums;
}

.resume-reset-btn {
  border: 1px solid var(--accent-border, #bae6fd);
  background: var(--bg-surface, #ffffff);
  color: var(--accent-hover, #0369a1);
  padding: 4px 11px;
  border-radius: var(--radius-full);
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 0.14s var(--ease), border-color 0.14s var(--ease);
}

.resume-reset-btn:hover {
  background: #e0f2fe;
  border-color: #7dd3fc;
}

/* Title & Meta */
.video-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.video-title {
  margin: 0;
  font-size: clamp(1.3rem, 2.3vw, 1.75rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.24;
  color: var(--ink);
}

.meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  font-size: 0.9rem;
  color: var(--ink-secondary);
}

.meta-link {
  background: none;
  border: none;
  padding: 2px 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: inherit;
  font-weight: 600;
  color: var(--ink-secondary);
  transition: color 0.14s var(--ease);
}

.meta-link.creator {
  color: var(--accent-hover);
}

.meta-link:not(:disabled):hover {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.meta-link:disabled {
  cursor: default;
}

.meta-plain {
  color: var(--ink-muted);
  font-weight: 500;
}

.meta-sep {
  color: var(--border-strong);
}

/* Actions */
.action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.action-primary,
.admin-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.action-btn {
  min-height: 38px;
  padding: 0 15px;
  font-size: 0.86rem;
}

.action-btn.is-watched {
  background: var(--success-soft);
  border-color: var(--success-border);
  color: var(--success);
}

.action-btn.is-saved {
  background: var(--amber-soft);
  border-color: var(--amber-border);
  color: var(--amber);
}

.action-btn.is-copied {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

/* Experience Chips */
.tags-row {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.exp-chip {
  padding: 5px 12px;
  border-radius: var(--radius-full);
  border: 1px solid transparent;
  font-size: 0.78rem;
  font-weight: 600;
  line-height: 1.2;
}

/* Content Cards */
.content-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  box-shadow: var(--shadow-xs);
}

.card-heading {
  margin: 0 0 10px;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-muted);
}

.description-text {
  margin: 0;
  font-size: 0.94rem;
  line-height: 1.68;
  color: var(--ink-secondary);
  white-space: pre-line;
  word-break: break-word;
}

.description-text.clamped {
  display: -webkit-box;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.toggle-more-btn {
  margin-top: 10px;
  padding: 0;
  background: none;
  border: none;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--accent-hover);
}

.toggle-more-btn:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.notes-card {
  background: var(--bg-subtle);
}

.notes-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.92rem;
  line-height: 1.6;
  color: var(--ink-secondary);
}
</style>