<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { store, getters } from '../stores/vlogStore';
import { useCountry } from "../assets/useCountry";

const { getFlag } = useCountry();
// â”€â”€ Format helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const fmtKm = (km) => {
    if (!km) return '0 km';
    return km >= 1000 ? `${(km / 1000).toFixed(1)}k km` : `${Math.round(km)} km`;
};
const fmtAnimKm = (val) => val >= 1000 ? `${(val / 1000).toFixed(1)}k` : `${val}`;

// â”€â”€ Country flags â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


// â”€â”€ Journey stats â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const journeyStats = computed(() => {
    const current = store.currentVideo;
    const allVideos = store.videos || [];
    const seriesId = current?.series_id;
    const currentOrder = current?.series_info?.order || 0;
    const seriesVideos = allVideos
        .filter(v => v.series_id === seriesId && v.series_info?.order != null)
        .sort((a, b) => a.series_info.order - b.series_info.order);

    let seriesSoFar = 0, highestElev = 0, totalSeriesDist = 0;
    const countriesSoFar = new Set();
    const elevationPoints = [];

    for (const v of seriesVideos) {
        totalSeriesDist += (v.distance_km || 0);
        if (v.series_info.order <= currentOrder) {
            seriesSoFar += (v.distance_km || 0);
            const e = v.elevation?.max_m || 0;
            if (e > highestElev) highestElev = e;
            if (v.location?.country) countriesSoFar.add(v.location.country);
        }
        elevationPoints.push({
            order: v.series_info.order,
            elev: v.elevation?.max_m || 0,
            city: v.location?.city || '',
            isCurrent: v.id === current?.id
        });
    }

    const totalEpisodes = seriesVideos.length;
    const progressPct = totalEpisodes > 0 ? Math.round((currentOrder / totalEpisodes) * 100) : 0;
    const distancePct = totalSeriesDist > 0 ? Math.round((seriesSoFar / totalSeriesDist) * 100) : 0;
    const seriesTitle = seriesId?.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || '';

    return {
        episodeDist: current?.distance_km || 0,
        seriesSoFar, highestElev, totalSeriesDist,
        progressPct, distancePct,
        totalEpisodes, currentOrder, seriesTitle,
        countries: [...countriesSoFar],
        elevationPoints
    };
});

// â”€â”€ Expandable insights â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const insightsOpen = ref(false);
const toggleInsights = () => { insightsOpen.value = !insightsOpen.value; };

// â”€â”€ Animated counters â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const animEpisodeDist = ref(0);
const animSeriesDist  = ref(0);
const animElev        = ref(0);

const animateTo = (refVal, target, duration = 900) => {
    const start = performance.now();
    const step = (now) => {
        const t = Math.min((now - start) / duration, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        refVal.value = Math.round(target * ease);
        if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
};

const runAnimation = () => {
    animEpisodeDist.value = 0; animSeriesDist.value = 0; animElev.value = 0;
    setTimeout(() => {
        animateTo(animEpisodeDist, journeyStats.value.episodeDist);
        animateTo(animSeriesDist,  journeyStats.value.seriesSoFar, 1100);
        animateTo(animElev,        journeyStats.value.highestElev, 1300);
    }, 200);
};

onMounted(runAnimation);
watch(() => store.currentVideo?.id, runAnimation);

// â”€â”€ Elevation sparkline â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const sparklinePath = computed(() => {
    const pts = journeyStats.value.elevationPoints;
    if (pts.length < 2) return { path: '', fill: '', dots: [], width: 300, height: 90 };
    const W = 300, H = 90, pad = 12;
    const maxE = Math.max(...pts.map(p => p.elev), 1);
    const xs = pts.map((_, i) => pad + (i / (pts.length - 1)) * (W - pad * 2));
    const ys = pts.map(p => H - pad - ((p.elev / maxE) * (H - pad * 2)));
    let d = `M ${xs[0]} ${ys[0]}`;
    for (let i = 1; i < pts.length; i++) {
        const cpx = (xs[i - 1] + xs[i]) / 2;
        d += ` C ${cpx} ${ys[i-1]}, ${cpx} ${ys[i]}, ${xs[i]} ${ys[i]}`;
    }
    const fill = d + ` L ${xs[xs.length-1]} ${H} L ${xs[0]} ${H} Z`;
    const dots = pts.map((p, i) => ({ x: xs[i], y: ys[i], isCurrent: p.isCurrent, city: p.city, elev: p.elev }));
    return { path: d, fill, dots, width: W, height: H };
});
</script>

