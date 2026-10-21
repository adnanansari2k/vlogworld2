<script setup>
import L from 'leaflet';
import { onMounted, watch } from 'vue';
import { store, getters, actions } from '../stores/vlogStore.js';

let map = null;
let markers = [];
let routeLayers = [];

// Track the last rendered state so zoom doesn't retrigger updateMap
let lastRenderKey = '';

const initMap = () => {
    map = L.map('map', {
        zoomControl: false,
        attributionControl: false,
    }).setView([20, 0], 2);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    
L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=cb1_4qrd_1_49799b197c576d366235040f', {
    maxZoom: 19,
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
}).addTo(map);


    watch(() => store.isMapExpanded, () => {
        setTimeout(() => { if (map) map.invalidateSize(true); }, 400);
    });
};

const getJitteredPos = (lat, lng, order) => {
    if (!order) return [lat, lng];
    const angle = 0.8 * order;
    const radius = 0.006;
    return [lat + (radius * Math.cos(angle)), lng + (radius * Math.sin(angle))];
};

const fitSeriesPath = (seriesId) => {
    if (!seriesId || !map) return;
    const group = (store.videos || [])
        .filter(v => v.series_id === seriesId && v.location?.lat)
        .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
    if (!group.length) return;
    const pts = [];
    group.forEach((v, idx) => {
        if (idx > 0 && v.route_start?.coordinates) {
            pts.push(L.latLng(v.route_start.coordinates[0], v.route_start.coordinates[1]));
        }
        pts.push(L.latLng(v.location.lat, v.location.lng));
    });
    if (pts.length) {
        const bounds = L.latLngBounds(pts);
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [50, 50], animate: true });
    }
};

// â”€â”€ expFilters passthrough (same logic as FeedList) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const LANDSCAPE_ALIASES = {
    mountain: ['mountain', 'plateau', 'national_park'],
    desert:   ['desert', 'canyon'],
    lake:     ['lake'],
    city:     ['city'],
    forest:   ['forest', 'national_park'],
    highway:  ['highway', 'road'],
};

const passesExpFilter = (v) => {
    const f = store.expFilters;
    if (!f) return true;
    const { season, difficulty, landscape, weather } = f;
    if (!season && !difficulty && (!landscape || !landscape.length) && (!weather || !weather.length)) return true;
    const ex = v.experience;
    if (!ex) return false;
    if (season && ex.season !== season) return false;
    if (difficulty) {
        const score = ex.difficulty_score;
        if (score == null) return false;
        if (difficulty === 'easy'     && !(score >= 1 && score <= 3)) return false;
        if (difficulty === 'moderate' && !(score >= 4 && score <= 6)) return false;
        if (difficulty === 'hard'     && !(score >= 7 && score <= 10)) return false;
    }
    if (landscape && landscape.length) {
        const ep = ex.landscape || [];
        const match = landscape.some(sel => (LANDSCAPE_ALIASES[sel] || [sel]).some(a => ep.includes(a)));
        if (!match) return false;
    }
    if (weather && weather.length) {
        const epWeather = ex.weather || [];
        const match = weather.some(w => epWeather.includes(w));
        if (!match) return false;
    }
    return true;
};

// Build a render key from current state â€” zoom level excluded intentionally
const getRenderKey = () => {
    const f = store.expFilters;
    return [
        store.filter,
        store.activeSeriesId || '',
        store.currentVideo?.id || '',
        f ? (f.season + '|' + f.difficulty + '|' + (f.landscape || []).join(',') + '|' + (f.weather || []).join(',')) : '',
    ].join('::');
};

