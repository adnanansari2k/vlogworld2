<script setup>
import L from 'leaflet';
import { onMounted, onBeforeUnmount, watch, nextTick, ref } from 'vue';
import { store, getters, actions } from '../stores/vlogStore.js';

const mapEl = ref(null);

let map = null;
let resizeObserver = null;
let markers = [];
let routeLayers = [];
let journeyLayerGroups = new Map(); // seriesId -> { glow, line, active }
let lastRenderKey = '';
let hasInitialFit = false;

const isTouchDevice = () => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return !window.matchMedia('(hover: hover)').matches;
};

const escapeHtml = (value) =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const formatSeriesName = (id) => {
    if (!id) return 'Journey';
    return String(id).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const isValidCoord = (lat, lng) =>
    typeof lat === 'number' && Number.isFinite(lat) &&
    typeof lng === 'number' && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

const hasVideoCoord = (v) => isValidCoord(v?.location?.lat, v?.location?.lng);

const getJitteredPos = (lat, lng, order) => {
    if (!order) return [lat, lng];
    const angle = 0.8 * order;
    const radius = 0.0055;
    return [lat + radius * Math.cos(angle), lng + radius * Math.sin(angle)];
};

const buildJourneyPoints = (group) => {
    const pts = [];
    group.forEach((v, idx) => {
        if (!hasVideoCoord(v)) return;
        const [lat, lng] = getJitteredPos(v.location.lat, v.location.lng, v.series_info?.order || 0);
        if (
            idx > 0 &&
            Array.isArray(v.route_start?.coordinates) &&
            isValidCoord(v.route_start.coordinates[0], v.route_start.coordinates[1])
        ) {
            pts.push([v.route_start.coordinates[0], v.route_start.coordinates[1]]);
        }
        pts.push([lat, lng]);
    });
    return pts;
};

const fitAllVisible = (animate = true) => {
    if (!map) return;
    const bounds = L.latLngBounds([]);
    markers.forEach((m) => bounds.extend(m.getLatLng()));
    routeLayers.forEach((l) => {
        if (typeof l.getBounds === 'function') {
            const b = l.getBounds();
            if (b.isValid()) bounds.extend(b);
        }
    });
    if (bounds.isValid()) {
        map.fitBounds(bounds, {
            padding: [56, 56],
            maxZoom: store.activeSeriesId || store.currentVideo ? 11 : 6,
            animate
        });
    }
};

const fitSeriesPath = (seriesId) => {
    if (!seriesId || !map) return;
    const group = (store.videos || [])
        .filter((v) => v.series_id === seriesId && hasVideoCoord(v))
        .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
    const pts = buildJourneyPoints(group);
    if (pts.length) {
        const bounds = L.latLngBounds(pts.map(([lat, lng]) => L.latLng(lat, lng)));
        if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [60, 60], maxZoom: 11, animate: true });
        }
    }
};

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
        const match = landscape.some((sel) => (LANDSCAPE_ALIASES[sel] || [sel]).some((a) => ep.includes(a)));
        if (!match) return false;
    }
    if (weather && weather.length) {
        const epWeather = ex.weather || [];
        const match = weather.some((w) => epWeather.includes(w));
        if (!match) return false;
    }
    return true;
};

const createPopupHtml = ({ youtubeId, title, subtitle, badge, durationMin, watched, ctaLabel }) => {
    const thumb = youtubeId
        ? `https://img.youtube.com/vi/${encodeURIComponent(youtubeId)}/mqdefault.jpg`
        : '';
    return `
        <div class="vw-pop-card">
            <div class="vw-pop-thumb-wrap">
                ${thumb ? `<img class="vw-pop-thumb" src="${thumb}" alt="" loading="lazy" />` : '<div class="vw-pop-thumb-empty"><i class="fa-solid fa-motorcycle"></i></div>'}
                <div class="vw-pop-grad"></div>
                ${badge ? `<span class="vw-pop-badge">${escapeHtml(badge)}</span>` : ''}
                ${durationMin ? `<span class="vw-pop-dur">${escapeHtml(durationMin)}m</span>` : ''}
                ${watched ? `<span class="vw-pop-watched"><i class="fa-solid fa-check"></i></span>` : ''}
            </div>
            <div class="vw-pop-body">
                <div class="vw-pop-title">${escapeHtml(title)}</div>
                ${subtitle ? `<div class="vw-pop-sub"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(subtitle)}</div>` : ''}
                ${ctaLabel ? `<button class="vw-pop-cta" type="button">${escapeHtml(ctaLabel)} <i class="fa-solid fa-arrow-right"></i></button>` : ''}
            </div>
        </div>
    `;
};

