<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { store, getters, actions } from '../stores/vlogStore';
import {
  FILTER_OPTIONS,
  getThumbnailUrls,
  formatDuration,
  formatSeriesTitle
} from '../utils/videoFilters';
import PlayerBody from './PlayerBody.vue';

const currentVideo = computed(() => store.currentVideo);
const currentKey = computed(() => currentVideo.value?.youtube_id || currentVideo.value?.id || '');

const isSeries = computed(() => Boolean(currentVideo.value?.series_id));
const seriesTitle = computed(() => {
  const sid = currentVideo.value?.series_id;
  if (!sid) return '';
  return currentVideo.value?.series_info?.name || formatSeriesTitle(sid, store.videos);
});

const seriesEpisodes = computed(() => {
  const cur = currentVideo.value;
  if (!cur?.series_id) return [];
  const upNext = getters.upNextVideos.value || [];
  const combined = [cur, ...upNext];
  const seen = new Set();
  return combined
    .filter((item) => {
      const k = item?.youtube_id || item?.id;
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return item.series_id === cur.series_id;
    })
    .sort((a, b) => {
      const oa = Number(a.series_info?.order) || 9999;
      const ob = Number(b.series_info?.order) || 9999;
      return oa - ob;
    });
});

const sidebarList = computed(() => {
  if (isSeries.value) return seriesEpisodes.value;
  return getters.upNextVideos.value || [];
});

const seriesWatchedCount = computed(() =>
  seriesEpisodes.value.filter((ep) => actions.isWatched(ep)).length
);

const currentEpNumber = computed(() => {
  const order = Number(currentVideo.value?.series_info?.order);
  if (Number.isFinite(order) && order > 0) return order;
  const idx = seriesEpisodes.value.findIndex((ep) => (ep.youtube_id || ep.id) === currentKey.value);
  return idx >= 0 ? idx + 1 : 0;
});

const seriesProgressPct = computed(() => {
  const total = seriesEpisodes.value.length;
  if (!total) return 0;
  return Math.min(100, Math.round((seriesWatchedCount.value / total) * 100));
});

const goBack = () => {
  if (isSeries.value && store.activeSeriesId) {
    actions.closeVideo();
    return;
  }
  if (isSeries.value) {
    actions.setSeries(currentVideo.value.series_id);
    return;
  }
  actions.closeVideo();
};

const goAllVideos = () => {
  actions.setFilter('All');
};

const onSidebarClick = (e, ep) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  actions.setVideo(ep);
};

// Thumbnail fallbacks for sidebar items
const thumbSteps = reactive({});
const thumbFailed = reactive({});

const getEpKey = (ep) => ep?.youtube_id || ep?.id || '';
const getThumbUrls = (ep) => {
  const urls = getThumbnailUrls(ep?.youtube_id);
  return [urls.primary, urls.fallback, urls.legacy].filter(Boolean);
};
const getCurrentThumb = (ep) => {
  const k = getEpKey(ep);
  const urls = getThumbUrls(ep);
  return urls[thumbSteps[k] || 0] || '';
};
const advanceThumb = (ep) => {
  const k = getEpKey(ep);
  const urls = getThumbUrls(ep);
  const step = thumbSteps[k] || 0;
  if (step + 1 < urls.length) thumbSteps[k] = step + 1;
  else thumbFailed[k] = true;
};
const onThumbLoad = (e, ep) => {
  if (e?.target && e.target.naturalWidth > 0 && e.target.naturalWidth <= 120) {
    advanceThumb(ep);
  }
};

// ── Unified Session-Gated Inline Edit & Delete (NO hardcoded passwords, NO coordinate inputs) ──
const editModalOpen = ref(false);
const confirmDeleteOpen = ref(false);
const isSaving = ref(false);
const isDeleting = ref(false);
const editError = ref('');
const deleteError = ref('');

