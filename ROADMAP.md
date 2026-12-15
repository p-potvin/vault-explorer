# Vault Explorer Roadmap

> [!NOTE]
> **Scope (Sat, 12 Dec 2026):** Vault Explorer is the desktop file manager and video player for the local vault.
> Music lives in **vault-music**, streaming in **vault-streaming** and the photo library in **vault-photos**; the Music
> tab and the old Streaming tab were removed from this app. The earlier "home media server" plan moved with them.

## 1. Vault Tab (Windows File Explorer)

- [x] Context menus (Open Folder, Remove Folder, Zip/Delete/Properties)
- [x] Paste-files and zip-selection IPC handlers
- [x] Popover menu for sorting
- [x] Keyboard shortcuts (F5, Ctrl+A/V, F2, Delete, Ctrl+N)
- [x] Properties modal (frontend)
- [x] Implement missing backend IPC handler: `get-file-properties`
- [x] Implement missing backend IPC handler: `get-folder-size-smart`
- [x] Implement missing backend IPC handler: `schedule-idle-previews`
- [x] FFMPEG idle timer (60s) in renderer for previews
- [x] Arrow key grid navigation
- [x] Escape key back navigation
- [x] Clipboard notification pill (green upward fade)
- [x] Add the ability to rename a video while it is playing. Also re-add the rename function in the context menu.
- [x] Add a way to generate subtitles while watching a video.
- [x] Add an image viewer with zoom, crop, pan, resize, basic photo manipulation, gallery view, slideshow view. (Opened from the Files tab; the photo library is vault-photos.)
- [x] ~~Add a minimal audio player, playlists, queue, shuffle and loop.~~ Built, then moved to vault-music; the Music tab was removed Sat, 12 Dec 2026.
- [x] ~~Add a "playlist" view mode with one song per line.~~ Moved to vault-music with the Music tab.
- [x] Add an "editing" view mode, for images only. (Photo editor.)
- [ ] Add ML-KEM PQC Encryption for any file type with the ability to decrypt in the video player and the photo viewer. Low priority for now. The old AES-256-CBC "Encrypt File" action was removed Sat, 12 Dec 2026 (no integrity check, weak key derivation, deleted the original); "Decrypt File" stays for old `.enc` files.

## 1.5 Virtual Folders Transformation

- [x] Instead of having virtual folders, we should have 3 categories; Collections for videos, Playlists for music and Albums for photos. They cannot be mix and matched. We can still browse the Vault as usual but we also have the option of browsing our own custom "Folders". (Playlists are no longer shown since the Music tab was removed; stored playlists are kept untouched in settings.)

## 2. Favorites Tab

- [x] Fix virtual folder interaction bugs (path-based favorite toggling)
- [x] Separate Tab Architecture: Decouple Library and Favorites into distinct tabs (favorites migrated to sub-nav capsule pill; the library later moved to vault-streaming)
- [x] Ensure resumed media maintains exact state (stream, position, subs, language)
- [x] Add ability to remove movies and tv shows from Library
- [x] Add ability to download movies and tv shows to a Collection from the Library. With a dialog to choose which collection.
- [ ] Show the actual favorites videos, not the whole collection.
- [ ] Once this is done, lock the files in the tab. Unless the user clicks on the star button, no files should ever move from there. Virtual folders are disabled. Moving becomes copying, etc. No other new functionality is necessary unless it is also done in the Vault tab.
