# vault-explorer — state
Owner: agents
Last updated: Sat, 12 Dec 2026 14:20 (Claude, cloud session)

## Mandate
The Windows desktop file manager and video player for the local media vault. Music lives in vault-music,
streaming in vault-streaming, the photo library in vault-photos. michael, Sat 12 Dec 2026: "remove vault-explorer's
dead code: that also includes the old music tab and what is now vault-streaming, if any of that code remains".

## Live now
- Version 4.2.0 once the dead-code PR merges (4.1.40 before). Desktop app on Clopeux-Desktop, packaged with
  `npm run dist`; no server.
- Tabs: Files, Photos, Debrids. Tests: `node tests/run_all_tests.js` (Playwright + Electron).
- Test runs on Linux (cloud, Sat 12 Dec 2026): these fail for environment reasons, before and after the cleanup:
  settings_and_error_handling and refactor_smoke (hardcoded Windows `cwd`), video_double_click_and_playback (no HEVC
  decoder), nvencc_studio_and_separate (needs NVEncC64.exe), packaged_pwsh_titlebar_pip (needs a packaged build).
  `photos_buttons_e2e` fails on its first step (#albums-grid is gone since photos-library.js replaced the old grid);
  it was hidden behind the Music part of the same test before.

## In flight
- PR from `claude/project-thread-7vlm2p`: removes the Music tab, Streaming leftovers, the Encrypt action and stub
  scripts (v4.2.0).
- PR #77 (another session, `vr-properties-catalog-title`, v4.1.41): Properties shows the catalog title. It touches the
  same version lines; whoever merges second resolves package.json and the `<!-- v… -->` comment.

## Next actions
1. Fix `tests/photos_buttons_e2e_test.js` for photos-library.js (the river layout has no #albums-grid), or drop the
   Photos tab if michael says so (see Operator asks).
2. Make `settings_and_error_handling_test.js` and `refactor_smoke_test.js` launch from the repo folder instead of a
   hardcoded `C:\Users\Administrator\...` path.
3. `js/navigation/card.js` still calls `window.showMediaDetails` for `isStreaming` items; nothing defines it since the
   Streaming tab left. Debrids items set `isStreaming`, so check what a Debrids click should do before removing it.
4. Issue #37: the tooltip hides on mouse-out and never takes focus; check and close or finish.
5. Favorites shows only the favorited videos, and locks them (moving becomes copying) (ROADMAP 2).
6. Keyboard shortcut mapper (TASKS 2.8).
7. Manual GUI check of the subtitles/AI cleanup (`.codex/subtitles-ai-cleanup/plan.md` phase 5).
8. Semantic features (Ask bar over transcripts, identity search) per PLAN-20261122-SEMANTIC §5; large, needs
   vault-raggae.
9. ML-KEM file encryption (ROADMAP, low priority) if michael still wants encryption here.

## Operator asks
- Photos tab: vault-photos now has the photo library. Remove the Photos tab here too, keeping the image viewer and
  photo editor that the Files tab opens? Recommendation: yes, after checking vault-photos covers albums.
- Debrids tab: an M3U browser for the debrid pipeline's playlists. vault-streaming has no M3U browser, so it stayed.
  Keep it here? Recommendation: keep until vault-streaming can play those playlists.

## Decisions on record
- Sat 12 Dec 2026, michael: remove vault-explorer's dead code, including the old Music tab and what is now
  vault-streaming. Done in v4.2.0: Music tab, audio bar, playlist view and music IPC removed; Streaming tab CSS
  removed; stub scripts removed. Stored playlists stay in settings untouched.
- Sat 12 Dec 2026, agents (same approval, survey item E4): the "Encrypt File" action was removed (AES-256-CBC with no
  integrity check, scrypt N=1024, whole file in memory, deleted the original). "Decrypt File" stays so old `.enc`
  files open; it now keeps the `.enc` copy and never overwrites an existing file.

## Ideas
- Share clips straight from the clip exporter (DESIGN.md non-goal note).
