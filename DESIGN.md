# Design

## Source of truth

- **Status:** Active
- **Last refreshed:** 2026-12-26 (the look moved to the VaultWares Redesign)
- **Primary product surfaces:** Desktop Electron app (Windows primary). Top-level tabs: **Files** | **Debrids** (the Photos tab moved to vault-photos, Tue 15 Dec 2026). Music, streaming and the photo library have their own apps (vault-music, vault-streaming, vault-photos).
- **Evidence reviewed:**
  - `README.md` — product goals, feature set, FFmpeg docs
  - `index.html` — DOM structure, navigation hierarchy, player modal, empty states
  - `index.css` — component primitives, animation tokens, player layout, responsive breakpoints
  - `vaultwares-themes/vaultwares-redesign/` — the design system: tokens, fonts, icons, components
  - `ROADMAP.md` — active feature backlog, open UI polish items
  - `.Jules/palette.md` — accessibility micro-UX decisions and patterns

## Brand

- **Personality:** Calm, precise, human, technically rigorous. Privacy-first security tooling that does not fear-monger.
- **Trust signals:** Explicit data handling copy ("We do not track you. Here is what we store, and why."), offline-first local processing, clean institutional typography.
- **Avoid:** Pure black + neon green, Matrix/terminal aesthetic for product chrome, military-grade encryption copy, hacker-coded jargon, alarming surveillance-justifying language.

## Product goals

- **Goals:**
  1. Be the desktop file manager and video player for the local media vault.
  2. Put local AI workflows (Whisper/NeMo, ESRGAN) one right-click away.
  3. Maintain file-explorer-grade power while remaining visually approachable.
- **Non-goals:**
  1. Not a generic video player — file management and metadata richness are first-class.
  2. Not a streaming-only app — local files are the primary source of truth.
  3. Not a social/sharing platform — no user accounts, no cloud upload. **The clip function will eventually integrate sharing clips**
- **Success signals:** Users can browse, play, clip, upscale and translate without leaving the app. The UI feels fast on directories with thousands of items.

## Personas and jobs

- **Primary personas:**
  1. **The Media Hoarder** — Large local libraries, values metadata, cover art, and organization. Wants Plex/Jellyfin compatibility without a server setup.
  2. **The Hardware Power User** — Wants GPU-accelerated upscaling, audio normalization, and AI transcription without CLI knowledge.
- **User jobs:**
  - Browse and manage files (cut/copy/paste/zip/rename/properties).
  - Watch local videos with clipping, subtitle generation, and upscaling.
  - Organize favorites, collections and albums.
- **Key contexts of use:**
  - Full-screen desktop usage (keyboard-heavy).
  - Background streaming while doing other work (PiP mode).
  - Large monitor, grid-heavy browsing.

## Information architecture

- **Primary navigation:** Horizontal top tabs in the draggable titlebar: Files | Debrids.
- **Core routes/screens:**
  1. **Files Tab** — File grid, toolbar (browse/refresh/search/filter/sort), sub-nav pills (All Files / Collections). Favorites is a default collection (heart icon, colored like all other collections).
  3. **Debrids Tab** — Browses the M3U playlists that the debrid pipeline writes; opening an entry plays it in the video player.
  4. **Video Player Modal** — Full-screen overlay with custom controls, seek bar, speed/subtitle/quality menus, PiP toggle, clip export.
  5. **Photo Editor Modal** — Fullscreen modal with tools on bottom and left, large canvas on the right. Filmstrip for folder navigation.
- **Content hierarchy:**
  - Titlebar (drag region) > Top Tabs > Toolbar / Sub-Nav > Main Grid / Content > Status Bar.
  - Player modal is a fixed overlay above everything (`z-index: 10000`).
  - Photo Editor modal overlays at `z-index: 10001`.
  - The Settings panel floats above all (`z-index: 100002`).

## Design principles

- **Two looks, one set of names:** Settings > Look switches between the VaultWares Redesign (dark, the default) and
  vaultnoir's light theme (4.8.0). Both give values to the same `--vwr-*` names, so a screen never asks which one is on.
