<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { store, actions } from '../stores/vlogStore';

const searchInput = ref(null);

const onSearchInput = (e) => {
  actions.setSearch(e.target.value);
};

const clearSearch = () => {
  actions.setSearch('');
  searchInput.value?.focus();
};

const goHome = (e) => {
  // Let modified/middle clicks open fresh tab naturally
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  actions.resetAllFilters();
  actions.setFilter('All');
};

const onGlobalKeydown = (e) => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (store.adminModalOpen) return;
  const tag = e.target?.tagName?.toLowerCase();
  const isEditable =
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    e.target?.isContentEditable;
  if (isEditable) return;
  e.preventDefault();
  searchInput.value?.focus();
  searchInput.value?.select();
};

const onSearchKeydown = (e) => {
  if (e.key === 'Escape') {
    if (store.searchQuery) {
      actions.setSearch('');
    } else {
      searchInput.value?.blur();
    }
  }
};

const surpriseMe = () => {
  actions.getRandomVideo();
};

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
});
</script>

<template>
  <header class="site-header">
    <div class="container header-inner">
      <!-- Brand Logo -->
      <a
        href="/"
        class="brand-link"
        aria-label="VlogWorld Home"
        @click="goHome"
      >
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="32" height="32">
            <rect width="64" height="64" rx="16" fill="#0284C7" />
            <circle cx="32" cy="32" r="20" fill="none" stroke="rgba(255,255,255,0.36)" stroke-width="2.5" />
            <path d="M27 21.5L44 32L27 42.5V21.5Z" fill="#FFFFFF" />
          </svg>
        </span>
        <span class="brand-name font-editorial">VlogWorld</span>
      </a>

      <!-- Wide Pill Search -->
      <div class="search-wrap" role="search">
        <svg
          class="search-icon"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          id="site-search-input"
          ref="searchInput"
          type="search"
          class="search-input"
          :value="store.searchQuery"
          placeholder="Search videos, creators, countries..."
          aria-label="Search motorcycle travel vlogs"
          autocomplete="off"
          @input="onSearchInput"
          @keydown="onSearchKeydown"
        />
        <button
          v-if="store.searchQuery"
          type="button"
          class="search-clear"
          aria-label="Clear search"
          @click="clearSearch"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <kbd v-else class="search-hint" aria-hidden="true">/</kbd>
      </div>

      <!-- Right Actions -->
      <div class="header-actions">
        <button
          id="btn-surprise-me"
          type="button"
          class="header-btn surprise-btn"
          :disabled="!store.videos.length"
          aria-label="Play a random video"
          title="Surprise me with a random episode"
          @click="surpriseMe"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="16 3 21 3 21 8" />
            <line x1="4" y1="20" x2="21" y2="3" />
            <polyline points="21 16 21 21 16 21" />
            <line x1="15" y1="15" x2="21" y2="21" />
            <line x1="4" y1="4" x2="9" y2="9" />
          </svg>
          <span class="btn-label">Surprise Me</span>
        </button>

        <button
          id="btn-open-admin"
          type="button"
          class="header-btn admin-btn"
          :aria-label="store.isAdminAuthed ? 'Open Admin panel (signed in)' : 'Open Admin panel'"
          :title="store.isAdminAuthed ? 'Admin panel (signed in)' : 'Admin panel'"
          @click="actions.openAdmin()"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span class="btn-label">Admin</span>
          <span v-if="store.isAdminAuthed" class="auth-dot" aria-hidden="true"></span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.site-header {
  position: sticky;
  top: 0;
  z-index: 200;
  background: rgba(250, 250, 248, 0.92);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
}

.header-inner {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 20px;
  min-height: var(--header-height);
  padding-block: 10px;
}

.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  border-radius: var(--radius-md);
  padding: 2px 4px 2px 0;
  flex-shrink: 0;
  transition: opacity 0.15s var(--ease);
}

.brand-link:hover {
  opacity: 0.88;
}

.brand-mark {
  display: flex;
  border-radius: 9px;
  overflow: hidden;
  box-shadow: 0 2px 6px rgba(2, 132, 199, 0.24);
  flex-shrink: 0;
}

.brand-name {
  font-size: 1.28rem;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--ink);
  line-height: 1;
}

.search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  max-width: 580px;
  justify-self: center;
}

.search-icon {
  position: absolute;
  left: 16px;
  color: var(--ink-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 42px;
  padding: 0 42px 0 44px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  color: var(--ink);
  font-size: 0.92rem;
  font-weight: 500;
  box-shadow: var(--shadow-xs);
  transition: border-color 0.18s var(--ease), box-shadow 0.18s var(--ease),
    background-color 0.18s var(--ease);
  -webkit-appearance: none;
}

.search-input::placeholder {
  color: var(--ink-muted);
  font-weight: 400;
}

.search-input::-webkit-search-cancel-button {
  display: none;
}

.search-input:hover {
  border-color: var(--border-strong);
}

.search-input:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.search-clear {
  position: absolute;
  right: 9px;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s var(--ease), color 0.15s var(--ease);
}

.search-clear:hover {
  background: var(--bg-hover);
  color: var(--ink);
}

.search-hint {
  position: absolute;
  right: 12px;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--ink-muted);
  font-family: inherit;
  font-size: 0.72rem;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.header-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 38px;
  padding: 0 14px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-size: 0.86rem;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--shadow-xs);
  transition: background-color 0.16s var(--ease), border-color 0.16s var(--ease),
    color 0.16s var(--ease), transform 0.14s var(--ease);
}

.header-btn:hover:not(:disabled) {
  background: var(--bg-subtle);
  border-color: var(--border-strong);
  color: var(--ink);
}

.header-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.header-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.surprise-btn:hover:not(:disabled) {
  background: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-hover);
}

.admin-btn {
  color: var(--ink-muted);
}

.auth-dot {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--bg-surface);
}

/* Tablet */
@media (max-width: 820px) {
  .header-inner {
    gap: 12px;
  }

  .admin-btn .btn-label {
    display: none;
  }

  .admin-btn {
    width: 38px;
    padding: 0;
  }

  .search-hint {
    display: none;
  }
}

/* Mobile wrap: clean 2-row header, zero horizontal clipping */
@media (max-width: 639px) {
  .header-inner {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto auto;
    gap: 10px 12px;
    padding-block: 10px 12px;
  }

  .brand-link {
    grid-column: 1;
    grid-row: 1;
  }

  .header-actions {
    grid-column: 2;
    grid-row: 1;
  }

  .search-wrap {
    grid-column: 1 / -1;
    grid-row: 2;
    max-width: none;
  }

  .search-input {
    height: 40px;
    font-size: 0.9rem;
  }

  .surprise-btn .btn-label {
    display: inline;
  }

  .surprise-btn {
    padding: 0 12px;
    font-size: 0.82rem;
    height: 36px;
  }

  .admin-btn {
    width: 36px;
    height: 36px;
    padding: 0;
  }

  .brand-name {
    font-size: 1.18rem;
  }
}

@media (max-width: 380px) {
  .surprise-btn .btn-label {
    display: none;
  }

  .surprise-btn {
    width: 36px;
    padding: 0;
  }
}
</style>
