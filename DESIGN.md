# Swift English staff timetable

## Purpose
A read-only school operations tool for teachers and coordinators. Preserve the Swift identity, logo, Atkinson Hyperlegible typography, original teaching colours and existing data contracts. The timetable is the interface; chrome supports it rather than competing with it.

## Layout
- Home: current and next confirmed lesson, then today's lessons and change information.
- My week: personal list or calendar; calendar subscription after the schedule.
- Master: a five-day room grid on wide screens, single-day grid on narrow screens by default. Both modes are available at any size. Weekday controls stay visible; grid density lives in a compact native View options disclosure which closes on outside consultation gestures. Device-local bounded browsing state preserves the selected weekday and grid position for each week, mode and density. Automatic refreshes patch only changed Master nodes, keeping the scroll viewport and unchanged lessons intact. Personal calendar refreshes ignore source-timestamp-only updates. A semantic day table provides a readable alternative.
- Free rooms: labelled day, time and duration controls; unavailable or uncertain bookings are never offered as free.
- Checks: operational warnings and source details. The shared sync bar reports source freshness in every view.

## Visual system
Light, dark, system and Material themes use common semantic palette roles (paper, surface, ink, muted, line, control-line, mine, now, chg). Keep one type family, tabular time numerals, 4/8/12/16px spacing for shared controls, and shared radius tokens. Use at least 44px controls; compact timetable cells deliberately represent actual time, so the day table is the non-grid alternative. Comfortable cells are 132px wide and 52px per half-hour, compact 92px wide and 32px per half-hour. Retain the actual lesson colours and computed contrasting foregrounds. All status meanings must have text or non-colour cues. The app header places the existing logo, Timetable label and Appearance control in one row. Master uses a shared week selector, one surface for view and density controls, low-emphasis weekday buttons and a restrained lesson-list disclosure. Only selected controls use the accent treatment. Keep touch targets at least 44px; on very narrow screens the two Master control groups stack. Subtle cell corner radii do not change lesson placement, duration, source colours or calculated contrast.

## Privacy and reliability
Only structured lesson identifiers are published, not appended free-text annotations. Keep unknown unstructured labels generic and review their source. Preserve internal annotations needed for lesson classification. Do not equate browser fetch time with source-scan time. Keep saved data and truthful stale/offline states. Avoid forcing viewport zoom in desktop mode; contain grid scrolling.
