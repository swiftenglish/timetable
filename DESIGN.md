# Swift English staff timetable

## Purpose
A read-only school operations tool for teachers and coordinators. Preserve the Swift identity, logo, Atkinson Hyperlegible typography, original teaching colours and existing data contracts. The timetable is the interface; chrome supports it rather than competing with it.

## Layout
- Home: current and next confirmed lesson, then today's lessons and change information.
- My week: personal list or calendar; calendar subscription after the schedule.
- Master: a five-day room grid on wide screens, single-day grid on narrow screens by default. Both modes are available at any size. Weekday controls, selected day and density choices are persistent while browsing the grid. A semantic day table provides a readable alternative.
- Free rooms: labelled day, time and duration controls; unavailable or uncertain bookings are never offered as free.
- Checks: operational warnings and source details. The shared sync bar reports source freshness in every view.

## Visual system
Light, dark, system and Material themes use common semantic palette roles (paper, surface, ink, muted, line, control-line, mine, now, chg). Keep one type family, tabular time numerals, 4/8/12/16px spacing for shared controls, and shared radius tokens. Use at least 44px controls; compact timetable cells deliberately represent actual time, so the day table is the non-grid alternative. Comfortable cells are 132px wide and 52px per half-hour, compact 92px wide and 32px per half-hour. Retain the actual lesson colours and computed contrasting foregrounds. All status meanings must have text or non-colour cues. The app header places the existing logo, Timetable label and Appearance control in one row. Master uses a shared week selector, one surface for view and density controls, low-emphasis weekday buttons and a restrained lesson-list disclosure. Only selected controls use the accent treatment. Keep touch targets at least 44px; on very narrow screens the two Master control groups stack. Subtle cell corner radii do not change lesson placement, duration, source colours or calculated contrast.

## Privacy and reliability
Only structured lesson identifiers are published, not appended free-text annotations. Keep unknown unstructured labels generic and review their source. Preserve internal annotations needed for lesson classification. Do not equate browser fetch time with source-scan time. Keep saved data and truthful stale/offline states. Avoid forcing viewport zoom in desktop mode; contain grid scrolling.

## Swift Motion v1.1

The shared timing values are 100ms feedback, 160ms state changes, 180ms menus and 220ms panel/dialog entrances with cubic-bezier(.16,1,.3,1). Home/My week/Master navigation and List/Calendar retain their selected fills and use a small animated selection mark. Master view, week and weekday controls use stationary press feedback rather than animating replaced grid content. Refresh exposes real busy state and a single finite icon turn; cached data, error and offline labels remain truthful. Native lesson details and Appearance disclosures use brief entrances. Optional movement is enabled only with no reduced-motion preference. Theme colours switch immediately. No fake skeletons, new library, changes to lesson colours, data handling, grid geometry or navigation behaviour. Offline shell cache is versioned with the release. Motion v1.1 preserves the subsequent Master grid visual polish.

## Master grid visual polish

Time tick markers align to half-hour boundaries; the first label stays inside the grid. Room headings use the existing bold type weight. Empty grid lines are slightly quieter while day dividers remain distinct. Transparent one-pixel event borders provide visual separation without changing lesson bounds, clickable area, source fill colours or dashed uncertainty cues. Comfortable lesson rows receive a one-pixel text separation; compact density is unchanged. No current-time indicator or new animation is introduced in this pass. Offline shell version updated.

## Source maintenance

The editable stylesheet and JavaScript now live in `src/`; `index.html` is generated with `node scripts/build-frontend.cjs`. Preserve cascade order and the existing design tokens. See `docs/frontend-architecture.md` for responsibility boundaries and release checks.
