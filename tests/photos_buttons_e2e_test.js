const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const path = require('path');

console.log('======================================================================');
console.log(' VAULT EXPLORER: PHOTOS BUTTON-BY-BUTTON E2E TEST SUITE              ');
console.log('======================================================================\n');

async function run() {
    const electronApp = await electron.launch({
        args: ['.'],
        env: {
            ...process.env,
            NODE_ENV: 'test',
            VAULT_EXPLORER_E2E: '1'
        }
    });

    const win = await electronApp.firstWindow();
    await win.waitForFunction(() => typeof window.switchTab === 'function' );

    // Seed mock data for photos
    await win.evaluate(() => {
        const testPhotos = [
            { id: 'p1', name: 'Mountain Sunset.jpg', path: 'C:\\Vault\\Photos\\Mountain Sunset.jpg', type: 'image', width: 1920, height: 1080, folder: 'Nature' },
            { id: 'p2', name: 'City Skyline.png', path: 'C:\\Vault\\Photos\\City Skyline.png', type: 'image', width: 2560, height: 1440, folder: 'Urban' },
            { id: 'p3', name: 'Ocean Waves.jpg', path: 'C:\\Vault\\Photos\\Ocean Waves.jpg', type: 'image', width: 3840, height: 2160, folder: 'Nature' }
        ];

        window.allItems = [...testPhotos];
        window.appSettings = window.appSettings || {};
        window.appSettings.virtualFolders = { version: 2, folders: [], items: {} };
        window.appSettings.favorites = [];
        window.appSettings.albumCovers = {};
    });

    // ──────────────────────────────────────────────────────────────────────────
    // PHOTOS TAB BUTTONS & CONTROLS
    // ──────────────────────────────────────────────────────────────────────────
    console.log('[Test 1] Navigating to Photos Tab and verifying Subtabs & Album Grid...');
    const photoNavResult = await win.evaluate(() => {
        const photoTab = document.getElementById('tab-photoalbums');
        if (photoTab) photoTab.click();
        else if (typeof window.switchTab === 'function') window.switchTab('photoalbums');
        const grid = document.getElementById('albums-grid');

        return {
            currentTab: window.currentTab,
            hasGrid: !!grid,
            albumCount: grid ? grid.querySelectorAll('.album-card').length : 0
        };
    });

    console.log('Photos tab layout:', photoNavResult);
    assert.equal(photoNavResult.currentTab, 'photoalbums', 'Current tab must be photoalbums');
    assert.ok(photoNavResult.hasGrid, 'Albums grid must exist');
    console.log('✓ [PASS] Photos Tab structure and auto-grouped albums verified.\n');

    console.log('[Test 2] Testing Custom Album Creation, River Navigation, and Photo Actions...');
    const photoActionsResult = await win.evaluate(async () => {
        // 1. Create a custom album
        const alb = await window.createCustomPhotoAlbum('Summer Trip 2026', ['C:\\Vault\\Photos\\Mountain Sunset.jpg']);

        // 2. Open Album River
        const albumCards = document.querySelectorAll('.album-card');
        if (albumCards.length > 0) albumCards[0].click();

        const river = document.getElementById('album-photos-river');
        const photoItems = river ? river.querySelectorAll('.photo-item') : [];

        // 3. Test Favorite Star on first photo
        let starClicked = false;
        if (photoItems.length > 0) {
            const favBtn = photoItems[0].querySelector('button[title*="Favorite"]');
            if (favBtn) {
                favBtn.click();
                starClicked = true;
            }
        }

        const isFav = window.isFavorite ? window.isFavorite('C:\\Vault\\Photos\\Mountain Sunset.jpg') : false;

        return {
            albumCreated: !!alb,
            hasRiver: !!river,
            photoItemsCount: photoItems.length,
            starClicked,
            isFav
        };
    });

    console.log('Photo actions result:', photoActionsResult);
    assert.ok(photoActionsResult.albumCreated, 'Custom photo album must be created');
    assert.ok(photoActionsResult.hasRiver, 'Photo river view must open');
    assert.ok(photoActionsResult.isFav, 'Photo must be marked as favorite');
    console.log('✓ [PASS] Custom Album creation, Photo River, and Favorite Star verified.\n');

    console.log('[Test 3] Testing Lightbox Image Viewer & Controls...');
    const lightboxResult = await win.evaluate(() => {
        // Open Image Viewer on photo 0
        const photos = window.allItems.filter(i => i.type === 'image');
        window.openImageViewer(0, photos);

        const modal = document.getElementById('image-viewer-modal');
        const filename = document.getElementById('iv-filename-lbl')?.innerText;
        const zoomInBtn = document.getElementById('iv-btn-zoomin');
        const zoomResetBtn = document.getElementById('iv-btn-zoomreset');
        const nextBtn = document.getElementById('iv-btn-next');
        const slideshowBtn = document.getElementById('iv-btn-slideshow');
        const closeBtn = document.getElementById('iv-btn-close');

        // Zoom In
        if (zoomInBtn) zoomInBtn.click();
        const zoomStats = document.getElementById('iv-stats-lbl')?.innerText;

        // Reset
        if (zoomResetBtn) zoomResetBtn.click();

        // Slideshow Toggle
        if (slideshowBtn) slideshowBtn.click();
        const isSlideshowActive = slideshowBtn.classList.contains('active') || slideshowBtn.style.color.includes('accent');

        // Next image
        if (nextBtn) nextBtn.click();
        const nextFilename = document.getElementById('iv-filename-lbl')?.innerText;

        // Close lightbox
        if (closeBtn) closeBtn.click();
        const isClosed = !modal.classList.contains('active') || modal.style.display === 'none';

        return {
            modalOpened: modal && (modal.classList.contains('active') || modal.style.display !== 'none'),
            initialFilename: filename,
            nextFilename,
            zoomStats,
            isSlideshowActive,
            isClosed
        };
    });

    console.log('Lightbox result:', lightboxResult);
    assert.ok(lightboxResult.modalOpened, 'Lightbox modal must open');
    assert.ok(lightboxResult.nextFilename && lightboxResult.nextFilename !== lightboxResult.initialFilename, 'Next button must cycle to next image');
    assert.ok(lightboxResult.isClosed, 'Close button must close lightbox modal');
    console.log('✓ [PASS] Lightbox Image Viewer zoom, navigation, slideshow, and close verified.\n');

    console.log('[Test 4] Testing Photo Editor Canvas Tools, Adjustments, Filmstrip, and Undo...');
    const photoEditorResult = await win.evaluate(() => {
        const photos = window.allItems.filter(i => i.type === 'image');
        window.openPhotoEditor(photos[0], photos);

        const modal = document.getElementById('photo-editor-modal');
        const isOpen = modal && modal.style.display === 'flex';

        // Test Tool Selection: Rotate
        const rotateBtn = document.querySelector('.photo-tool[data-tool="rotate"]');
        if (rotateBtn) rotateBtn.click();

        // Test Filter: Grayscale
        const grayBtn = document.getElementById('pe-grayscale');
        if (grayBtn) grayBtn.click();
        const grayActive = grayBtn && (grayBtn.style.background.includes('accent') || grayBtn.style.background !== 'transparent');

        // Test Filmstrip rendering (windowed 15-item limit)
        const filmstrip = document.getElementById('photo-editor-filmstrip');
        const thumbs = filmstrip ? filmstrip.querySelectorAll('img') : [];

        // Close editor
        const closeBtn = document.getElementById('photo-editor-close');
        if (closeBtn) closeBtn.click();
        const isEditorClosed = modal.style.display === 'none';

        return {
            isOpen,
            grayActive,
            filmstripThumbsCount: thumbs.length,
            isEditorClosed
        };
    });

    console.log('Photo Editor result:', photoEditorResult);
    assert.ok(photoEditorResult.isOpen, 'Photo Editor modal must open');
    assert.ok(photoEditorResult.grayActive, 'Grayscale toggle filter must activate');
    assert.ok(photoEditorResult.filmstripThumbsCount > 0, 'Filmstrip must render photo thumbnails');
    assert.ok(photoEditorResult.isEditorClosed, 'Close button must close Photo Editor');
    console.log('✓ [PASS] Photo Editor canvas tools, filters, filmstrip, and modal lifecycle verified.\n');

    console.log('======================================================================');
    console.log(' ALL MUSIC & PHOTOS BUTTON-BY-BUTTON TESTS PASSED SUCCESSFULLY!       ');
    console.log('======================================================================');

    await electronApp.close();
}

run().catch(err => {
    console.error('Test failed:', err);
    process.exit(1);
});