const editForm = reactive({
  title: '',
  creator: '',
  city: '',
  country: '',
  duration_min: '',
  date_added: '',
  series_id: '',
  series_name: '',
  series_order: '',
  distance_km: '',
  elevation_max: '',
  season: '',
  difficulty_score: '',
  landscape: [],
  weather: [],
  extra_landscape: [],
  extra_weather: [],
  description: '',
  facts_text: ''
});

const knownLandscapes = new Set(FILTER_OPTIONS.LANDSCAPE.map((x) => x.toLowerCase()));
const knownWeather = new Set(FILTER_OPTIONS.WEATHER.map((x) => x.toLowerCase()));

const openEdit = () => {
  if (!store.isAdminAuthed || !currentVideo.value) return;
  const v = currentVideo.value;
  const exp = v.experience || {};
  const rawLand = Array.isArray(exp.landscape) ? exp.landscape.map((x) => String(x).toLowerCase()) : [];
  const rawWeath = Array.isArray(exp.weather) ? exp.weather.map((x) => String(x).toLowerCase()) : [];

  editForm.title = v.title || '';
  editForm.creator = v.creator || '';
  editForm.city = v.location?.city || '';
  editForm.country = v.location?.country || '';
  editForm.duration_min = v.duration_min ?? '';
  editForm.date_added = typeof v.date_added === 'string' ? v.date_added.slice(0, 10) : '';
  editForm.series_id = v.series_id || '';
  editForm.series_name = v.series_info?.name || '';
  editForm.series_order = v.series_info?.order ?? '';
  editForm.distance_km = v.distance_km ?? '';
  editForm.elevation_max = v.elevation?.max_m ?? '';
  editForm.season = exp.season ? String(exp.season).toLowerCase() : '';
  editForm.difficulty_score = exp.difficulty_score ?? '';
  editForm.landscape = rawLand.filter((x) => knownLandscapes.has(x));
  editForm.extra_landscape = rawLand.filter((x) => !knownLandscapes.has(x));
  editForm.weather = rawWeath.filter((x) => knownWeather.has(x));
  editForm.extra_weather = rawWeath.filter((x) => !knownWeather.has(x));
  editForm.description = v.description || '';
  editForm.facts_text = Array.isArray(v.facts) ? v.facts.join('\n') : '';
  editError.value = '';
  editModalOpen.value = true;
};

const toggleTag = (arr, value) => {
  const idx = arr.indexOf(value);
  if (idx === -1) arr.push(value);
  else arr.splice(idx, 1);
};

const saveEdit = async () => {
  if (!store.isAdminAuthed || !currentVideo.value?.id) return;
  if (!editForm.title.trim()) {
    editError.value = 'Title is required.';
    return;
  }

  isSaving.value = true;
  editError.value = '';
  try {
    const v = currentVideo.value;
    const toNumOrZero = (val) => {
      if (val === '' || val === null || val === undefined) return 0;
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    };

    const payload = {
      title: editForm.title.trim(),
      creator: editForm.creator.trim(),
      location: {
        ...(v.location || {}),
        city: editForm.city.trim(),
        country: editForm.country.trim()
      },
      duration_min: toNumOrZero(editForm.duration_min),
      series_id: editForm.series_id.trim(),
      distance_km: toNumOrZero(editForm.distance_km),
      elevation: {
        ...(v.elevation || {}),
        max_m: toNumOrZero(editForm.elevation_max)
      },
      description: editForm.description.trim(),
      facts: editForm.facts_text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      experience: {
        ...(v.experience || {}),
        season: editForm.season || '',
        difficulty_score:
          editForm.difficulty_score === '' || editForm.difficulty_score === null || Number(editForm.difficulty_score) <= 0
            ? null
            : Math.min(10, Math.max(1, Math.round(Number(editForm.difficulty_score)))),
        landscape: [...new Set([...editForm.landscape, ...editForm.extra_landscape])],
        weather: [...new Set([...editForm.weather, ...editForm.extra_weather])]
      }
    };

    if (editForm.date_added.trim()) {
      payload.date_added = editForm.date_added.trim();
    }

    if (editForm.series_id.trim() || editForm.series_name.trim() || editForm.series_order !== '') {
      payload.series_info = {
        ...(v.series_info || {}),
        name: editForm.series_name.trim(),
        order: toNumOrZero(editForm.series_order)
      };
    } else {
      payload.series_info = null;
    }

    await actions.updateVideo(v.id, payload);
    editModalOpen.value = false;
  } catch (err) {
    editError.value = err?.message || 'Failed to save changes.';
  } finally {
    isSaving.value = false;
  }
};