- **Cards are the atomic unit:** File cards, streaming cards, and album art all share the same 8px radius, border and hover. Consistency here reduces cognitive load across tabs.
- **Hover effects are tab-specific:** Files and Debrids each have their own hover affordance.
- **Progressive disclosure for power:** Basic users see a clean grid. Power users discover keyboard shortcuts, context menus, clip export, and hardware AI workflows.
- **Performance is a design feature:** The grid must remain responsive with thousands of items. Lazy previews, idle FFmpeg pipelines, and virtualized scrolling are expected.

## Visual language

The look is the **VaultWares Redesign**: `vaultwares-themes/vaultwares-redesign/` (its README has the rules). The other
look is vaultnoir's light theme: `node scripts/gen-look.js` writes `css/look-vaultnoir.css` from its tokens, never edit
it by hand. What lies over a video or a picture stays dark in both. The accent is for what can be clicked or is chosen,
never for titles or labels: in vaultnoir it is red, and reads as an error there.

- **Color:** only `--vwr-*` tokens, never a raw hex. Violet acts (buttons, the chosen tab, selection), gold signs
  (favorites, in the library). A filled button is `--ve-act`, orchid to blue, always with `--vwr-on-violet` text.
  Over a video or a picture: `--vwr-media`, `--vwr-media-scrim`, `--vwr-on-media`. Behind a window: `--vwr-scrim`.
  The app's own names start with `--ve-` and live at the top of `index.css`.
- **Typography:** titles in Pridi (`--vwr-font-title`), everything else in Google Sans Flex (`--vwr-font-text`), and
  JetBrains Mono (`--vwr-font-data`) only for data: lengths, sizes, paths. Normal case, no letter-spacing, 12px at least.
- **Shape:** controls 4px, cards 8px, windows 12px. Cards sit 16px apart. Depth comes from the surface steps and a
  1px line; the shadow is for windows and menus only.
- **Motion:** 150ms for a hover, 250ms for a panel. Nothing moves on hover except the thumbnail's slight zoom.
- **Icons:** the Redesign's set, 1.5px line, in `js/icons.js`, which `node scripts/gen-icons.js` writes from the
  submodule: never edit it by hand. No emoji as icons. The share and publish services keep their own logos and colours.
- **Thumbnails:** 16:9, `object-fit: cover`.

## Components

- **Existing components to reuse:**
  - `.file-card` — 8px radius, thumbnail container, filename clamp (2 lines), duration badge, size badge, checkbox overlay.
  - `.top-tab` / `.sub-nav-pill` — capsule pills for primary and secondary navigation.
  - `.theme-trigger` — the Settings button in the titlebar.
  - `.toast-container` / `.toast` — bottom-right notification stack with success/error variants.
  - Ask bar (`.ask-wrapper`, `.ask-chip`, `.ask-hit`) — a sentence box beside the file search; its answers take the grid's place, with removable "Read as" chips. No hover playback.
  - `.empty-state` — centered icon + heading + description + CTA button pattern.
  - Video player modal with `#custom-controls`, `#player-topbar`, seek bar, PiP overlay.
- **New/changed components (per ROADMAP):**
  - **Photo Editor Modal** — Fullscreen. Tools dock bottom and left. Canvas is spacious on the right. Filmstrip of folder photos at bottom.
  - Image viewer with zoom, crop, pan, gallery/slideshow modes.
- **Variants and states:**
  - Card: default, hover, selected, `.in-library` (gold border), `.fake-folder` (dashed border).
  - Button: default, hover (one surface step up), focus-visible (2px `--vwr-focus` outline, `outline-offset: 2px`), disabled (opacity 0.5).
  - Pill: active (filled accent), inactive (transparent border).
- **Token/component ownership:** the `vaultwares-themes` submodule owns the tokens; `index.css` owns the app's own rules.

## Accessibility

- **Priority note:** Responsive behavior and interaction polish are higher priority than accessibility. Accessibility improvements are deferred to final polish phase.
- **Target standard:** WCAG AA (4.5:1 body contrast minimum). Aim for AAA where possible on primary text.
- **Keyboard/focus behavior:**
  - All interactive elements must have `:focus-visible` outline (`2px solid var(--vwr-focus)`, `outline-offset: 2px`).
  - Custom dialogs must restore focus to trigger on close.
  - Custom modals (player, settings) need `tabindex="-1"` + programmatic `.focus()` on open.
  - Grid cards need `tabIndex="0"` and Space/Enter keydown handlers.
  - Hover-revealed children must also respond to `:focus-within`.
- **Contrast/readability:**
  - Text on any surface must exceed 4.5:1.
