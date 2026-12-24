<script setup>
import { ref, computed, watch } from 'vue';
import { store } from '../stores/vlogStore';
import { computeRideStats, hasMeaningfulStats, formatSeriesTitle } from '../utils/videoFilters';
import { useCountry } from '../assets/useCountry';

const props = defineProps({
  video: {
    type: Object,
    default: null
  }
});

const { getFlag } = useCountry();

const activeVideo = computed(() => props.video || store.currentVideo);
const stats = computed(() => computeRideStats(activeVideo.value, store.videos));
const hasStats = computed(() => hasMeaningfulStats(activeVideo.value, stats.value));

const seriesTitle = computed(() => {
  const sid = activeVideo.value?.series_id;
  if (!sid) return '';
  return activeVideo.value?.series_info?.name || formatSeriesTitle(sid, store.videos);
});

const fmtKm = (km) => {
  const n = Number(km) || 0;
  if (n <= 0) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k km` : `${Math.round(n)} km`;
};

const fmtElev = (m) => {
  const n = Number(m) || 0;
  if (n <= 0) return '—';
  return `${Math.round(n).toLocaleString()} m`;
};

const distancePct = computed(() => {
  const { seriesSoFarKm, seriesTotalKm } = stats.value;
  if (!seriesTotalKm) return 0;
  return Math.min(100, Math.round((seriesSoFarKm / seriesTotalKm) * 100));
});

const hasElevationProfile = computed(() => {
  const pts = stats.value.elevationPoints || [];
  return pts.length >= 2 && pts.some((p) => Number(p.elev) > 0);
});

const insightsOpen = ref(false);
watch(
  () => activeVideo.value?.youtube_id || activeVideo.value?.id,
  () => {
    insightsOpen.value = false;
  }
);

const sparkline = computed(() => {
  const pts = stats.value.elevationPoints || [];
  if (pts.length < 2) return { path: '', fill: '', dots: [], width: 320, height: 96 };
  const W = 320;
  const H = 96;
  const padX = 12;
  const padY = 14;
  const maxE = Math.max(...pts.map((p) => Number(p.elev) || 0), 1);
  const xs = pts.map((_, i) => padX + (i / (pts.length - 1)) * (W - padX * 2));
  const ys = pts.map((p) => H - padY - (((Number(p.elev) || 0) / maxE) * (H - padY * 2)));

  let d = `M ${xs[0].toFixed(1)} ${ys[0].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const cpx = ((xs[i - 1] + xs[i]) / 2).toFixed(1);
    d += ` C ${cpx} ${ys[i - 1].toFixed(1)}, ${cpx} ${ys[i].toFixed(1)}, ${xs[i].toFixed(1)} ${ys[i].toFixed(1)}`;
  }
  const fill = `${d} L ${xs[xs.length - 1].toFixed(1)} ${H} L ${xs[0].toFixed(1)} ${H} Z`;
  const dots = pts.map((p, i) => ({
    key: `${p.order}-${p.city}-${i}`,
    x: xs[i],
    y: ys[i],
    isCurrent: p.isCurrent,
    city: p.city,
    elev: Number(p.elev) || 0
  }));
  return { path: d, fill, dots, width: W, height: H };
});

const hasCollapsibleContent = computed(
  () =>
    hasElevationProfile.value ||
    stats.value.seriesTotalKm > 0 ||
    (stats.value.countries && stats.value.countries.length > 0)
);
</script>