const confirmDelete = async () => {
  if (!store.isAdminAuthed || !currentVideo.value?.id) return;
  isDeleting.value = true;
  deleteError.value = '';
  try {
    await actions.deleteVideo(currentVideo.value.id);
    confirmDeleteOpen.value = false;
  } catch (err) {
    deleteError.value = err?.message || 'Failed to delete video.';
  } finally {
    isDeleting.value = false;
  }
};

watch(currentKey, () => {
  editModalOpen.value = false;
  confirmDeleteOpen.value = false;
  editError.value = '';
  deleteError.value = '';
});

const onKeydown = (e) => {
  if (e.key !== 'Escape') return;
  if (confirmDeleteOpen.value) {
    confirmDeleteOpen.value = false;
  } else if (editModalOpen.value) {
    editModalOpen.value = false;
  }
};

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <section v-if="currentVideo" class="container watch-page">
    <!-- Breadcrumb Bar -->
    <nav class="breadcrumb-bar" aria-label="Breadcrumb">
      <button type="button" class="crumb-btn primary" @click="goBack">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span>{{ isSeries ? `Back to ${seriesTitle}` : 'Back to videos' }}</span>
      </button>

      <button v-if="isSeries" type="button" class="crumb-btn secondary" @click="goAllVideos">
        All Videos
      </button>
    </nav>

    <!-- 2-Column Watch Layout -->
    <div class="watch-layout">
      <!-- Main Column -->
      <div class="watch-main">
        <PlayerBody
          :video="currentVideo"
          @edit="openEdit"
          @delete="() => { deleteError = ''; confirmDeleteOpen = true; }"
        />
      </div>

      <!-- Up Next / Series Playlist Sidebar -->
      <aside class="watch-sidebar" :aria-label="isSeries ? 'Series playlist' : 'Up next videos'">
        <div class="sidebar-card">
          <div class="sidebar-header">
            <div class="sidebar-header-top">
              <h2 class="sidebar-title">
                {{ isSeries ? 'Series Playlist' : 'Up Next' }}
              </h2>
              <span v-if="isSeries && seriesEpisodes.length" class="sidebar-count">
                {{ seriesWatchedCount }} / {{ seriesEpisodes.length }}
              </span>
            </div>

            <template v-if="isSeries && seriesEpisodes.length">
              <p class="sidebar-sub">
                {{ seriesTitle }}
                <span v-if="currentEpNumber"> &middot; Ep {{ currentEpNumber }} of {{ seriesEpisodes.length }}</span>
              </p>
              <div
                class="sidebar-progress-track"
                role="progressbar"
                :aria-valuenow="seriesProgressPct"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div class="sidebar-progress-fill" :style="{ width: seriesProgressPct + '%' }"></div>
              </div>
            </template>
          </div>

          <div v-if="sidebarList.length" class="sidebar-list">
            <a
              v-for="ep in sidebarList"
              :key="getEpKey(ep)"
              :href="`?v=${encodeURIComponent(getEpKey(ep))}`"
              class="sidebar-item"
              :class="{ active: getEpKey(ep) === currentKey }"
              :aria-current="getEpKey(ep) === currentKey ? 'true' : undefined"
              @click="onSidebarClick($event, ep)"
            >
              <div class="ep-thumb">
                <img
                  v-if="getCurrentThumb(ep) && !thumbFailed[getEpKey(ep)]"
                  :src="getCurrentThumb(ep)"
                  :alt="ep.title || 'Episode thumbnail'"
                  loading="lazy"
                  decoding="async"
                  @error="advanceThumb(ep)"
                  @load="onThumbLoad($event, ep)"
                />
                <div v-else class="ep-thumb-empty" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <polygon points="5 3 19 12 5 21 5 3" />
                  </svg>
                </div>
                <span v-if="formatDuration(ep.duration_min)" class="ep-duration">
                  {{ formatDuration(ep.duration_min) }}
                </span>
              </div>

              <div class="ep-info">
                <div class="ep-title">{{ ep.title || 'Untitled Episode' }}</div>
                <div class="ep-meta">
                  <span v-if="isSeries && ep.series_info?.order" class="ep-num">
                    Ep {{ ep.series_info.order }}
                  </span>
                  <span v-else-if="ep.creator" class="ep-creator">{{ ep.creator }}</span>
                  <span v-if="actions.isWatched(ep)" class="ep-watched" title="Watched">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    Watched
                  </span>
                </div>
              </div>
            </a>
          </div>

          <p v-else class="sidebar-empty">No more episodes to show.</p>
        </div>
      </aside>
    </div>

    <!-- Edit Episode Modal (Light Theme, NO coordinate fields) -->
    <Teleport to="body">
      <Transition name="vw-fade">
        <div
          v-if="editModalOpen"
          class="modal-backdrop"
          @click.self="editModalOpen = false"
        >
          <div class="modal-card edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-modal-title">
            <div class="modal-head">
              <h2 id="edit-modal-title" class="modal-title font-editorial">Edit Episode</h2>
              <button type="button" class="modal-close" aria-label="Close edit dialog" @click="editModalOpen = false">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form class="edit-form" @submit.prevent="saveEdit">
              <div v-if="editError" class="form-error" role="alert">{{ editError }}</div>

              <label class="field">
                <span class="field-label">Title *</span>
                <input v-model="editForm.title" type="text" required placeholder="Episode title" />
              </label>

              <div class="field-grid two">
                <label class="field">
                  <span class="field-label">Creator</span>
                  <input v-model="editForm.creator" type="text" placeholder="Channel / Creator" />
                </label>
                <label class="field">
                  <span class="field-label">Date Added</span>
                  <input v-model="editForm.date_added" type="date" />
                </label>
              </div>

              <div class="field-grid two">
                <label class="field">
                  <span class="field-label">City</span>
                  <input v-model="editForm.city" type="text" placeholder="e.g. Osh" />
                </label>
                <label class="field">
                  <span class="field-label">Country</span>
                  <input v-model="editForm.country" type="text" placeholder="e.g. Kyrgyzstan" />
                </label>
              </div>

              <div class="field-grid three">
                <label class="field">
                  <span class="field-label">Series Slug</span>
                  <input v-model="editForm.series_id" type="text" placeholder="pamir_highway" />
                </label>
                <label class="field">
                  <span class="field-label">Series Name</span>
                  <input v-model="editForm.series_name" type="text" placeholder="Pamir Highway" />
                </label>
                <label class="field">
                  <span class="field-label">Episode #</span>
                  <input v-model="editForm.series_order" type="number" min="0" placeholder="1" />
                </label>
              </div>

              <div class="field-grid three">
                <label class="field">
                  <span class="field-label">Duration (min)</span>
                  <input v-model="editForm.duration_min" type="number" min="0" placeholder="24" />
                </label>
                <label class="field">
                  <span class="field-label">Distance (km)</span>
                  <input v-model="editForm.distance_km" type="number" min="0" placeholder="180" />
                </label>
                <label class="field">
                  <span class="field-label">Max Elev (m)</span>
                  <input v-model="editForm.elevation_max" type="number" min="0" placeholder="4655" />
                </label>
              </div>

              <div class="field-grid two">
                <label class="field">
                  <span class="field-label">Season</span>
                  <select v-model="editForm.season">
                    <option value="">Not specified</option>
                    <option v-for="s in FILTER_OPTIONS.SEASONS" :key="s" :value="s.toLowerCase()">
                      {{ s }}
                    </option>
                  </select>
                </label>
                <label class="field">
                  <span class="field-label">Difficulty (1–10)</span>
                  <input v-model="editForm.difficulty_score" type="number" min="1" max="10" placeholder="5" />
                </label>
              </div>

              <div class="field">
                <span class="field-label">Landscape</span>
                <div class="chip-grid">
                  <button
                    v-for="l in FILTER_OPTIONS.LANDSCAPE"
                    :key="l"
                    type="button"
                    class="edit-chip"
                    :class="{ selected: editForm.landscape.includes(l.toLowerCase()) }"
                    @click="toggleTag(editForm.landscape, l.toLowerCase())"
                  >
                    {{ l }}
                  </button>
                </div>
              </div>

              <div class="field">
                <span class="field-label">Weather</span>
                <div class="chip-grid">
                  <button
                    v-for="w in FILTER_OPTIONS.WEATHER"
                    :key="w"
                    type="button"
                    class="edit-chip"
                    :class="{ selected: editForm.weather.includes(w.toLowerCase()) }"
                    @click="toggleTag(editForm.weather, w.toLowerCase())"
                  >
                    {{ w }}
                  </button>
                </div>
              </div>

              <label class="field">
                <span class="field-label">Description</span>
                <textarea v-model="editForm.description" rows="4" placeholder="Episode summary..."></textarea>
              </label>

              <label class="field">
                <span class="field-label">Trip Notes (one per line)</span>
                <textarea v-model="editForm.facts_text" rows="3" placeholder="Border crossing tip&#10;Fuel station note"></textarea>
              </label>

              <div class="modal-actions">
                <button type="button" class="vw-btn" :disabled="isSaving" @click="editModalOpen = false">
                  Cancel
                </button>
                <button type="submit" class="vw-btn vw-btn-primary" :disabled="isSaving">
                  {{ isSaving ? 'Saving...' : 'Save Changes' }}
                </button>
              </div>
            </form>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Delete Confirmation Modal -->
    <Teleport to="body">
      <Transition name="vw-fade">
        <div
          v-if="confirmDeleteOpen"
          class="modal-backdrop"
          @click.self="confirmDeleteOpen = false"
        >
          <div class="modal-card confirm-modal" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title">
            <h2 id="delete-modal-title" class="modal-title font-editorial">Delete Episode?</h2>
            <p class="confirm-text">
              This will permanently remove <strong>{{ currentVideo.title }}</strong> from VlogWorld.
            </p>
            <div v-if="deleteError" class="form-error" role="alert">{{ deleteError }}</div>
            <div class="modal-actions">
              <button type="button" class="vw-btn" :disabled="isDeleting" @click="confirmDeleteOpen = false">
                Cancel
              </button>
              <button type="button" class="vw-btn vw-btn-danger" :disabled="isDeleting" @click="confirmDelete">
                {{ isDeleting ? 'Deleting...' : 'Delete Permanently' }}
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.watch-page {
  padding-block: 18px 56px;
}