const bindPremiumPopup = (marker, opts, onPrimaryAction, onHoverChange) => {
    const touch = isTouchDevice();
    const popup = L.popup({
        className: 'vw-dark-popup',
        closeButton: false,
        autoClose: true,
        closeOnClick: true,
        offset: opts.offset || [0, -16],
        maxWidth: 256,
        minWidth: 224,
        autoPan: touch
    }).setContent(
        createPopupHtml({
            ...opts,
            ctaLabel: touch ? opts.ctaLabel : ''
        })
    );

    marker.bindPopup(popup);

    if (touch) {
        marker.on('popupopen', () => {
            onHoverChange?.(true);
            const el = marker.getPopup()?.getElement();
            const btn = el?.querySelector('.vw-pop-cta');
            if (btn) {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    marker.closePopup();
                    onPrimaryAction();
                };
            }
        });
        marker.on('popupclose', () => onHoverChange?.(false));
    } else {
        marker.on('mouseover', () => {
            onHoverChange?.(true);
            marker.openPopup();
        });
        marker.on('mouseout', () => {
            onHoverChange?.(false);
            marker.closePopup();
        });
        marker.on('click', () => {
            marker.closePopup();
            onPrimaryAction();
        });
    }
};

const setJourneyHighlight = (seriesId, highlighted) => {
    const group = journeyLayerGroups.get(seriesId);
    if (!group) return;
    if (highlighted) {
        group.glow.setStyle({ color: '#22d3ee', weight: 9, opacity: 0.34 });
        group.line.setStyle({ color: '#38bdf8', weight: 3.5, opacity: 1, dashArray: '9, 12' });
        group.line.getElement()?.classList.add('flowing-dash');
        group.glow.bringToFront();
        group.line.bringToFront();
    } else {
        group.glow.setStyle({ color: '#0284c7', weight: 6, opacity: 0.14 });
        group.line.setStyle({ color: '#38bdf8', weight: 2, opacity: 0.42, dashArray: '4, 8' });
        group.line.getElement()?.classList.remove('flowing-dash');
    }
};

const initMap = () => {
    if (!mapEl.value) return;

    map = L.map(mapEl.value, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 2,
        maxBounds: [[-82, -195], [82, 195]],
        maxBoundsViscosity: 0.75,
        worldCopyJump: true
    }).setView([24, 52], 3);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Sleek dark basemap so glowing routes and pins pop
    const cartoKey = import.meta.env.VITE_CARTO_API_KEY || 'cb1_4qrd_1_49799b197c576d366235040f';
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`, {
        maxZoom: 19,
        subdomains: 'abcd',
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
    }).addTo(map);

    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
            if (map) map.invalidateSize({ animate: false });
        });
        resizeObserver.observe(mapEl.value);
    }

    watch(() => store.isMapExpanded, async () => {
        await nextTick();
        if (map) map.invalidateSize({ animate: false });
        setTimeout(() => { if (map) map.invalidateSize({ animate: false }); }, 150);
        setTimeout(() => { if (map) map.invalidateSize({ animate: false }); }, 420);
    });
};

const getRenderKey = () => {
    const f = store.expFilters;
    return [
        store.videos.length,
        store.dataReady ? '1' : '0',
        store.filter,
        store.selectedCreator || '',
        store.activeSeriesId || '',
        store.currentVideo?.id || '',
        f ? `${f.season}|${f.difficulty}|${(f.landscape || []).join(',')}|${(f.weather || []).join(',')}` : ''
    ].join('::');
};

const clearLayers = () => {
    markers.forEach((m) => map.removeLayer(m));
    routeLayers.forEach((l) => map.removeLayer(l));
    markers = [];
    routeLayers = [];
    journeyLayerGroups.clear();
};

const makeMotoStartIcon = (count = null, pulse = false) =>
    L.divIcon({
        className: 'custom-icon',
        html: `
            <div class="vw-moto-marker ${pulse ? 'is-pulse' : ''}">
                <span class="vw-halo"></span>
                <div class="vw-moto-core">
                    <i class="fa-solid fa-motorcycle"></i>
                </div>
                ${count ? `<span class="vw-count-pill">${escapeHtml(count)}</span>` : ''}
            </div>
        `,
        iconSize: [38, 38],
        iconAnchor: [19, 19]
    });

const makeEndFlagIcon = (label = '', selected = false) =>
    L.divIcon({
        className: 'custom-icon',
        html: `
            <div class="vw-flag-marker ${selected ? 'is-selected' : ''}">
                ${selected ? '<span class="vw-halo amber"></span>' : ''}
                <div class="vw-flag-core">
                    ${label ? `<span>${escapeHtml(label)}</span>` : '<i class="fa-solid fa-flag-checkered"></i>'}
                </div>
            </div>
        `,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });

const makeNumberedStopIcon = (order, { selected = false, watched = false } = {}) => {
    const cls = selected ? 'is-selected' : watched ? 'is-watched' : '';
    return L.divIcon({
        className: 'custom-icon',
        html: `
            <div class="vw-num-marker ${cls}">
                ${selected ? '<span class="vw-halo amber"></span>' : ''}
                <div class="vw-num-core">${escapeHtml(order)}</div>
            </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
    });
};

