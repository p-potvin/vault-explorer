#!/usr/bin/env node
const { execFileSync } = require('child_process');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');

const testSuites = [
    { name: 'Renderer Script Syntax', script: 'tests/renderer_scripts_syntax_test.js' },
    { name: 'Taste History (template v1)', script: 'tests/taste_history_test.js' },
    { name: 'Taste Profiles (general / default)', script: 'tests/taste_profile_test.js' },
    { name: 'Scene Markers In Sidecars', script: 'tests/scene_markers_test.js' },
    { name: 'Clip Export Choices & Virtual Folder Cache', script: 'tests/clip_export_choices_and_vf_cache_test.js' },
    { name: 'Catalog Title In Properties', script: 'tests/title_info_test.js' },
    { name: 'Favorites & Virtual Folders Persistence', script: 'tests/favorites_and_virtual_folders_persistence_test.js' },
    { name: 'Legacy .enc Decrypt', script: 'tests/legacy_decrypt_test.js' },
    { name: 'AI Action Paths Regression', script: 'tests/ai_paths_regression_test.js' },
    { name: 'Cloud Files Placeholder Safety', script: 'tests/cloud_files_regression_test.js' },
    { name: 'Local Subtitles Detection & Formats', script: 'tests/local_subtitles_test.js' },
    { name: 'Generate Subtitles vw Pipeline Routing', script: 'tests/generate_subtitles_vw_pipeline_test.js' },
    { name: 'Writers Replace Hidden Files', script: 'tests/hidden_files_test.js' },
    { name: 'Preview Validity Regression', script: 'tests/preview_validity_regression_test.js' },
    { name: 'Preview Candidate Acceptance', script: 'tests/preview_candidate_acceptance_test.js' },
    { name: 'Preview Thumbnail Survives WebM Failure', script: 'tests/preview_thumbnail_survives_webm_failure_test.js' },
    { name: 'Settings Modal & Player Error E2E Suite', script: 'tests/settings_and_error_handling_test.js' },
    { name: 'Ask Bar Searches', script: 'tests/ask_test.js' },
    { name: 'Ask Bar E2E', script: 'tests/ask_e2e_test.js' },
    { name: 'Look: Redesign or vaultnoir E2E', script: 'tests/look_test.js' },
    { name: 'Card Actions E2E', script: 'tests/card_actions_e2e_test.js' },
    { name: 'Clips Sub-Tab E2E', script: 'tests/clips_tab_e2e_test.js' },
    { name: 'Scene Markers & Clip Dialog Contrast E2E', script: 'tests/scene_markers_e2e_test.js' },
    { name: 'Video Double Click & Playback E2E', script: 'tests/video_double_click_and_playback_test.js' },
    { name: 'Prompt Dialog, Album, Volume, and Perf E2E', script: 'tests/playlist_album_prompt_and_player_perf_test.js' },
    { name: 'Player Controls & Upscale Button E2E', script: 'tests/player_upscale_btn_test.js' },
    { name: 'Category Isolation & Self-Containment', script: 'tests/category_isolation_test.js' },
    { name: 'Seek Preview & Frame Scrubbing E2E', script: 'tests/seek_preview_verification_test.js' },
    { name: 'NVEnc AI Video Studio & Subtitles -Separate E2E', script: 'tests/nvencc_studio_and_separate_test.js' },
    { name: 'Refactor Smoke & DOM E2E Suite', script: 'tests/refactor_smoke_test.js' },
    { name: 'Context Menu Delete (Real Folder) E2E', script: 'tests/context_delete_e2e_test.js' },
    { name: 'Context Menu Registry Command Regression', script: 'tests/context_menu_registry_command_test.js' },
    { name: 'Virtual Folders Hydration & Launch Intent Suite', script: 'tests/virtual_folders_hydration_and_launch_intent_test.js' },
    { name: 'Packaged PowerShell, Titlebar Zoom & PiP Icons Regression', script: 'tests/packaged_pwsh_titlebar_pip_test.js' },
    { name: 'Folder Scroll Memory (Session-Only) Regression', script: 'tests/folder_scroll_memory_test.js' },
    { name: 'Build Stamp Leaves package.json Alone', script: 'tests/stamp_build_test.js' },
    { name: 'Dist Cleanup & Artifact Management', script: 'tests/cleanup_dist_test.js' },
    { name: 'Installer Versions & Clean-up', script: 'tests/installer_test.js' }
];

console.log('===============================================================');
console.log('       VAULT EXPLORER - SEQUENTIAL TEST RUNNER SUITE           ');
console.log('===============================================================\n');

let passed = 0;
let failed = 0;
const failures = [];
const startTime = Date.now();

for (let i = 0; i < testSuites.length; i++) {
    const suite = testSuites[i];
    console.log(`[${i + 1}/${testSuites.length}] Running: ${suite.name} (${suite.script})...`);
    try {
        execFileSync(process.execPath, [path.join(rootDir, suite.script)], {
            cwd: rootDir,
            stdio: 'inherit',
            env: {
                ...process.env,
                VAULT_EXPLORER_E2E: '1',
                VAULT_EXPLORER_E2E_USER_DATA: path.join(require('os').tmpdir(), 'vault-explorer-isolated-test-data'),
                NODE_ENV: 'test'
            }
        });
        passed++;
        console.log(`✓ [PASS] ${suite.name}\n`);
    } catch (err) {
        failed++;
        console.error(`✗ [FAIL] ${suite.name} failed with exit code ${err.status}\n`);
        failures.push(suite.name);     // the rest still runs: one report names every failure
    }
}

const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
console.log('===============================================================');
if (failed === 0) {
    console.log(` ALL TEST SUITES PASSED! (${passed}/${testSuites.length} in ${totalTime}s)`);
    console.log('===============================================================');
    process.exit(0);
} else {
    console.error(` TEST SUITE FAILED: ${passed} passed, ${failed} failed in ${totalTime}s`);
    failures.forEach((name) => console.error(`   ✗ ${name}`));
    console.log('===============================================================');
    process.exit(1);
}