.breadcrumb-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 18px;
}

.crumb-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 13px 0 9px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 0.84rem;
  font-weight: 600;
  transition: background-color 0.15s var(--ease), border-color 0.15s var(--ease),
    color 0.15s var(--ease);
}

.crumb-btn.secondary {
  padding-left: 13px;
  background: transparent;
  border-color: transparent;
  color: var(--ink-muted);
}

.crumb-btn:hover {
  background: var(--bg-subtle);
  border-color: var(--border-strong);
  color: var(--ink);
}

/* 2-Column Watch Layout */
.watch-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

@media (min-width: 1024px) {
  .watch-layout {
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 28px;
  }

  .watch-sidebar {
    position: sticky;
    top: calc(var(--header-height) + 18px);
  }
}

.watch-main {
  min-width: 0;
}

/* Sidebar */
.sidebar-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
}

.sidebar-header {
  padding: 16px 18px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-canvas);
}

.sidebar-header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-title {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--ink);
}

.sidebar-count {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--accent-hover);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-variant-numeric: tabular-nums;
}

.sidebar-sub {
  margin: 5px 0 10px;
  font-size: 0.8rem;
  color: var(--ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sidebar-progress-track {
  height: 5px;
  border-radius: var(--radius-full);
  background: var(--bg-hover);
  overflow: hidden;
}

.sidebar-progress-fill {
  height: 100%;
  border-radius: var(--radius-full);
  background: var(--accent);
  transition: width 0.35s var(--ease);
}

.sidebar-list {
  display: flex;
  flex-direction: column;
  padding: 8px;
  gap: 4px;
  max-height: 620px;
  overflow-y: auto;
}

.sidebar-item {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 8px;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  transition: background-color 0.15s var(--ease), border-color 0.15s var(--ease);
}

.sidebar-item:hover {
  background: var(--bg-subtle);
}

.sidebar-item.active {
  background: var(--accent-soft);
  border-color: var(--accent-border);
}

.ep-thumb {
  position: relative;
  width: 120px;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--bg-subtle);
  flex-shrink: 0;
}

.ep-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ep-thumb-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ink-muted);
}