<template>
    <div class="stats-card">
        <div class="stats-card-header">
            <span class="stats-label">Journey Stats</span>
            <span v-if="journeyStats.seriesTitle" class="series-badge">{{ journeyStats.seriesTitle }}</span>
        </div>

        <!-- 3 stat columns -->
        <div class="stats-row">
            <div class="stat-col">
                <svg class="stat-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>
                </svg>
                <div class="stat-num">{{ fmtAnimKm(animEpisodeDist) }}<span class="stat-unit">km</span></div>
                <div class="stat-lbl">Episode</div>
            </div>
            <div class="stat-divider"></div>
            <div class="stat-col">
                <svg class="stat-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                </svg>
                <div class="stat-num">{{ fmtAnimKm(animSeriesDist) }}<span class="stat-unit">km</span></div>
                <div class="stat-lbl">Series So Far</div>
            </div>
            <div class="stat-divider"></div>
            <div class="stat-col">
                <svg class="stat-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8 3l4 8 5-5 5 15H2L8 3z"/>
                </svg>
                <div class="stat-num">{{ animElev.toLocaleString() }}<span class="stat-unit">m</span></div>
                <div class="stat-lbl">Highest Point</div>
            </div>
        </div>

        <!-- Episode progress -->
        <div v-if="journeyStats.totalEpisodes > 0" class="progress-wrap">
            <div class="progress-meta">
                <span>Ep {{ journeyStats.currentOrder }} of {{ journeyStats.totalEpisodes }}</span>
                <span class="progress-pct">{{ journeyStats.progressPct }}% complete</span>
            </div>
            <div class="progress-track">
                <div class="progress-fill" :style="{ width: journeyStats.progressPct + '%' }"></div>
            </div>
        </div>

        <!-- Expandable toggle -->
        <button class="insights-toggle" @click="toggleInsights">
            <span>Journey Insights</span>
            <svg :style="{ transform: insightsOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.25s' }"
                width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="6 9 12 15 18 9"/>
            </svg>
        </button>

        <!-- Expandable panel -->
        <div class="insights-panel" :class="{ open: insightsOpen }">
            <div class="insights-inner">

                <!-- Elevation sparkline -->
                <div class="insight-block" v-if="journeyStats.elevationPoints.length >= 2">
                    <div class="insight-label">Elevation Profile</div>
                    <div class="sparkline-wrap">
                        <svg :viewBox="`0 0 ${sparklinePath.width} ${sparklinePath.height}`"
                            width="100%" :height="sparklinePath.height" preserveAspectRatio="none">
                            <defs>
                                <linearGradient id="elevGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.15"/>
                                    <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
                                </linearGradient>
                            </defs>
                            <path :d="sparklinePath.fill" fill="url(#elevGrad)"/>
                            <path :d="sparklinePath.path" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                            <g v-for="dot in sparklinePath.dots" :key="dot.city + dot.x">
                                <circle :cx="dot.x" :cy="dot.y" r="3.5"
                                    :fill="dot.isCurrent ? '#3b82f6' : '#fff'"
                                    :stroke="dot.isCurrent ? '#3b82f6' : '#cbd5e1'"
                                    stroke-width="1.5"/>
                                <circle v-if="dot.isCurrent" :cx="dot.x" :cy="dot.y" r="6.5"
                                    fill="none" stroke="#3b82f6" stroke-width="1" stroke-opacity="0.35"/>
                            </g>
                        </svg>
                        <div v-if="journeyStats.highestElev" class="elev-peak-label">
                            Peak {{ journeyStats.highestElev.toLocaleString() }} m
                        </div>
                    </div>
                </div>

                <!-- Route distance progress -->
                <div class="insight-block">
                    <div class="insight-label">{{ journeyStats.seriesTitle }} â€” Route</div>
                    <div class="dist-progress-meta">
                        <span class="dist-done">{{ fmtKm(journeyStats.seriesSoFar) }}</span>
                        <span class="dist-total">of {{ fmtKm(journeyStats.totalSeriesDist) }}</span>
                    </div>
                    <div class="progress-track thick">
                        <div class="progress-fill" :style="{ width: journeyStats.distancePct + '%' }"></div>
                    </div>
                    <div class="dist-pct-label">{{ journeyStats.distancePct }}% of total route covered</div>
                </div>

                <!-- Countries -->
                <div class="insight-block" v-if="journeyStats.countries.length">
                    <div class="insight-label">Countries Covered</div>
                    <div class="country-badges">
                        <span v-for="c in journeyStats.countries" :key="c" class="country-badge">
                       {{ getFlag(c) }} {{c}}
                        </span>
                    </div>
                </div>

            </div>
        </div>
    </div>