const makeSoloPinIcon = (watched = false, selected = false) => {
    const cls = selected ? 'is-selected' : watched ? 'is-watched' : '';
    return L.divIcon({
        className: 'custom-icon',
        html: `
            <div class="vw-solo-marker ${cls}">
                <span class="vw-halo ${selected || watched ? 'amber' : ''}"></span>
                <div class="vw-solo-core">
                    <i class="fa-solid fa-play"></i>
                </div>
            </div>
        `,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
};

const renderSeriesDetail = (seriesId) => {
    const group = (store.videos || [])
        .filter((v) => v.series_id === seriesId && hasVideoCoord(v))
        .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));

    if (!group.length) return;

    // Draw glowing route segments
    group.forEach((v, idx) => {
        if (idx === 0) return;
        const isSelected = store.currentVideo?.id === v.id;
        const prev = group[idx - 1];
        const [pLat, pLng] = getJitteredPos(prev.location.lat, prev.location.lng, prev.series_info?.order || 0);
        const [cLat, cLng] = getJitteredPos(v.location.lat, v.location.lng, v.series_info?.order || 0);
        const pts = [[pLat, pLng]];
        if (
            Array.isArray(v.route_start?.coordinates) &&
            isValidCoord(v.route_start.coordinates[0], v.route_start.coordinates[1])
        ) {
            pts.push([v.route_start.coordinates[0], v.route_start.coordinates[1]]);
        }
        pts.push([cLat, cLng]);

        const glow = L.polyline(pts, {
            color: isSelected ? '#f59e0b' : '#0284c7',
            weight: isSelected ? 10 : 6,
            opacity: isSelected ? 0.34 : 0.2,
            interactive: false
        }).addTo(map);
        const line = L.polyline(pts, {
            color: isSelected ? '#fbbf24' : '#38bdf8',
            weight: isSelected ? 3.5 : 2.2,
            opacity: isSelected ? 1 : 0.65,
            dashArray: isSelected ? '10, 12' : '4, 8',
            className: isSelected ? 'flowing-dash' : '',
            interactive: false
        }).addTo(map);
        routeLayers.push(glow, line);
    });

    // Draw start motorcycle, intermediate numbered pins, and end checkered flag
    group.forEach((v, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === group.length - 1 && group.length > 1;
        const isSelected = store.currentVideo?.id === v.id;
        const order = v.series_info?.order ?? idx + 1;
        const [jLat, jLng] = getJitteredPos(v.location.lat, v.location.lng, v.series_info?.order || 0);

        let icon;
        if (isFirst) icon = makeMotoStartIcon(null, isSelected || !store.currentVideo);
        else if (isLast) icon = makeEndFlagIcon('', isSelected);
        else icon = makeNumberedStopIcon(order, { selected: isSelected, watched: !!v.watched });

        const marker = L.marker([jLat, jLng], {
            icon,
            zIndexOffset: isSelected ? 900 : isFirst ? 500 : isLast ? 450 : 200
        }).addTo(map);

        const place = [v.location?.city, v.location?.country].filter(Boolean).join(', ');
        const badge = isFirst ? `START • EP ${order}` : isLast ? `FINISH • EP ${order}` : `EP ${order}`;
        bindPremiumPopup(
            marker,
            {
                youtubeId: v.youtube_id,
                title: v.title,
                subtitle: place,
                badge,
                durationMin: v.duration_min,
                watched: !!store.userWatched?.[v.youtube_id],
                ctaLabel: 'Watch Episode',
                offset: [0, -18]
            },
            () => actions.setVideo(v)
        );
        markers.push(marker);
    });
};

