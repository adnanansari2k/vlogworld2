<script setup>
import { watchEffect } from 'vue';
import { store, actions, getters } from './stores/vlogStore';
import SiteHeader from './components/SiteHeader.vue';
import FilterBar from './components/FilterBar.vue';
import SeriesGrid from './components/SeriesGrid.vue';
import FeedList from './components/FeedList.vue';
import VideoPlayer from './components/VideoPlayer.vue';
import SiteFooter from './components/SiteFooter.vue';
import AdminUploader from './components/AdminUploader.vue';

// Note: vlogStore automatically calls actions.verifyAdminSession() during init
// when a saved session token exists. Keep document.title aligned with active view.
watchEffect(() => {
  if (store.currentVideo?.title) {
    document.title = `${store.currentVideo.title} — VlogWorld`;
  } else if (store.activeSeriesId && getters.activeSeries.value?.title) {
    document.title = `${getters.activeSeries.value.title} — VlogWorld`;
  } else {
    document.title = 'VlogWorld — Motorcycle Travel Routes & Adventure Vlogs';
  }
});
</script>

<template>
  <div class="app-layout">
    <SiteHeader />

    <main class="app-main">
      <!-- Firestore Error Banner -->
      <div v-if="store.loadError" class="container error-banner-wrap">
        <div class="error-banner" role="alert">
          <div class="error-copy">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{{ store.loadError }}</span>
          </div>
          <button type="button" class="vw-btn vw-btn-danger retry-btn" @click="actions.retryLoad()">
            Retry
          </button>
        </div>
      </div>

      <!-- Watch Page -->
      <VideoPlayer v-if="store.currentVideo" />

      <!-- Browse View -->
      <template v-else>
        <FilterBar />
        <SeriesGrid v-if="store.filter === 'Series' && !store.activeSeriesId" />
        <FeedList v-else />
      </template>
    </main>

    <SiteFooter />

    <AdminUploader v-if="store.adminModalOpen" @close="actions.closeAdmin()" />
  </div>
</template>

<style scoped>
.app-layout {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-canvas);
}

.app-main {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}

.error-banner-wrap {
  padding-top: 16px;
}

.error-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--danger-border);
  background: var(--danger-soft);
  color: var(--danger);
}

.error-copy {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.9rem;
  font-weight: 600;
}

.error-copy svg {
  flex-shrink: 0;
}

.retry-btn {
  min-height: 34px;
  padding: 0 14px;
  font-size: 0.84rem;
}
</style>