</template>

<style scoped>
.stats-card { margin: 0 14px 10px; background: #f8fafc; border: 1px solid #e8edf2; border-radius: 16px; overflow: hidden; }
.stats-card-header { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px 0; }
.stats-label { font-size: 0.67rem; font-weight: 800; color: #64748b; letter-spacing: 0.6px; text-transform: uppercase; }
.series-badge { font-size: 0.58rem; font-weight: 700; color: #3b82f6; background: #eff6ff; padding: 3px 9px; border-radius: 20px; text-transform: uppercase; letter-spacing: 0.4px; }

.stats-row { display: flex; align-items: stretch; padding: 10px 16px 14px; }
.stat-col { flex: 1; display: flex; flex-direction: column; align-items: center; text-align: center; }
.stat-divider { width: 1px; background: #e2e8f0; margin: 6px 0; }
.stat-icon { color: #b0bec8; margin-bottom: 6px; flex-shrink: 0; }
.stat-num { font-size: 1.25rem; font-weight: 900; color: #0f172a; line-height: 1; letter-spacing: -0.5px; font-variant-numeric: tabular-nums; }
.stat-unit { font-size: 0.62rem; font-weight: 700; color: #94a3b8; margin-left: 2px; }
.stat-lbl { font-size: 0.58rem; font-weight: 600; color: #94a3b8; margin-top: 5px; white-space: nowrap; }

.progress-wrap { padding: 0 16px 14px; }
.progress-meta { display: flex; justify-content: space-between; font-size: 0.63rem; font-weight: 600; color: #94a3b8; margin-bottom: 6px; }
.progress-pct { color: #3b82f6; font-weight: 800; }
.progress-track { height: 5px; background: #e2e8f0; border-radius: 99px; overflow: hidden; }
.progress-track.thick { height: 7px; }
.progress-fill { height: 100%; background: linear-gradient(90deg, #3b82f6, #06b6d4); border-radius: 99px; transition: width 0.9s cubic-bezier(0.4, 0, 0.2, 1); }

.insights-toggle { width: 100%; display: flex; justify-content: space-between; align-items: center; padding: 11px 16px; border: none; border-top: 1px solid #e8edf2; background: #f1f5f9; cursor: pointer; font-size: 0.73rem; font-weight: 700; color: #64748b; transition: background 0.15s; }
.insights-toggle:hover { background: #e8edf2; }
.insights-toggle svg { color: #94a3b8; }

.insights-panel { max-height: 0; overflow: hidden; transition: max-height 0.4s cubic-bezier(0.4, 0, 0.2, 1); }
.insights-panel.open { max-height: 640px; }
.insights-inner { padding: 16px 16px 8px; display: flex; flex-direction: column; gap: 18px; }
.insight-block { display: flex; flex-direction: column; gap: 8px; }
.insight-label { font-size: 0.59rem; font-weight: 800; color: #94a3b8; letter-spacing: 1px; text-transform: uppercase; }

.sparkline-wrap { position: relative; background: white; border-radius: 10px; border: 1px solid #e8edf2; padding: 10px 8px 6px; }
.elev-peak-label { position: absolute; top: 8px; right: 10px; font-size: 0.62rem; font-weight: 700; color: #3b82f6; }

.dist-progress-meta { display: flex; align-items: baseline; gap: 5px; }
.dist-done { font-size: 1.05rem; font-weight: 900; color: #0f172a; }
.dist-total { font-size: 0.72rem; font-weight: 600; color: #94a3b8; }
.dist-pct-label { font-size: 0.62rem; font-weight: 600; color: #94a3b8; margin-top: 4px; }

.country-badges { display: flex; flex-wrap: wrap; gap: 7px; }
.country-badge { font-size: 0.75rem; font-weight: 700; color: #0f172a; background: white; border: 1px solid #e2e8f0; padding: 5px 12px; border-radius: 99px; }
</style>