const renderOverview = () => {
    const rawList = getters.mapMarkers.value || [];
    const seriesMap = new Map();
    const soloVideos = [];

    rawList.forEach((v) => {
        if (!passesExpFilter(v)) return;
        if (v.series_id) {
            if (!seriesMap.has(v.series_id)) {
                const allEps = (store.videos || [])
                    .filter((ep) => ep.series_id === v.series_id && hasVideoCoord(ep))
                    .sort((a, b) => (a.series_info?.order || 0) - (b.series_info?.order || 0));
                if (allEps.length > 0) {
                    seriesMap.set(v.series_id, allEps);
                }
            }
        } else if (hasVideoCoord(v)) {
            soloVideos.push(v);
        }
    });

    // Draw every journey's dimmed glowing route + start moto marker + end flag marker
    seriesMap.forEach((eps, seriesId) => {
        const pts = buildJourneyPoints(eps);
        const startEp = eps[0];
        const endEp = eps[eps.length - 1];
        const totalEps = eps.length;

        if (pts.length >= 2) {
            const glow = L.polyline(pts, {
                color: '#0284c7',
                weight: 6,
                opacity: 0.14,
                interactive: false
            }).addTo(map);
            const line = L.polyline(pts, {
                color: '#38bdf8',
                weight: 2,
                opacity: 0.42,
                dashArray: '4, 8',
                interactive: true
            }).addTo(map);

            line.on('mouseover', () => setJourneyHighlight(seriesId, true));
            line.on('mouseout', () => setJourneyHighlight(seriesId, false));
            line.on('click', () => actions.enterSeries(seriesId));

            routeLayers.push(glow, line);
            journeyLayerGroups.set(seriesId, { glow, line });
        }

        const startLoc = [startEp.location?.city, startEp.location?.country].filter(Boolean).join(', ');
        const endLoc = [endEp.location?.city, endEp.location?.country].filter(Boolean).join(', ');
        const routeSubtitle =
            endEp !== startEp && startEp.location?.city && endEp.location?.city && startEp.location.city !== endEp.location.city
                ? `${startEp.location.city} → ${endEp.location.city}`
                : startLoc || endLoc;

        const startMarker = L.marker([startEp.location.lat, startEp.location.lng], {
            icon: makeMotoStartIcon(totalEps, true),
            zIndexOffset: 600
        }).addTo(map);

        bindPremiumPopup(
            startMarker,
            {
                youtubeId: startEp.youtube_id,
                title: formatSeriesName(seriesId),
                subtitle: routeSubtitle,
                badge: totalEps === 1 ? '1 EP' : `${totalEps} EPS`,
                durationMin: startEp.duration_min,
                watched: false,
                ctaLabel: 'Explore Route',
                offset: [0, -20]
            },
            () => actions.enterSeries(seriesId),
            (active) => setJourneyHighlight(seriesId, active)
        );
        markers.push(startMarker);

        // Show subtle finish flag marker if journey spans multiple distinct locations
        if (totalEps > 1) {
            const distDeg = Math.hypot(
                endEp.location.lat - startEp.location.lat,
                endEp.location.lng - startEp.location.lng
            );
            if (distDeg > 0.08) {
                const endMarker = L.marker([endEp.location.lat, endEp.location.lng], {
                    icon: makeEndFlagIcon('', false),
                    zIndexOffset: 400
                }).addTo(map);

                bindPremiumPopup(
                    endMarker,
                    {
                        youtubeId: endEp.youtube_id,
                        title: `${formatSeriesName(seriesId)} — Finish`,
                        subtitle: endLoc || endEp.title,
                        badge: `EP ${endEp.series_info?.order || totalEps}`,
                        durationMin: endEp.duration_min,
                        watched: !!store.userWatched?.[endEp.youtube_id],
                        ctaLabel: 'Open Journey',
                        offset: [0, -16]
                    },
                    () => actions.enterSeries(seriesId),
                    (active) => setJourneyHighlight(seriesId, active)
                );
                markers.push(endMarker);
            }
        }
    });

    // Solo (non-series) glowing markers
    soloVideos.forEach((v) => {
        const marker = L.marker([v.location.lat, v.location.lng], {
            icon: makeSoloPinIcon(!!v.watched, false),
            zIndexOffset: 350
        }).addTo(map);

        const place = [v.location?.city, v.location?.country].filter(Boolean).join(', ');
        bindPremiumPopup(
            marker,
            {
                youtubeId: v.youtube_id,
                title: v.title,
                subtitle: place,
                badge: v.creator || 'SOLO RIDE',
                durationMin: v.duration_min,
                watched: !!v.watched,
                ctaLabel: 'Watch Video',
                offset: [0, -16]
            },
            () => actions.setVideo(v)
        );
        markers.push(marker);
    });
};

