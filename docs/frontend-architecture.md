# Frontend architecture

Edit the source in `src/`, not the generated `index.html`.

| Source | Responsibility |
|---|---|
| `index.template.html` | HTML structure, assets and existing Apps Script endpoint |
| `styles.css` | Consolidated stylesheet; original responsive and theme cascade |
| `validation.js` | API envelope checks, public lesson identifiers, privacy sanitisation, validation-summary compatibility |
| `data.js` | HTTP retrieval and local timetable cache |
| `model.js` | Lesson identity, personal teaching selection, change detection and shared helpers |
| `render.js` | DOM presentation, status, checks, personal views and Master grid |
| `app.js` | Shared state, event wiring, refresh orchestration and startup |

Run `node scripts/build-frontend.cjs` after edits, then `node scripts/build-frontend.cjs --check`. The generated single HTML file is committed and served directly by GitHub Pages; no framework, bundler dependency or deployment infrastructure is added. The existing offline service worker still caches a single HTML shell. Bump its shell version when changing frontend releases. CI checks the generated output and runs the existing regression suites plus the architecture and motion tests.

The build concatenates declaration-only sources before the controller; they share the existing browser-script scope, and are not independently loaded ES modules. This is intentionally a small separation rather than an application rewrite. The controller remains responsible for coordinating data arrival and rendering. The Apps Script `Code.gs` remains the authoritative source for parsing and validation, and its single-file deployment is unchanged.

CSS cleanup removes 40 earlier declarations superseded by later simple declarations for the same selector and conditional scope; complex fallbacks, selectors, theme and motion rules remain ordered. Future CSS changes should edit the existing owning rule rather than append a new override where possible. Visual browser comparison is still required before release.
