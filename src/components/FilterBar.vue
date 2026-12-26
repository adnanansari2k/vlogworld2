<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { store, actions, getters } from '../stores/vlogStore';
import { FILTER_OPTIONS } from '../utils/videoFilters';
import { useCountry } from '../assets/useCountry';

const { getFlag } = useCountry();

const tabs = [
  { id: 'All', label: 'All Videos' },
  { id: 'Series', label: 'Series' },
  { id: 'Bookmarked', label: 'Saved' },
  { id: 'History', label: 'Watched' }
];

const creators = computed(() => getters.creators.value || []);
const countries = computed(() => getters.countries.value || []);
const expCount = computed(() => getters.activeExpFilterCount.value || 0);
const showSort = computed(() => !(store.filter === 'Series' && !store.activeSeriesId));

const isTabActive = (tabId) => {
  if (tabId === 'Series') {
    return store.filter === 'Series' || Boolean(store.activeSeriesId);
  }
  return store.filter === tabId && !store.activeSeriesId;
};

const onSelectTab = (tabId) => {
  actions.setFilter(tabId);
};

const onCreatorChange = (e) => actions.setCreator(e.target.value);
const onCountryChange = (e) => actions.setCountry(e.target.value);
const onSortChange = (e) => actions.setSort(e.target.value);

const sortLabelMap = Object.fromEntries(
  FILTER_OPTIONS.SORT_OPTIONS.map((opt) => [opt.value, opt.label])
);

const activeChips = computed(() => {
  const chips = [];
  if (store.searchQuery.trim()) {
    chips.push({
      id: 'search',
      label: `Search: "${store.searchQuery.trim()}"`,
      remove: () => actions.setSearch('')
    });
  }
  if (store.selectedCreator) {
    chips.push({
      id: 'creator',
      label: store.selectedCreator,
      remove: () => actions.setCreator('')
    });
  }
  if (store.selectedCountry) {
    chips.push({
      id: 'country',
      label: `${getFlag(store.selectedCountry)} ${store.selectedCountry}`,
      remove: () => actions.setCountry('')
    });
  }
  const f = store.expFilters || {};
  if (f.season) {
    chips.push({
      id: `season-${f.season}`,
      label: `Season: ${capitalize(f.season)}`,
      remove: () => actions.setExpFilters({ ...f, season: '' })
    });
  }
  if (f.difficulty) {
    chips.push({
      id: `difficulty-${f.difficulty}`,
      label: `Difficulty: ${capitalize(f.difficulty)}`,
      remove: () => actions.setExpFilters({ ...f, difficulty: '' })
    });
  }
  (f.landscape || []).forEach((item) => {
    chips.push({
      id: `landscape-${item}`,
      label: capitalize(item),
      remove: () =>
        actions.setExpFilters({
          ...f,
          landscape: f.landscape.filter((x) => x !== item)
        })
    });
  });
  (f.weather || []).forEach((item) => {
    chips.push({
      id: `weather-${item}`,
      label: capitalize(item),
      remove: () =>
        actions.setExpFilters({
          ...f,
          weather: f.weather.filter((x) => x !== item)
        })
    });
  });
  if (store.sortBy && store.sortBy !== 'newest' && !(store.activeSeriesId && store.sortBy === 'order')) {
    chips.push({
      id: 'sort',
      label: `Sort: ${sortLabelMap[store.sortBy] || store.sortBy}`,
      remove: () => actions.setSort(store.activeSeriesId ? 'order' : 'newest')
    });
  }
  return chips;
});

