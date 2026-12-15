# vault-explorer — state
Owner: agents
Last updated: Tue, 15 Dec 2026 18:40 (Claude Opus 5.5, cloud session)

## Mandate
The Windows desktop file manager and video player for the local media vault. Music lives in vault-music,
streaming in vault-streaming, the photo library in vault-photos. michael, Sat 12 Dec 2026: "remove vault-explorer's
dead code: that also includes the old music tab and what is now vault-streaming, if any of that code remains".

## Live now
- Version 4.3.0 once the Photos tab removal merges (4.2.0 before). Desktop app on Clopeux-Desktop, packaged with
  `npm run dist`; no server.
- Tabs: Files, Debrids. The image viewer and photo editor open from the Files tab. Tests: `node tests/run_all_tests.js`
  (Playwright + Electron; in a Linux cloud box run them under `xvfb-run` with `ELECTRON_DISABLE_SANDBOX=1`).
- Test runs on Linux (cloud, Sat 12 Dec 2026): these fail for environment reasons, before and after the cleanup:
  settings_and_error_handling and refactor_smoke (hardcoded Windows `cwd`), video_double_click_and_playback (no HEVC
  decoder), nvencc_studio_and_separate (needs NVEncC64.exe), packaged_pwsh_titlebar_pip (needs a packaged build).

## In flight
- None.

## Next actions
1. After the Photos tab removal merges: pull `main` on Clopeux-Desktop (owed; the cloud session can't reach it).
2. Images' "Add to folder" (card.js, card-events.js, keybindings.js) still lists photo albums, which have no view now:
   hide it for images or point it at vault-photos.
3. Make `settings_and_error_handling_test.js` and `refactor_smoke_test.js` launch from the repo folder instead of a
   hardcoded `C:\Users\Administrator\...` path.
4. `js/navigation/card.js` still calls `window.showMediaDetails` for `isStreaming` items; nothing defines it since the
   Streaming tab left. Debrids items set `isStreaming`, so check what a Debrids click should do before removing it.
5. Issue #37: the tooltip hides on mouse-out and never takes focus; check and close or finish.
6. Favorites shows only the favorited videos, and locks them (moving becomes copying) (ROADMAP 2).
7. Keyboard shortcut mapper (TASKS 2.8).
8. Manual GUI check of the subtitles/AI cleanup (`.codex/subtitles-ai-cleanup/plan.md` phase 5).
9. Semantic features (Ask bar over transcripts, identity search) per PLAN-20261122-SEMANTIC §5; large, needs
   vault-raggae.
10. ML-KEM file encryption (ROADMAP, low priority) if michael still wants encryption here.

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

## Ideas
- Share clips straight from the clip exporter (DESIGN.md non-goal note).