const updateMap = () => {
    if (!map) return;

    // â”€â”€ Guard: skip if nothing changed (prevents zoom from re-rendering) â”€â”€
    const key = getRenderKey();
    if (key === lastRenderKey) return;
    lastRenderKey = key;

    markers.forEach(m => map.removeLayer(m));
    routeLayers.forEach(l => map.removeLayer(l));
    markers = []; routeLayers = [];

    const isSeriesOverview = store.filter === 'Series' && !store.activeSeriesId;
    const isSeriesDetail   = !!store.activeSeriesId;
    const isExplore        = store.filter === 'All' && !store.activeSeriesId && !store.currentVideo;
    const isVideoSelected  = !!store.currentVideo;

    // â”€â”€ Build what to show â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // On Explore or Journeys overview: one cluster pin per series + individual pins for non-series videos
    // On series detail (activeSeriesId set): all episodes of that series
    // When a video is selected from a series: all episodes of that series

    let renderList = [];

    if (isSeriesDetail || (isVideoSelected && store.currentVideo?.series_id)) {
        // Show all episodes of the active/selected series
        const seriesId = store.activeSeriesId || store.currentVideo?.series_id;
        renderList = (store.videos || [])
            .filter(v => v.series_id === seriesId && v.location?.lat)
            .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
        renderList.forEach(v => {
            const isSelected = store.currentVideo?.id === v.id;
            const [jLat, jLng] = getJitteredPos(v.location.lat, v.location.lng, v.series_info?.order || 0);
            const color = isSelected ? '#ef4444' : (v.watched ? '#f59e0b' : '#3b82f6');
            const html = `<div class="modern-num-marker" style="background:${color}">${v.series_info?.order || ''}</div>`;
            const icon = L.divIcon({ className: 'custom-icon', html, iconSize: [22, 22], iconAnchor: [11, 11] });
            const m = L.marker([jLat, jLng], { icon }).addTo(map).on('click', () => actions.setVideo(v));
            markers.push(m);
        });
    } else {
        // Explore / Journeys / filtered views:
        // One cluster pin per series, individual pin per non-series video
        const rawList = getters.mapMarkers.value || [];

        // Build a map of seriesId â†’ representative video (first episode with location)
        const seriesSeen = new Map();
        const soloVideos = [];

        rawList.forEach(v => {
            if (!passesExpFilter(v)) return;
            if (v.series_id) {
                if (!seriesSeen.has(v.series_id)) {
                    // Pick first (lowest order) episode as cluster representative
                    const allEps = (store.videos || []).filter(ep => ep.series_id === v.series_id && ep.location?.lat);
                    allEps.sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
                    const rep = allEps[0] || v;
                    seriesSeen.set(v.series_id, {
                        seriesId: v.series_id,
                        lat: rep.location.lat,
                        lng: rep.location.lng,
                        count: allEps.length,
                        series_count: v.series_count,
                    });
                }
            } else {
                soloVideos.push(v);
            }
        });

        // Render series cluster pins
        seriesSeen.forEach((s) => {
            const html = `<div class="journey-folder-marker">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>
                <div class="folder-badge">${s.count}</div>
            </div>`;
            const icon = L.divIcon({ className: 'custom-icon', html, iconSize: [28, 28], iconAnchor: [14, 14] });
            const m = L.marker([s.lat, s.lng], { icon }).addTo(map).on('click', () => actions.enterSeries(s.seriesId));
            markers.push(m);
        });

        // Render solo (non-series) video pins
        soloVideos.forEach(v => {
            if (!v.location?.lat) return;
            const color = v.watched ? '#f59e0b' : '#3b82f6';
            const html = `<div class="individual-marker" style="color:${color}">
                <i class="fa-solid fa-location-dot"></i>
                <div class="inner-play"><i class="fa-solid fa-play"></i></div>
            </div>`;
            const icon = L.divIcon({ className: 'custom-icon', html, iconSize: [30, 40], iconAnchor: [15, 40] });
            const m = L.marker([v.location.lat, v.location.lng], { icon }).addTo(map).on('click', () => actions.setVideo(v));
            markers.push(m);
        });
    }

    // â”€â”€ Polylines â€” only in series detail â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const activeSeriesId = store.currentVideo?.series_id || store.activeSeriesId;
    if (activeSeriesId) {
        const group = (store.videos || [])
            .filter(v => v.series_id === activeSeriesId)
            .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
        group.forEach((v, idx) => {
            if (idx === 0) return;
            const isSelected = store.currentVideo?.id === v.id;
            const prev = group[idx - 1];
            const [pLat, pLng] = getJitteredPos(prev.location.lat, prev.location.lng, prev.series_info?.order || 0);
            const [cLat, cLng] = getJitteredPos(v.location.lat, v.location.lng, v.series_info?.order || 0);
            let pts = [[pLat, pLng]];
            if (v.route_start?.coordinates) pts.push([v.route_start.coordinates[0], v.route_start.coordinates[1]]);
            pts.push([cLat, cLng]);
            const l = L.polyline(pts, {
                color: '#3b82f6', weight: isSelected ? 4 : 2,
                opacity: isSelected ? 1 : 0.35,
                dashArray: isSelected ? '10, 15' : '2, 6',
                className: isSelected ? 'flowing-dash' : ''
            }).addTo(map);
            routeLayers.push(l);
        });
    }

    // â”€â”€ Camera â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    if (markers.length > 0) {
        if (isVideoSelected) {
            if (store.currentVideo.series_id) {
                fitSeriesPath(store.currentVideo.series_id);
            } else {
                const v = store.currentVideo;
                map.setView([v.location.lat, v.location.lng], 8, { animate: true });
            }
        } else if (isSeriesDetail) {
            const bounds = L.featureGroup(markers).getBounds();
            if (bounds.isValid()) map.fitBounds(bounds, { padding: [60, 60], animate: true });
        }
    }
};