const updateMap = (forceFit = false) => {
    if (!map) return;

    const key = getRenderKey();
    if (!forceFit && key === lastRenderKey) return;
    lastRenderKey = key;

    clearLayers();

    const isSeriesDetail = !!store.activeSeriesId;
    const isVideoSelected = !!store.currentVideo;

    if (isSeriesDetail || (isVideoSelected && store.currentVideo?.series_id)) {
        const seriesId = store.activeSeriesId || store.currentVideo?.series_id;
        renderSeriesDetail(seriesId);
    } else {
        renderOverview();
    }

    if (markers.length > 0) {
        if (isVideoSelected) {
            if (store.currentVideo.series_id) {
                fitSeriesPath(store.currentVideo.series_id);
            } else if (hasVideoCoord(store.currentVideo)) {
                map.setView([store.currentVideo.location.lat, store.currentVideo.location.lng], 8, { animate: true });
            }
        } else if (isSeriesDetail) {
            fitSeriesPath(store.activeSeriesId);
        } else if (!hasInitialFit || forceFit) {
            hasInitialFit = true;
            fitAllVisible(true);
        }
    }
};

onMounted(() => {
    initMap();

    watch(
        () => [
            store.videos.length,
            store.dataReady,
            store.filter,
            store.selectedCreator,
            store.activeSeriesId,
            store.currentVideo?.id,
            store.expFilters?.season,
            store.expFilters?.difficulty,
            store.expFilters?.landscape?.join(','),
            store.expFilters?.weather?.join(',')
        ],
        () => {
            lastRenderKey = '';
            updateMap();
        },
        { deep: false }
    );

    // Ensure proper tile sizing & bounds once the entry overlay fades out
    watch(() => store.loading, (loading) => {
        if (!loading) {
            setTimeout(() => {
                if (map) map.invalidateSize({ animate: false });
                if (!store.currentVideo && !store.activeSeriesId && markers.length > 0) {
                    fitAllVisible(true);
                }
            }, 250);
        }
    });

    updateMap();
});

onBeforeUnmount(() => {
    if (resizeObserver) resizeObserver.disconnect();
    if (map) {
        map.remove();
        map = null;
    }
});
</script>

<template>
    <div class="map-view-wrapper">
        <div id="map" ref="mapEl"></div>
        <div class="floating-controls">
            <button
                class="map-btn"
                @click="actions.toggleMapFullscreen"
                :title="store.isMapExpanded ? 'Exit full map' : 'Full page map'"
            >
                <i :class="store.isMapExpanded ? 'fa-solid fa-compress' : 'fa-solid fa-expand'"></i>
            </button>
            <button
                class="map-btn"
                @click="fitAllVisible(true)"
                title="Fit all routes"
            >
                <i class="fa-solid fa-crosshairs"></i>
            </button>
            <button
                class="map-btn dice-btn"
                @click="actions.getRandomVideo"
                title="Random vlog"
            >
                <i class="fa-solid fa-dice"></i>
            </button>
        </div>
    </div>
</template>

<style>
.flowing-dash {
    stroke-dasharray: 10, 12;
    animation: dash-flow 1.2s linear infinite;
}
@keyframes dash-flow {
    from { stroke-dashoffset: 22; }
    to { stroke-dashoffset: 0; }
}

@keyframes vw-pulse {
    0% { transform: scale(0.75); opacity: 0.7; }
    70% { transform: scale(1.65); opacity: 0; }
    100% { transform: scale(1.65); opacity: 0; }
}

