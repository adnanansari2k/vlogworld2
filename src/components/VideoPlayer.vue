<script setup>
import { ref, reactive } from 'vue';
import { store, actions } from '../stores/vlogStore';
import PlayerBody from './PlayerBody.vue';

// â”€â”€ Admin / Edit â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const showEditModal = ref(false);
const editForm = reactive({
    title: '', city: '', country: '',
    lat: 0, lng: 0, order: 0,
    distance_km: 0, elevation_max: 0,
    route_start_city: '', route_start_lat: 0, route_start_lng: 0,
});

const ADMIN_PASS = 'admin123';
const verifyAction = (cb) => {
    const p = prompt('Admin Password:');
    if (p === ADMIN_PASS) cb(); else alert('Invalid password');
};

const openEdit = () => {
    verifyAction(() => {
        const v = store.currentVideo;
        editForm.title         = v.title;
        editForm.city          = v.location?.city    || '';
        editForm.country       = v.location?.country || '';
        editForm.lat           = v.location?.lat     || 0;
        editForm.lng           = v.location?.lng     || 0;
        editForm.elevation_max = v.elevation?.max_m  || 0;
        editForm.distance_km   = v.distance_km       || 0;
        editForm.order         = v.series_info?.order || 0;
        editForm.route_start_city = v.route_start?.city             || '';
        editForm.route_start_lat  = v.route_start?.coordinates?.[0] || 0;
        editForm.route_start_lng  = v.route_start?.coordinates?.[1] || 0;
        showEditModal.value = true;
    });
};

const saveEdit = () => {
    const v = store.currentVideo;
    const payload = {
        title:       editForm.title,
        distance_km: Number(editForm.distance_km),
        location: {
            ...(v.location || {}),
            city:    editForm.city,
            country: editForm.country,
            lat:     Number(editForm.lat),
            lng:     Number(editForm.lng),
        },
        elevation:   { max_m: Number(editForm.elevation_max) },
        route_start: {
            city:        editForm.route_start_city,
            coordinates: [Number(editForm.route_start_lat), Number(editForm.route_start_lng)],
        },
    };
    if (v.series_info) {
        payload.series_info = { ...v.series_info, order: Number(editForm.order) };
    }
    actions.updateVideo(v.id, payload);
    showEditModal.value = false;
};
</script>

<template>
    <div class="player-modern" v-if="store.currentVideo">

        <!-- Header -->
        <div class="player-header">
            <button class="btn-back" @click="actions.closeVideo">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                Back
            </button>
            <div class="admin-tools">
                <button class="tool-icon" @click="openEdit" title="Edit">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="tool-icon del" @click="() => verifyAction(() => actions.deleteVideo(store.currentVideo.id))" title="Delete">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                </button>
            </div>
        </div>

        <!-- Body (video + stats + actions + description + up next) -->
        <PlayerBody />

        <!-- Edit modal -->
        <div v-if="showEditModal" class="modal-overlay">
            <div class="edit-card">
                <h3>Update Episode</h3>
                <input v-model="editForm.title" placeholder="Title">
                <div class="grid-row">
                    <input v-model="editForm.city"    placeholder="City">
                    <input v-model="editForm.country" placeholder="Country">
                </div>
                <div class="grid-row">
                    <input v-model="editForm.lat" placeholder="Lat">
                    <input v-model="editForm.lng" placeholder="Lng">
                </div>
                <div class="grid-row">
                    <input v-model="editForm.distance_km"   type="number" placeholder="Distance (km)">
                    <input v-model="editForm.elevation_max" type="number" placeholder="Max Elevation (m)">
                </div>
                <input v-model="editForm.order" type="number" placeholder="Episode Order">
                <div class="edit-section-label">Route Start (Previous Location)</div>
                <input v-model="editForm.route_start_city" placeholder="Route Start City">
                <div class="grid-row">
                    <input v-model="editForm.route_start_lat" placeholder="Start Lat">
                    <input v-model="editForm.route_start_lng" placeholder="Start Lng">
                </div>
                <div class="edit-actions">
                    <button class="btn-cancel" @click="showEditModal = false">Cancel</button>
                    <button class="btn-save"   @click="saveEdit">Save</button>
                </div>
            </div>
        </div>

    </div>
</template>

<style scoped>
* { box-sizing: border-box; }
.player-modern { height: 100%; display: flex; flex-direction: column; background: #fff; overflow: hidden; }

.player-header { padding: 10px 16px; border-bottom: 1px solid #f1f5f9; display: flex; justify-content: space-between; align-items: center; background: white; z-index: 20; flex-shrink: 0; }
.btn-back { background: none; border: none; color: #3b82f6; font-weight: 700; cursor: pointer; display: flex; align-items: center; gap: 5px; font-size: 0.85rem; padding: 0; }
.admin-tools { display: flex; gap: 4px; }
.tool-icon { background: none; border: none; color: #c8d3de; cursor: pointer; padding: 6px; border-radius: 8px; display: flex; align-items: center; justify-content: center; transition: color 0.15s, background 0.15s; }
.tool-icon:hover { color: #64748b; background: #f1f5f9; }
.tool-icon.del:hover { color: #ef4444; background: #fef2f2; }

.modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.75); z-index: 5000; display: flex; align-items: center; justify-content: center; padding: 20px; }
.edit-card { background: white; padding: 24px; border-radius: 20px; width: 100%; max-width: 400px; display: flex; flex-direction: column; gap: 12px; max-height: 90vh; overflow-y: auto; }
.edit-card h3 { margin: 0 0 4px; font-size: 1rem; font-weight: 800; color: #0f172a; }
.edit-card input { width: 100%; padding: 11px 12px; border-radius: 10px; border: 1.5px solid #e2e8f0; font-size: 0.88rem; color: #0f172a; outline: none; transition: border-color 0.15s; }
.edit-card input:focus { border-color: #3b82f6; }
.grid-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.edit-section-label { font-size: 0.68rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.8px; margin-top: 4px; }
.edit-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.btn-cancel { background: #f1f5f9; border: none; color: #64748b; font-weight: 700; font-size: 0.85rem; padding: 10px 18px; border-radius: 10px; cursor: pointer; }
.btn-save { background: #3b82f6; border: none; color: white; font-weight: 700; font-size: 0.85rem; padding: 10px 18px; border-radius: 10px; cursor: pointer; }
</style>