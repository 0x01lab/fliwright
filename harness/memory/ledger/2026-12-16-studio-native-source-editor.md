# Native Studio source preview uses CodeEditSourceEditor

- Status: accepted
- Date: 2026-12-16
- Scope: Studio macOS source preview and native dependency validation
- Evidence: `studio/macos/Tests/ResourceBrowserTests.swift`, `scripts/tests/native-stack-contract.test.mjs`
- Changed-Files: `studio/macos/Sources/Shell/SourcePreview.swift`, `studio/macos/Sources/Shell/SourceCode.swift`, `studio/macos/Tests/ResourceBrowserTests.swift`, `studio/macos/Studio.xcodeproj/project.pbxproj`, `studio/macos/Studio.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`, `studio/scripts/package.sh`, `harness/stack/framework.json`, `scripts/native-stack-contract.mjs`, `scripts/tests/native-stack-contract.test.mjs`, `scripts/generate-feature-docs.mjs`
- Supersedes: none

## Decision

Use CodeEditSourceEditor 0.15.2 in Studio's read-only resource workspace. CodeEditLanguages 0.1.20 supplies the Tree-sitter grammars. The editor owns highlighting, indentation folding and search. Studio supplies immutable source, selected resource line navigation and the reveal behavior for matches hidden inside folds. Supply an RGB theme background because CodeEdit reads its brightness when constructing the editor.

Pin the direct Swift packages and their products in the native stack contract. Keep the SwiftPM lockfile with the Xcode project. The command-line packaging build uses the lockfile and runs the pinned editor package's SwiftLint build plugin without interactive validation.