.custom-icon {
    background: transparent !important;
    border: none !important;
}

/* ── Glowing Motorcycle Start Marker ── */
.vw-moto-marker {
    position: relative;
    width: 38px;
    height: 38px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.vw-moto-marker:hover { transform: scale(1.14); }

.vw-halo {
    position: absolute;
    inset: -3px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(56, 189, 248, 0.55) 0%, rgba(56, 189, 248, 0) 70%);
    pointer-events: none;
}
.vw-halo.amber {
    background: radial-gradient(circle, rgba(251, 191, 36, 0.65) 0%, rgba(251, 191, 36, 0) 72%);
}
.vw-moto-marker.is-pulse .vw-halo::after,
.vw-num-marker.is-selected .vw-halo::after,
.vw-flag-marker.is-selected .vw-halo::after,
.vw-solo-marker .vw-halo::after {
    content: '';
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    border: 1.5px solid #38bdf8;
    animation: vw-pulse 2.4s ease-out infinite;
}
.vw-num-marker.is-selected .vw-halo::after,
.vw-flag-marker.is-selected .vw-halo::after,
.vw-solo-marker.is-watched .vw-halo::after {
    border-color: #fbbf24;
}

.vw-moto-core {
    position: relative;
    z-index: 2;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: linear-gradient(145deg, #0ea5e9, #1d4ed8);
    border: 2px solid rgba(255, 255, 255, 0.92);
    color: #ffffff;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 18px rgba(56, 189, 248, 0.65), 0 6px 14px rgba(0, 0, 0, 0.55);
}

.vw-count-pill {
    position: absolute;
    top: -4px;
    right: -6px;
    z-index: 4;
    background: #0f172a;
    color: #38bdf8;
    border: 1.5px solid #38bdf8;
    font-size: 9px;
    font-weight: 900;
    min-width: 17px;
    height: 17px;
    border-radius: 99px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 4px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.6);
}