- **Screen-reader semantics:**
  - Loading overlays: `role="status"`, `aria-live="polite"`.
  - Custom modals: `role="dialog"`, `aria-modal="true"`, `aria-label`.
  - Icon-only buttons: `aria-label` + `title` tooltip for sighted users.
  - Sort/filter controls: `aria-label` on `<select>` and trigger buttons.
- **Reduced motion and sensory considerations:**
  - Respect `prefers-reduced-motion` for card entrance animations and spinner animations.
  - Audio visualizers should be decorative, not required for functionality.

## Responsive behavior

- **Supported breakpoints/devices:**
  - Primary: Desktop 1280px+ (large monitor grid browsing).
  - Secondary: Desktop 800–1279px (smaller window / laptop).
  - Minimum viable: 600px width (graceful degradation, not primary target).
- **Layout adaptations:**
  - Player controls: `@media (min-width: 800px)` shows full seek bar + time display; below 800px wraps controls and shows compact time labels.
  - Streaming toolbar: flex-wrap currently allowed, but ROADMAP wants compact single-row header.
  - Grid: `repeat(auto-fill, minmax(240px, 1fr))` adapts naturally.
- **Touch/hover differences:**
  - Hover previews (video trickplay) are desktop-only. Touch devices should tap-to-preview or skip.
  - Player idle auto-hide is mouse-movement based; touch should use a tap timer.

## Interaction states

- **Loading:** `.spinner` (48px, rotating border) + status message. Progress bar for directory scanning.
- **Empty:** `.empty-state` with icon, heading, description, and CTA button (e.g., "Browse Vault").
- **Error:** Toast notification with `.toast.error` border color. Console error messages in monospace for technical contexts.
- **Success:** Toast with `.toast.success` border color. Clipboard operations show a violet pill that fades upward.
- **Disabled:** `opacity: 0.5`, `cursor: not-allowed`, and `title` explaining why (e.g., "No folder selected").
- **Offline/slow network:** Not currently a distinct state. Open question: should Real-Debrid streams show buffering/retry UI?

## Content voice

- **Tone:** Calm, precise, human. Technical enough to be trustworthy, simple enough to not alienate.
- **Terminology:**
  - "Vault" = local file storage.
  - "Streaming" = TMDB discovery + cloud streams.
  - "Collections" = video groupings. "Playlists" = music groupings (no longer shown here; music lives in vault-music). "Albums" = photo groupings.
  - "Clipping" = exporting a video segment (not "cutting" or "trimming" to avoid editor confusion).
- **Microcopy rules:**
  - Use sentence case for descriptions, normal case for buttons and labels.
  - Placeholder text should surface keyboard shortcuts where applicable (e.g., "Search files… (Ctrl/Cmd+F)").
  - Action confirmations should state the outcome, not just the action ("Clip saved to Videos" not "Export complete").

## Implementation constraints

- **Framework/styling system:**
  - Electron + vanilla HTML/CSS/JS. No React, Vue, or other component framework.
  - CSS custom properties (`--vwr-*`) are the design token layer.
  - `index.css` is the only app stylesheet; it imports the design system.
- **Design-token constraints:**
  - Never use raw hex values — always reference `--vwr-*` tokens.
- **Performance constraints:**
  - Grid must handle 1000+ cards without jank. Use `content-visibility` or virtual scrolling if needed.
  - Thumbnail generation is offloaded to FFmpeg idle timer (60s) and ImageMagick adaptive-sharpen pipeline.
  - Player modal reuses a single `<video>` element, not per-card instances.
- **Compatibility constraints:**
  - Windows primary. macOS/Linux supported but secondary.
  - Electron 41.x. Node.js built-ins available in main + preload.
- **Test/screenshot expectations:**
  - Playwright is listed as a devDependency. Visual regression should cover: grid layout, player modal, empty states.
  - ROADMAP indicates screenshot/QA expectations for feature polish.

## Open questions

- [ ] **Photo editor toolset** — "New Windows Photos and more" — need to define exact tool list (crop, rotate, filters, adjustments, markup, etc.). / Owner: UX / Impact: Photo editor toolbar design.

## Future features (backlog)
- **Keyboard shortcuts mapper** — Allow users to remap shortcuts inside the settings panel.
- **Subtitles editor** — Inline subtitle timing and text editing, synced with the video player.