<template>
  <section v-if="hasStats" class="stats-card" aria-label="Ride statistics">
    <div class="stats-header">
      <span class="stats-heading">Ride Stats</span>
      <span v-if="seriesTitle" class="series-pill">{{ seriesTitle }}</span>
    </div>

    <div class="stats-grid">
      <div v-if="stats.episodeKm > 0 || stats.seriesCount > 0" class="stat-cell">
        <span class="stat-value">{{ fmtKm(stats.episodeKm) }}</span>
        <span class="stat-label">Episode Distance</span>
      </div>

      <div v-if="stats.seriesCount > 0" class="stat-cell bordered">
        <span class="stat-value">{{ fmtKm(stats.seriesSoFarKm) }}</span>
        <span class="stat-label">Series So Far</span>
      </div>

      <div
        v-if="stats.maxElevation > 0 || stats.seriesCount > 0"
        class="stat-cell"
        :class="{ bordered: stats.episodeKm > 0 || stats.seriesCount > 0 }"
      >
        <span class="stat-value">{{ fmtElev(stats.maxElevation) }}</span>
        <span class="stat-label">Highest Point</span>
      </div>
    </div>

    <!-- Episode progress bar -->
    <div v-if="stats.seriesCount > 0 && stats.episodeOrder > 0" class="ep-progress">
      <div class="ep-progress-meta">
        <span>Episode {{ stats.episodeOrder }} of {{ stats.seriesCount }}</span>
        <strong>{{ stats.progressPct }}%</strong>
      </div>
      <div
        class="progress-track"
        role="progressbar"
        :aria-valuenow="stats.progressPct"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="progress-fill" :style="{ width: stats.progressPct + '%' }"></div>
      </div>
    </div>

    <!-- Collapsible Series Elevation & Progress -->
    <template v-if="hasCollapsibleContent">
      <button
        type="button"
        class="insights-toggle"
        :aria-expanded="insightsOpen"
        @click="insightsOpen = !insightsOpen"
      >
        <span>Series Elevation &amp; Progress</span>
        <svg
          class="toggle-chevron"
          :class="{ open: insightsOpen }"
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      <div v-if="insightsOpen" class="insights-body">
        <div v-if="hasElevationProfile" class="insight-section">
          <div class="insight-header">
            <span class="insight-label">Elevation Profile</span>
            <span v-if="stats.maxElevation > 0" class="peak-badge">
              Peak {{ fmtElev(stats.maxElevation) }}
            </span>
          </div>
          <div class="sparkline-box">
            <div class="sparkline-canvas" :style="{ height: sparkline.height + 'px' }">
              <svg
                class="sparkline-svg"
                :viewBox="`0 0 ${sparkline.width} ${sparkline.height}`"
                width="100%"
                :height="sparkline.height"
                preserveAspectRatio="none"
                role="img"
                aria-label="Series elevation profile chart"
              >
                <defs>
                  <linearGradient id="vwElevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#0284c7" stop-opacity="0.18" />
                    <stop offset="100%" stop-color="#0284c7" stop-opacity="0.01" />
                  </linearGradient>
                </defs>
                <path :d="sparkline.fill" fill="url(#vwElevGrad)" />
                <path
                  :d="sparkline.path"
                  fill="none"
                  stroke="#0284c7"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              <span
                v-for="dot in sparkline.dots"
                :key="dot.key"
                class="sparkline-dot"
                :class="{ current: dot.isCurrent }"
                :style="{
                  left: (dot.x / sparkline.width) * 100 + '%',
                  top: (dot.y / sparkline.height) * 100 + '%'
                }"
                :title="dot.city || dot.elev ? `${dot.city}${dot.elev ? ` (${dot.elev} m)` : ''}` : undefined"
              ></span>
            </div>
          </div>
        </div>

        <div v-if="stats.seriesTotalKm > 0" class="insight-section">
          <div class="insight-header">
            <span class="insight-label">{{ seriesTitle || 'Series' }} Distance</span>
            <span class="dist-summary">
              <strong>{{ fmtKm(stats.seriesSoFarKm) }}</strong> of {{ fmtKm(stats.seriesTotalKm) }}
            </span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: distancePct + '%' }"></div>
          </div>
          <span class="insight-caption">{{ distancePct }}% of total series distance covered</span>
        </div>

        <div v-if="stats.countries.length" class="insight-section">
          <span class="insight-label">Countries Covered</span>
          <div class="country-chips">
            <span v-for="c in stats.countries" :key="c" class="country-chip">
              <span aria-hidden="true">{{ getFlag(c) }}</span>
              <span>{{ c }}</span>
            </span>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.stats-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
  box-shadow: var(--shadow-xs);
}

.stats-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 18px 0;
}

.stats-heading {
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-muted);
}

.series-pill {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--accent-hover);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  padding: 2px 9px;
  border-radius: var(--radius-full);
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  padding: 14px 18px 16px;
  gap: 12px 0;
}

.stat-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding-inline: 10px;
}

.stat-cell.bordered {
  border-left: 1px solid var(--border);
}

.stat-value {
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.stat-label {
  font-size: 0.72rem;
  font-weight: 500;
  color: var(--ink-muted);
  margin-top: 3px;
}

.ep-progress {
  padding: 0 18px 16px;
}

.ep-progress-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--ink-muted);
  margin-bottom: 6px;
}

.ep-progress-meta strong {
  color: var(--accent-hover);
  font-weight: 700;
}

.progress-track {
  height: 6px;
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

.insights-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 18px;
  border: none;
  border-top: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: 0.82rem;
  font-weight: 600;
  transition: background-color 0.15s var(--ease), color 0.15s var(--ease);
}

.insights-toggle:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.toggle-chevron {
  color: var(--ink-muted);
  transition: transform 0.2s var(--ease);
}

.toggle-chevron.open {
  transform: rotate(180deg);
}

.insights-body {
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  border-top: 1px solid var(--border);
  background: var(--bg-surface);
}

.insight-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.insight-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.insight-label {
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--ink-muted);
}

.peak-badge {
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--accent-hover);
}

.sparkline-box {
  background: var(--bg-canvas);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 10px 4px;
}

.sparkline-canvas {
  position: relative;
  width: 100%;
}

.sparkline-svg {
  display: block;
  width: 100%;
}

.sparkline-dot {
  position: absolute;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ffffff;
  border: 1.6px solid #cbd5e1;
  transform: translate(-50%, -50%);
  box-sizing: border-box;
}

.sparkline-dot.current {
  width: 9px;
  height: 9px;
  background: #0284c7;
  border-color: #0284c7;
}

.dist-summary {
  font-size: 0.78rem;
  color: var(--ink-muted);
}

.dist-summary strong {
  color: var(--ink);
}

.insight-caption {
  font-size: 0.75rem;
  color: var(--ink-muted);
}

.country-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.country-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-canvas);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--ink-secondary);
}

@media (max-width: 480px) {
  .stats-grid {
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
  }

  .stat-value {
    font-size: 1.08rem;
  }
}
</style>