/* ── Finish Flag Marker ── */
.vw-flag-marker {
    position: relative;
    width: 30px;
    height: 30px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.2s ease;
}
.vw-flag-marker:hover { transform: scale(1.16); }
.vw-flag-core {
    position: relative;
    z-index: 2;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: linear-gradient(145deg, #10b981, #047857);
    border: 2px solid rgba(255, 255, 255, 0.9);
    color: #ffffff;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 14px rgba(16, 185, 129, 0.6), 0 4px 12px rgba(0, 0, 0, 0.55);
}
.vw-flag-marker.is-selected .vw-flag-core {
    background: linear-gradient(145deg, #fbbf24, #d97706);
    box-shadow: 0 0 20px rgba(251, 191, 36, 0.8), 0 4px 12px rgba(0, 0, 0, 0.6);
}

/* ── Numbered Route Stop Marker ── */
.vw-num-marker {
    position: relative;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.2s ease;
}
.vw-num-marker:hover { transform: scale(1.18); }
.vw-num-core {
    position: relative;
    z-index: 2;
    width: 23px;
    height: 23px;
    border-radius: 50%;
    background: linear-gradient(145deg, #0f172a, #1e293b);
    border: 2px solid #38bdf8;
    color: #e0f2fe;
    font-weight: 800;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 12px rgba(56, 189, 248, 0.45), 0 4px 10px rgba(0, 0, 0, 0.55);
}
.vw-num-marker.is-watched .vw-num-core {
    border-color: #f59e0b;
    color: #fef3c7;
    box-shadow: 0 0 12px rgba(245, 158, 11, 0.5), 0 4px 10px rgba(0, 0, 0, 0.55);
}
.vw-num-marker.is-selected .vw-num-core {
    width: 27px;
    height: 27px;
    background: linear-gradient(145deg, #f59e0b, #ea580c);
    border-color: #ffffff;
    color: #ffffff;
    box-shadow: 0 0 20px rgba(251, 146, 60, 0.85), 0 6px 14px rgba(0, 0, 0, 0.65);
}

/* ── Solo Video Pin ── */
.vw-solo-marker {
    position: relative;
    width: 30px;
    height: 30px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.2s ease;
}
.vw-solo-marker:hover { transform: scale(1.16); }
.vw-solo-core {
    position: relative;
    z-index: 2;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: linear-gradient(145deg, #0ea5e9, #2563eb);
    border: 2px solid rgba(255, 255, 255, 0.9);
    color: #ffffff;
    font-size: 8px;
    padding-left: 1px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 14px rgba(56, 189, 248, 0.6), 0 4px 12px rgba(0, 0, 0, 0.5);
}
.vw-solo-marker.is-watched .vw-solo-core {
    background: linear-gradient(145deg, #f59e0b, #d97706);
    box-shadow: 0 0 14px rgba(245, 158, 11, 0.65), 0 4px 12px rgba(0, 0, 0, 0.5);
}

/* ── Rich Glassmorphic Dark Popup Card ── */
.vw-dark-popup .leaflet-popup-content-wrapper {
    background: rgba(15, 23, 42, 0.92);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 14px;
    padding: 0;
    overflow: hidden;
    box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(56, 189, 248, 0.12);
    color: #f8fafc;
}
.vw-dark-popup .leaflet-popup-content {
    margin: 0;
    width: 236px !important;
}
.vw-dark-popup .leaflet-popup-tip {
    background: rgba(15, 23, 42, 0.94);
    border: 1px solid rgba(255, 255, 255, 0.1);
}

.vw-pop-card { font-family: 'Plus Jakarta Sans', sans-serif; }
.vw-pop-thumb-wrap {
    position: relative;
    aspect-ratio: 16 / 9;
    background: #1e293b;
    overflow: hidden;
}
.vw-pop-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
}
.vw-pop-thumb-empty {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #38bdf8;
    font-size: 1.6rem;
}
.vw-pop-grad {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, rgba(15, 23, 42, 0.85) 0%, transparent 55%);
    pointer-events: none;
}
.vw-pop-badge {
    position: absolute;
    top: 8px;
    left: 8px;
    background: rgba(14, 165, 233, 0.92);
    color: #ffffff;
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.4px;
    padding: 3px 8px;
    border-radius: 99px;
    text-transform: uppercase;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
}
.vw-pop-dur {
    position: absolute;
    bottom: 7px;
    right: 8px;
    background: rgba(2, 6, 23, 0.82);
    color: #e2e8f0;
    font-size: 9.5px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 5px;
}
.vw-pop-watched {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #f59e0b;
    color: #0f172a;
    font-size: 9px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
}
.vw-pop-body { padding: 10px 12px 12px; }
.vw-pop-title {
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.35;
    color: #f8fafc;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.vw-pop-sub {
    margin-top: 5px;
    font-size: 10.5px;
    color: #94a3b8;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 5px;
}
.vw-pop-sub i { color: #38bdf8; font-size: 10px; }
.vw-pop-cta {
    margin-top: 9px;
    width: 100%;
    border: none;
    border-radius: 8px;
    padding: 7px 10px;
    background: linear-gradient(90deg, #0ea5e9, #2563eb);
    color: #ffffff;
    font-size: 11px;
    font-weight: 800;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
}

/* ── Dark-glass Leaflet Zoom Controls ── */
.leaflet-control-zoom {
    border: 1px solid rgba(255, 255, 255, 0.14) !important;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45) !important;
    border-radius: 10px !important;
    overflow: hidden;
}
.leaflet-control-zoom-in,
.leaflet-control-zoom-out {
    width: 32px !important;
    height: 32px !important;
    line-height: 30px !important;
    font-size: 15px !important;
    color: #f1f5f9 !important;
}
.leaflet-control-attribution { display: none !important; }
.leaflet-bar a {
    background: rgba(15, 23, 42, 0.78) !important;
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid rgba(255, 255, 255, 0.1) !important;
    color: #f1f5f9 !important;
}
.leaflet-bar a:hover {
    background: rgba(30, 41, 59, 0.96) !important;
    color: #38bdf8 !important;
}
</style>

<style scoped>
.map-view-wrapper { width: 100%; height: 100%; position: relative; background: #262626; }
#map { width: 100%; height: 100%; background: #262626; }
.floating-controls {
    position: absolute;
    bottom: 20px;
    left: 16px;
    z-index: 2000;
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.map-btn {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(15, 23, 42, 0.78);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: #f1f5f9;
    cursor: pointer;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.85rem;
    transition: all 0.2s ease;
}
.map-btn:hover {
    background: rgba(30, 41, 59, 0.96);
    border-color: rgba(56, 189, 248, 0.55);
    color: #38bdf8;
    transform: translateY(-1px);
}
.dice-btn { color: #38bdf8; }
</style>