const capitalize = (val) => {
  const s = String(val || '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

// Experience filter popover state
const expOpen = ref(false);
const expAnchor = ref(null);
const draft = reactive({
  season: '',
  difficulty: '',
  landscape: [],
  weather: []
});

const syncDraftFromStore = () => {
  const f = store.expFilters || {};
  draft.season = f.season || '';
  draft.difficulty = f.difficulty || '';
  draft.landscape = Array.isArray(f.landscape) ? [...f.landscape] : [];
  draft.weather = Array.isArray(f.weather) ? [...f.weather] : [];
};

const toggleExp = () => {
  if (!expOpen.value) {
    syncDraftFromStore();
    expOpen.value = true;
  } else {
    expOpen.value = false;
  }
};

const closeExp = () => {
  expOpen.value = false;
};

const toggleMulti = (arr, val) => {
  const idx = arr.indexOf(val);
  if (idx === -1) arr.push(val);
  else arr.splice(idx, 1);
};

const resetDraft = () => {
  draft.season = '';
  draft.difficulty = '';
  draft.landscape = [];
  draft.weather = [];
};

const applyExp = () => {
  actions.setExpFilters({
    season: draft.season,
    difficulty: draft.difficulty,
    landscape: [...draft.landscape],
    weather: [...draft.weather]
  });
  expOpen.value = false;
};

const onDocumentClick = (e) => {
  if (!expOpen.value) return;
  if (expAnchor.value && !expAnchor.value.contains(e.target)) {
    expOpen.value = false;
  }
};

const onKeydown = (e) => {
  if (e.key === 'Escape' && expOpen.value) {
    expOpen.value = false;
  }
};

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <section class="filter-bar" aria-label="Browse and filter videos">
    <div class="container filter-inner">
      <div class="filter-row">
        <!-- Navigation Tabs -->
        <nav class="tabs-group" aria-label="Video collections">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            type="button"
            class="tab-pill"
            :class="{ active: isTabActive(tab.id) }"
            :aria-pressed="isTabActive(tab.id)"
            @click="onSelectTab(tab.id)"
          >
            {{ tab.label }}
          </button>
        </nav>

        <!-- Dropdowns & Experience Filter -->
        <div class="controls-group">
          <label v-if="creators.length" class="select-wrap">
            <span class="sr-only">Filter by creator</span>
            <select
              id="filter-creator"
              class="filter-select"
              :class="{ active: Boolean(store.selectedCreator) }"
              :value="store.selectedCreator"
              aria-label="Filter by creator"
              @change="onCreatorChange"
            >
              <option value="">All Creators</option>
              <option v-for="c in creators" :key="c" :value="c">{{ c }}</option>
            </select>
            <svg class="select-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </label>

          <label v-if="countries.length" class="select-wrap">
            <span class="sr-only">Filter by country</span>
            <select
              id="filter-country"
              class="filter-select"
              :class="{ active: Boolean(store.selectedCountry) }"
              :value="store.selectedCountry"
              aria-label="Filter by country"
              @change="onCountryChange"
            >
              <option value="">All Countries</option>
              <option v-for="country in countries" :key="country" :value="country">
                {{ getFlag(country) }} {{ country }}
              </option>
            </select>
            <svg class="select-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </label>

          <label v-if="showSort" class="select-wrap">
            <span class="sr-only">Sort videos</span>
            <select
              id="filter-sort"
              class="filter-select"
              :value="store.sortBy"
              aria-label="Sort videos"
              @change="onSortChange"
            >
              <option v-for="opt in FILTER_OPTIONS.SORT_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </select>
            <svg class="select-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </label>

          <!-- Experience Filter Popover Trigger -->
          <div ref="expAnchor" class="exp-anchor">
            <button
              id="btn-exp-filters"
              type="button"
              class="exp-trigger"
              :class="{ active: expCount > 0 || expOpen }"
              :aria-expanded="expOpen"
              aria-haspopup="dialog"
              @click.stop="toggleExp"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="4" y1="21" x2="4" y2="14" />
                <line x1="4" y1="10" x2="4" y2="3" />
                <line x1="12" y1="21" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12" y2="3" />
                <line x1="20" y1="21" x2="20" y2="16" />
                <line x1="20" y1="12" x2="20" y2="3" />
                <line x1="1" y1="14" x2="7" y2="14" />
                <line x1="9" y1="8" x2="15" y2="8" />
                <line x1="17" y1="16" x2="23" y2="16" />
              </svg>
              <span>Filters</span>
              <span v-if="expCount > 0" class="exp-badge">{{ expCount }}</span>
            </button>

            <Transition name="vw-dialog">
              <div
                v-if="expOpen"
                class="exp-popover"
                role="dialog"
                aria-modal="false"
                aria-label="Filter by ride experience"
              >
                <div class="pop-header">
                  <span class="pop-title">Ride Experience</span>
                  <button type="button" class="pop-close" aria-label="Close filters" @click="closeExp">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>

                <div class="pop-section">
                  <div class="pop-label">Season</div>
                  <div class="pop-chips">
                    <button
                      v-for="s in FILTER_OPTIONS.SEASONS"
                      :key="s"
                      type="button"
                      class="pop-chip"
                      :class="{ selected: draft.season === s.toLowerCase() }"
                      :aria-pressed="draft.season === s.toLowerCase()"
                      @click="draft.season = draft.season === s.toLowerCase() ? '' : s.toLowerCase()"
                    >
                      {{ s }}
                    </button>
                  </div>
                </div>

                <div class="pop-section">
                  <div class="pop-label">Difficulty</div>
                  <div class="pop-chips">
                    <button
                      v-for="d in FILTER_OPTIONS.DIFFICULTY"
                      :key="d"
                      type="button"
                      class="pop-chip"
                      :class="{ selected: draft.difficulty === d.toLowerCase() }"
                      :aria-pressed="draft.difficulty === d.toLowerCase()"
                      @click="draft.difficulty = draft.difficulty === d.toLowerCase() ? '' : d.toLowerCase()"
                    >
                      {{ d }}
                    </button>
                  </div>
                </div>

                <div class="pop-section">
                  <div class="pop-label">Landscape <span class="pop-hint">any</span></div>
                  <div class="pop-chips">
                    <button
                      v-for="l in FILTER_OPTIONS.LANDSCAPE"
                      :key="l"
                      type="button"
                      class="pop-chip"
                      :class="{ selected: draft.landscape.includes(l.toLowerCase()) }"
                      :aria-pressed="draft.landscape.includes(l.toLowerCase())"
                      @click="toggleMulti(draft.landscape, l.toLowerCase())"
                    >
                      {{ l }}
                    </button>
                  </div>
                </div>

                <div class="pop-section">
                  <div class="pop-label">Weather <span class="pop-hint">any</span></div>
                  <div class="pop-chips">
                    <button
                      v-for="w in FILTER_OPTIONS.WEATHER"
                      :key="w"
                      type="button"
                      class="pop-chip"
                      :class="{ selected: draft.weather.includes(w.toLowerCase()) }"
                      :aria-pressed="draft.weather.includes(w.toLowerCase())"
                      @click="toggleMulti(draft.weather, w.toLowerCase())"
                    >
                      {{ w }}
                    </button>
                  </div>
                </div>

                <div class="pop-footer">
                  <button type="button" class="vw-btn pop-btn-reset" @click="resetDraft">Reset</button>
                  <button type="button" class="vw-btn vw-btn-primary pop-btn-apply" @click="applyExp">
                    Apply Filters
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>

      <!-- Active Filter Chips -->
      <div v-if="activeChips.length" class="active-chips-row">
        <span class="chips-label">Active:</span>
        <div class="active-chips-list">
          <button
            v-for="chip in activeChips"
            :key="chip.id"
            type="button"
            class="active-chip"
            :aria-label="`Remove ${chip.label}`"
            @click="chip.remove()"
          >
            <span>{{ chip.label }}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
          <button
            type="button"
            class="clear-all-btn"
            @click="actions.resetAllFilters()"
          >
            Clear all
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.filter-bar {
  border-bottom: 1px solid var(--border);
  background: var(--bg-canvas);
  position: relative;
  z-index: 120;
}

.filter-inner {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-block: 14px;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
}

.tabs-group {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 1px;
}

.tabs-group::-webkit-scrollbar {
  display: none;
}

.tab-pill {
  height: 36px;
  padding: 0 15px;
  border-radius: var(--radius-full);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 0.88rem;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 0.16s var(--ease), border-color 0.16s var(--ease),
    color 0.16s var(--ease);
}

.tab-pill:hover {
  background: var(--bg-subtle);
  color: var(--ink);
}

.tab-pill.active {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.controls-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.filter-select {
  appearance: none;
  -webkit-appearance: none;
  height: 36px;
  padding: 0 32px 0 13px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  max-width: 190px;
  text-overflow: ellipsis;
  box-shadow: var(--shadow-xs);
  transition: border-color 0.16s var(--ease), background-color 0.16s var(--ease),
    color 0.16s var(--ease);
}

.filter-select:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}

.filter-select.active {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.select-chevron {
  position: absolute;
  right: 11px;
  color: var(--ink-muted);
  pointer-events: none;
}

.filter-select.active + .select-chevron {
  color: var(--accent-hover);
}

/* Experience Filter Popover */
.exp-anchor {
  position: relative;
}

.exp-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 0.84rem;
  font-weight: 600;
  box-shadow: var(--shadow-xs);
  white-space: nowrap;
  transition: border-color 0.16s var(--ease), background-color 0.16s var(--ease),
    color 0.16s var(--ease);
}

.exp-trigger:hover {
  border-color: var(--border-strong);
  color: var(--ink);
}

.exp-trigger.active {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.exp-badge {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  background: var(--accent);
  color: #ffffff;
  font-size: 0.72rem;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.exp-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: 320px;
  max-width: calc(100vw - 32px);
  padding: 18px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  box-shadow: var(--shadow-lg);
  display: flex;
  flex-direction: column;
  gap: 16px;
  z-index: 300;
}

.pop-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pop-title {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--ink);
}

.pop-close {
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s var(--ease), color 0.15s var(--ease);
}

.pop-close:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.pop-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pop-label {
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}

.pop-hint {
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
  color: var(--ink-muted);
  opacity: 0.8;
}

.pop-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pop-chip {
  padding: 6px 12px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 0.8rem;
  font-weight: 600;
  transition: background-color 0.14s var(--ease), border-color 0.14s var(--ease),
    color 0.14s var(--ease);
}

.pop-chip:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.pop-chip.selected {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.pop-footer {
  display: flex;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

.pop-btn-reset {
  flex: 1;
  min-height: 36px;
  font-size: 0.84rem;
}

.pop-btn-apply {
  flex: 1.7;
  min-height: 36px;
  font-size: 0.84rem;
}

/* Active Chips Row */
.active-chips-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 2px;
}

.chips-label {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--ink-muted);
}

.active-chips-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.active-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: var(--radius-full);
  border: 1px solid var(--accent-border);
  background: var(--accent-soft);
  color: var(--accent-hover);
  font-size: 0.78rem;
  font-weight: 600;
  transition: background-color 0.14s var(--ease);
}

.active-chip:hover {
  background: #cdeafd;
}

.clear-all-btn {
  background: none;
  border: none;
  padding: 4px 8px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--ink-muted);
  text-decoration: underline;
  text-underline-offset: 2px;
  transition: color 0.14s var(--ease);
}

.clear-all-btn:hover {
  color: var(--ink);
}

@media (max-width: 639px) {
  .filter-inner {
    padding-block: 10px 12px;
  }

  .filter-row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .controls-group {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    overflow: visible;
  }

  .select-wrap,
  .exp-anchor {
    width: 100%;
    min-width: 0;
  }

  .filter-select,
  .exp-btn {
    width: 100%;
    justify-content: center;
  }

  .exp-popover {
    position: fixed;
    left: 16px;
    right: 16px;
    top: auto;
    bottom: 16px;
    width: auto;
    max-width: none;
    max-height: 82vh;
    overflow-y: auto;
    z-index: 600;
  }
}
</style>