.ep-duration {
  position: absolute;
  bottom: 4px;
  right: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(24, 24, 27, 0.78);
  color: #ffffff;
  font-size: 0.68rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.ep-info {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ep-title {
  font-size: 0.84rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.sidebar-item.active .ep-title {
  color: var(--accent-hover);
  font-weight: 700;
}

.ep-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  font-size: 0.74rem;
  color: var(--ink-muted);
}

.ep-num {
  font-weight: 700;
  color: var(--ink-secondary);
}

.ep-creator {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ep-watched {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--success);
  font-weight: 600;
}

.sidebar-empty {
  margin: 0;
  padding: 24px 18px;
  text-align: center;
  font-size: 0.86rem;
  color: var(--ink-muted);
}

/* Light-theme Modals */
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(24, 24, 27, 0.38);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal-card {
  width: 100%;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-lg);
  padding: 24px;
  max-height: 90vh;
  overflow-y: auto;
}

.edit-modal {
  max-width: 640px;
}

.confirm-modal {
  max-width: 420px;
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.modal-title {
  margin: 0;
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--ink);
}

.modal-close {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-close:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.field-label {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--ink-secondary);
}

.field input,
.field select,
.field textarea {
  width: 100%;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-canvas);
  color: var(--ink);
  font-size: 0.9rem;
  transition: border-color 0.15s var(--ease), box-shadow 0.15s var(--ease), background-color 0.15s var(--ease);
}

.field input:focus,
.field select:focus,
.field textarea:focus {
  outline: none;
  background: var(--bg-surface);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.field textarea {
  resize: vertical;
  line-height: 1.5;
}

.field-grid {
  display: grid;
  gap: 12px;
}

.field-grid.two {
  grid-template-columns: 1fr 1fr;
}

.field-grid.three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.edit-chip {
  padding: 5px 12px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 0.8rem;
  font-weight: 600;
}

.edit-chip.selected {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.form-error {
  padding: 10px 13px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--danger-border);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 0.85rem;
  font-weight: 600;
}

.confirm-text {
  margin: 10px 0 20px;
  font-size: 0.92rem;
  line-height: 1.55;
  color: var(--ink-secondary);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 6px;
}

@media (max-width: 639px) {
  .field-grid.two,
  .field-grid.three {
    grid-template-columns: 1fr;
  }

  .sidebar-list {
    max-height: none;
  }
}
</style>