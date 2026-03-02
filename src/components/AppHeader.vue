<script setup>
import { ref } from 'vue';
import { store, getters, actions } from '../stores/vlogStore';
import AdminUploader from './AdminUploader.vue';

const showAdmin = ref(false);
console.log(5)
</script>

<template>
    <header class="header">
      bj
        <div class="logo" @click="actions.resetFilters">
            <i class="fa-solid fa-earth-americas" style="color:var(--accent); font-size:0.85rem;"></i>
            <span>VlogWorldd</span>
        </div>
        <div class="header-right">
            <button class="admin-btn" @click="showAdmin = true" title="Data Manager">
                <i class="fa-solid fa-database"></i>
            </button>
            <button class="passport-btn" @click="store.showPassport = true">
                <i class="fa-solid fa-passport"></i>
                <span>{{ getters.collectedCount }}</span>
            </button>
        </div>
    </header>

    <Teleport to="body">
        <AdminUploader v-if="showAdmin" @close="showAdmin = false" />
    </Teleport>
</template>

<style scoped>
.header {
    grid-column: 1 / -1; grid-row: 1;
    background: rgba(255,255,255,0.95);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--border);
    display: flex; justify-content: space-between; align-items: center;
    padding: 0 16px; z-index: 50; height: 24px;
}
.logo { font-weight: 800; font-size: 0.60rem; cursor: pointer; display: flex; gap: 6px; align-items: center; color: #0f172a; }
.header-right { display: flex; align-items: center; gap: 6px; }
.admin-btn {
    background: #f1f5f9; border: 1px solid #e2e8f0; color: #475569;
    width: 26px; height: 26px; border-radius: 8px; font-size: 0.68rem;
    cursor: pointer; display: flex; align-items: center; justify-content: center;
    transition: background 0.15s, color 0.15s;
}
.admin-btn:hover { background: #0f172a; color: white; border-color: #0f172a; }
.passport-btn {
    background: #fffbeb; border: 1px solid #fcd34d; color: #92400e;
    padding: 3px 0px; border-radius: 20px; font-weight: 700; font-size: 0.72rem;
    cursor: pointer; display: flex; align-items: center; gap: 5px; transition: 0.2s;
}
.passport-btn:hover { background: #fef3c7; }
</style>