# Studio projects and workspace restoration

Studio opens the selected folder directly when it contains a `.fliwright/` directory. Otherwise it offers to initialize that folder and shows the destination. Cancellation leaves the folder and recents untouched. A monorepo opens as one project without scanning for Flutter apps. Opening a folder must not run project code, start a simulator or require Bridge installation.

## Desktop lifecycle

An independent Welcome window offers local folders and bookmarked recents. Keep unavailable bookmarks for relocation or removal. Resolve duplicates before opening. Each open project owns one window, shell, Server client and workspace. Closing removes it from restoration and reveals Welcome after the last project. Closing Welcome leaves Studio running. Quit preserves the open set, and reopening restores available windows independently. Dock reopen shows Welcome if no project remains.

## Persistence and collaboration

Share project configuration, flows, tests and mock definitions under `.fliwright`. Keep the App Map, screenshots, exploration history, recovery and personal workspace out of Git. Store the project map under the local runtime root. Each exploration contributes observed locations and navigation evidence, preserving scenario variants. Retain the last valid contribution when a notebook becomes unreadable. Opening the project shows the accumulated map without requiring a running app. Source candidates require trusted whitebox access. A missing registration alone cannot retire a page. Compare source and test contents on checkout and local edits. Keep reviewed changes scoped to the Git version. Save viewport, inspector, selection, resource, device and window state automatically. Revalidate identifiers against the loaded snapshot. Keep trust decisions outside the repository.

Reload external updates per resource. Reject stale writes to the same resource and retain both versions for resolution. On branch change pause Studio exploration before switching the displayed map. Keep its checkpoint and connection. Closing a project stops owned work and detaches without stopping the app or simulator. Reconnect only to a verified running app. Resume exploration only by explicit action.

## Delivery and checks

1. Test project recognition, initialization, bookmarks and restoration. Replace the sample scene and exercise independent native windows.
2. Persist workspace state and render local thumbnails. Verify fresh projects, offline use and external map changes.
3. Check Server task ownership, branch changes, conflict recovery and reconnect behavior against isolated projects.

Git cloning, Flutter project creation, manual node layout and Cloud sync are outside this release.