onMounted(() => {
    initMap();
    // IMPORTANT: Only watch specific store state changes, NOT map zoom events.
    // zoom/pan must NOT call updateMap â€” that causes pins to re-render on every zoom.
    watch(() => [
        store.filter,
        store.activeSeriesId,
        store.currentVideo?.id,
        store.expFilters?.season,
        store.expFilters?.difficulty,
        store.expFilters?.landscape?.join(','),
        store.expFilters?.weather?.join(','),
    ], () => {
        lastRenderKey = ''; // force re-render on explicit state change
        updateMap();
    }, { deep: false });

    updateMap();
});
</script>

<template>
    <div class="map-view-wrapper">
        <div id="map"></div>
        <div class="floating-controls">
            <button class="map-btn" @click="actions.toggleMapFullscreen">
                <i :class="store.isMapExpanded ? 'fa-solid fa-compress' : 'fa-solid fa-expand'"></i>
            </button>
            <button class="map-btn dice-btn" @click="actions.getRandomVideo">
                <i class="fa-solid fa-dice"></i>
            </button>
        </div>
    </div>
</template>

<style>
.flowing-dash { stroke-dasharray: 10, 15; animation: dash-flow 1.5s linear infinite; }
@keyframes dash-flow { from { stroke-dashoffset: 25; } to { stroke-dashoffset: 0; } }

.folder-badge { position: absolute; top: -6px; right: -6px; background: white; color: black; font-size: 9px; font-weight: 900; min-width: 15px; height: 15px; border-radius: 99px; display: flex; align-items: center; justify-content: center; padding: 0 3px; border: 0.3px solid black; z-index: 10; }
.journey-folder-marker { background: #a2c4a2; color: white; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; border: 1px solid white; box-shadow: 0 3px 10px rgba(0,0,0,0.35); position: relative; }
.individual-marker { position: relative; font-size: 40px; filter: drop-shadow(0 4px 10px rgba(0,0,0,0.3)); display: flex; justify-content: center; }
.inner-play { position: absolute; top: 8px; font-size: 10px; color: white; z-index: 5; }
.modern-num-marker { position: relative; border-radius: 50%; color: white; font-weight: 800; font-size: 10px; display: flex; align-items: center; justify-content: center; border: 2px solid white; box-shadow: 0 4px 10px rgba(0,0,0,0.2); width: 22px; height: 22px; }

.leaflet-control-zoom { border: none !important; box-shadow: 0 2px 8px rgba(0,0,0,0.1) !important; border-radius: 8px !important; overflow: hidden; }
.leaflet-control-zoom-in, .leaflet-control-zoom-out { width: 28px !important; height: 28px !important; line-height: 28px !important; font-size: 14px !important; }

/* Fix bug #3: hide any stray leaflet default controls (gear icon etc) */
.leaflet-control-attribution { display: none !important; }
.leaflet-bar a, .leaflet-bar a:hover { background: white !important; }
</style>

<style scoped>
.map-view-wrapper { width: 100%; height: 100%; position: relative; }
#map { width: 100%; height: 100%; background: #f1f5f9; }
.floating-controls { position: absolute; bottom: 20px; left: 16px; z-index: 2000; display: flex; flex-direction: column; gap: 8px; }
.map-btn { width: 32px; height: 32px; border-radius: 8px; border: none; background: white; color: #1e293b; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.1); display: flex; align-items: center; justify-content: center; font-size: 0.82rem; }
.dice-btn { color: #2563eb; }
</style>
