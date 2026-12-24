# VlogWorld

A fast, light-theme editorial video library for **motorcycle travel routes and adventure vlogs**. Browse curated series episode by episode, search and filter by creator, country, season, terrain, difficulty, or weather, and watch with a dedicated YouTube-style player page and ride stats.

## Features

- **Clean Light Editorial UI**: Warm off-white canvas (`#FAFAF8`), crisp white cards, ocean/sky blue accent (`#0284C7`), responsive 16:9 grid (24 videos initial + Load More).
- **Series & Journeys**: Multi-episode playlists grouped with episode progress bars and an Up Next sidebar.
- **Dedicated Watch Page (`?v=<youtube_id>`)**: 16:9 `youtube-nocookie.com` embed, auto-hidden Ride Stats card, description & trip notes, Save/Watched toggles, Share link, and Up Next / Series Episodes sidebar.
- **Search, Filters & Deep Links**: Instant search (`?q=`), tabs (`All Videos`, `Series`, `Saved`, `Watched`), Creator & Country dropdowns, Sort (`Newest`, `Oldest`, `Shortest`, `Longest`, `Episode Order`), Experience popover, and `Surprise Me` random video button.
- **Anonymous Sync**: Watch progress and bookmarks stored in Firebase Firestore via anonymous authentication, plus local `localStorage` history.
- **5-Tab Admin Panel**: Protected by `/api/admin-auth` (12h HMAC-SHA256 bearer token) with:
  - **YouTube Sync** (playlist/channel import with duplicate detection; works fast without Gemini!)
  - **Manage Videos** (browse, search, edit, delete individual episodes)
  - **JSON Upload** (bulk import)
  - **Clean Series** (preview and delete all episodes matching a selected `series_id`)
  - **Validate** (check data completeness)

## Tech Stack

- Vue 3.5 (Composition API `<script setup>`) + Vite 7
- Firebase 12.8 Firestore + Anonymous Auth
- Netlify Functions (`netlify/functions/admin-auth.mjs`, `netlify/functions/youtube-sync.mjs`)

## Environment Variables

Configure these in Netlify (**Site configuration → Environment variables**) or in a local `.env` when running via Netlify CLI:

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Yes (for Admin) | Signs 12-hour HMAC admin bearer tokens in `/api/admin-auth`. |
| `YOUTUBE_API_KEY` | Yes (for Sync) | Fetches playlists, channels, titles, descriptions, and durations via YouTube Data API v3. |
| `GEMINI_API_KEY` | No (Optional) | If set, enhances metadata extraction; if omitted, YouTube Sync automatically uses the built-in title/description parser. |

See `.env.example` for a quick template.

## Local Development

```sh
npm install
npm run dev
```

Build for production:

```sh
npm run build
npm run preview
```

## Testing

Core utilities and Netlify Function handlers have zero-dependency unit tests powered by Node's built-in test runner:

```sh
node --test tests/core.test.mjs
```

## Deployment

Hosted on Netlify. Push to the connected GitHub repository or open a pull request to trigger automatic deploy previews (`netlify.toml` handles Vite build output and `/api/*` function redirects).

## YouTube Sync Notes

- Geocoding via Nominatim is **skipped by default** for fast imports. Pass `geocode: true` in the request body only if you explicitly need coordinates resolved server-side.
- Each synced draft preserves the trimmed YouTube `description` (up to 1,500 chars) and populates `series_info.name` alongside regex-extracted `city` and `country` fields.
