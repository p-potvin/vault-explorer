# vault-explorer — state
Owner: agents
Last updated: Wed, 30 Dec 2026 (Claude Opus 5.6: accent colors for the vaultnoir look, 4.9.0)

## Mandate
The Windows desktop file manager and video player for the local media vault. Music lives in vault-music,
streaming in vault-streaming, the photo library in vault-photos. michael, Sat 12 Dec 2026: "remove vault-explorer's
dead code: that also includes the old music tab and what is now vault-streaming, if any of that code remains".

## Live now
- 4.9.0: the vaultnoir look has accent colors (Settings > Look > Accent: red, sky, violet, pink, amber) and one color per kind of
  file; the player's seek bar shows in both looks; a click closes any toast. `css/look-vaultnoir.css` is generated: change
  `scripts/gen-look.js`, not the CSS.
- 4.8.1: sidecars, thumbnails and subtitles are hidden in Windows (vault-raggae's hide.py), and Windows refuses a plain write
  on a hidden file: every writer saves through a temp file and a rename (python-scripts/vw_media/safe_write.py).
- Version 4.8.0: Settings > Look adds vaultnoir's light theme next to the Redesign (dark, the default).
  4.7.0: the look is the VaultWares Redesign; the 14 old themes and the hidden theme setting are
  gone (see `DESIGN.md`). 4.6.3 (signed installer). 4.6.2 (the pause icon is closed, without the gap of the shared set). Desktop app on Clopeux-Desktop, no server. michael's desktop shortcut opens
  `dist\win-unpacked\vault-explorer.exe`, so an update is live after `git pull` and `npm run dist` there, with the app
  closed. The build stamps `build-info.json` and never edits `package.json`: versions change in pull requests, and
  building one again takes the next third number. The installer is signed as "VaultWares" and replaces the ones before it
  (`scripts/build-installer.cjs`, the same file in every VaultWares Electron app).
- Taste: two minutes after the start, then every 30 minutes when something was played or marked, the app builds two
  Taste Profiles from `vault-explorer-taste.db` and PUTs them to vault-raggae on loopback:
  `vault-explorer/default` (everything, private) and `vault-explorer/general` (certain films and episodes only, under
  their TMDB or catalog id). The rule is `certainTitle` in `src/taste-catalog.js`; when it changes, raise `RULE`. Test runs never
  send. Explicit anti-taste stays empty until the app has a "Not for me" action: it only marks favourites today.
- Ask bar, next to the file search (`js/ask.js`, `js/ask-parse.js`, `src/ask.js`): moments, subtitle lines, films and
  series over vault-raggae; a video opens at the moment. It needs `/v1/moments/search`, `/v1/transcripts/search` and
  `/v1/find`; a section whose route is missing is left out and named in the status line.
- Tabs: Files, Debrids. The image viewer and photo editor open from the Files tab. Tests: `node tests/run_all_tests.js`
  (Playwright + Electron; in a Linux cloud box run them under `xvfb-run` with `ELECTRON_DISABLE_SANDBOX=1`).
- The suite runs to its end and names every failure. Without the hardware these fail (laptop, Linux):
  video_double_click_and_playback (no HEVC decoder), nvencc_studio_and_separate (needs NVEncC64.exe); on Linux also
  packaged_pwsh_titlebar_pip (needs a packaged build).

## In flight
- None.

## Next actions
1. Favorites shows only the favorited videos, and locks them (moving becomes copying) (ROADMAP 2).
2. Keyboard shortcut mapper (TASKS 2.8).
3. Manual GUI check of the subtitles/AI cleanup (`.codex/subtitles-ai-cleanup/plan.md` phase 5).
4. Identities search (who is in this photo or video) per PLAN-20261122-SEMANTIC §5; large, needs vault-raggae.
5. ML-KEM file encryption (ROADMAP, low priority) if michael still wants encryption here.

## Operator asks
- Debrids tab: an M3U browser for the debrid pipeline's playlists. vault-streaming has no M3U browser, so it stayed.
  Keep it here? Recommendation: keep until vault-streaming can play those playlists.

## Decisions on record
- Tue 15 Dec 2026, michael: "you can get rid of the tab in vault-explorer". Done in v4.3.0 after a feature comparison
  with vault-photos 0.5.0: Photos tab, photos-library.js, albums.js, photos IPC, Photos settings and tests removed.
  Kept the image viewer and photo editor. Photo albums (vf type `album`) had no view outside the Photos tab, so they
  are no longer shown and the new-folder dialog offers collections only; settings untouched (stored albums, covers and
  `defaultFolderAlbums` stay, ready for an import into vault-photos if michael wants one). The removed tab could not reach vault-raggae: preload.js never
  exposed its photos IPC, so it always ran on the folder scan (file dates, no People).
- Sat 12 Dec 2026, michael: remove vault-explorer's dead code, including the old Music tab and what is now
  vault-streaming. Done in v4.2.0: Music tab, audio bar, playlist view and music IPC removed; Streaming tab CSS
  removed; stub scripts removed. Stored playlists stay in settings untouched.
- Sat 12 Dec 2026, agents (same approval, survey item E4): the "Encrypt File" action was removed (AES-256-CBC with no
  integrity check, scrypt N=1024, whole file in memory, deleted the original). "Decrypt File" stays so old `.enc`
  files open; it now keeps the `.enc` copy and never overwrites an existing file.

- Thu 24 Dec 2026, agents: the five December stashes on Clopeux-Desktop were read and kept. Each is the version line a
  build used to rewrite; one also has submodule pointers that are already on main and two drafts of the logo that main
  replaced, another a `package.json.bak`. Nothing to merge. `claude/perf-languages` equals main (#82).
- Issue #37 (tooltip) is closed.

## Ideas
- "Not for me" on a video or a folder: the taste profile already reads that mark, nothing sets it.
- Share clips straight from the clip exporter (DESIGN.md non-goal note).
