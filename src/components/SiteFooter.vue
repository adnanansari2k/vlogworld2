<script setup>
import { actions } from '../stores/vlogStore';

const goTab = (tab) => {
  actions.setFilter(tab);
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
</script>

<template>
  <footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-brand">
        <span class="footer-mark" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="22" height="22">
            <rect width="64" height="64" rx="16" fill="#0284C7" />
            <circle cx="32" cy="32" r="20" fill="none" stroke="rgba(255,255,255,0.36)" stroke-width="2.5" />
            <path d="M27 21.5L44 32L27 42.5V21.5Z" fill="#FFFFFF" />
          </svg>
        </span>
        <p class="footer-copy">
          &copy; {{ new Date().getFullYear() }} <strong>VlogWorld</strong> &mdash; Motorcycle Travel Routes &amp; Adventure Vlogs
        </p>
      </div>

      <nav class="footer-nav" aria-label="Footer navigation">
        <button type="button" class="footer-link" @click="goTab('All')">All Videos</button>
        <button type="button" class="footer-link" @click="goTab('Series')">Series</button>
        <button type="button" class="footer-link" @click="goTab('Bookmarked')">Saved</button>
        <button type="button" class="footer-link" @click="goTab('History')">Watched</button>
        <a href="/about.html" class="footer-link">About</a>
      </nav>
    </div>
  </footer>
</template>

<style scoped>
.site-footer {
  margin-top: auto;
  border-top: 1px solid var(--border);
  background: var(--bg-canvas);
}

.footer-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px 24px;
  padding-block: 24px;
}

.footer-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.footer-mark {
  display: flex;
  border-radius: 6px;
  overflow: hidden;
  flex-shrink: 0;
}

.footer-copy {
  margin: 0;
  font-size: 0.85rem;
  color: var(--ink-muted);
}

.footer-copy strong {
  color: var(--ink-secondary);
  font-weight: 700;
}

.footer-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
}

.footer-link {
  background: none;
  border: none;
  padding: 4px 0;
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--ink-secondary);
  transition: color 0.15s var(--ease);
}

.footer-link:hover {
  color: var(--accent-hover);
}

@media (max-width: 639px) {
  .footer-inner {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    padding-block: 20px;
  }
}
</style>
