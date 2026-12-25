# Native Android Emulator preview in Studio

- Status: accepted
- Date: 2026-12-22
- Scope: Studio on macOS and Android Emulator boot on Apple Silicon
- Evidence: `studio/macos/Tests/SimulatorPreviewTests.swift`, `packages/fliwright-server/tests/simulators.test.ts`, `docs/plans/2026-12-22-studio-android-preview-research.md`
- Changed-Files: `studio/macos/Sources/Runtime/AndroidRPC.h`, `studio/macos/Sources/Runtime/AndroidRPC.m`, `studio/macos/Sources/Runtime/StudioBridge.h`, `studio/macos/Sources/Runtime/AndroidWire.swift`, `studio/macos/Sources/Runtime/AndroidSimulator.swift`, `studio/macos/Sources/Runtime/SimulatorInput.swift`, `studio/macos/Sources/Runtime/SimulatorCapture.swift`, `studio/macos/Sources/Shell/SimulatorScreen.swift`, `studio/macos/Sources/Shell/AppRunGrid.swift`, `studio/macos/Sources/Shell/SimulatorDisplay.swift`, `studio/macos/Tests/SimulatorPreviewTests.swift`, `studio/macos/Studio.xcodeproj/project.pbxproj`, `harness/stack/framework.json`, `packages/fliwright-server/src/simulator-power.ts`, `packages/fliwright-server/tests/simulators.test.ts`, `scripts/generate-feature-docs.mjs`
- Supersedes: none

## Decision

Use the Android SDK EmulatorController API for local AVD display and input. Keep the two HTTP/2 connections independent and bound to loopback. Use the macOS SDK libcurl for HTTP/2, Accelerate for channel permutation and Metal for presentation. Use a distinct POSIX shared memory object per video subscription. The emulator writes RGBA into the mapping, while gRPC carries frame metadata. Unlink after attachment and snapshot on the receive queue, since the producer can overwrite the mapping before Metal completes. Pin the resulting IOSurface while queued, visible or in GPU use. Verify nonzero Metal presentation timestamps and changing pixels alongside submission rates on a moving scene. The gRPC message subset follows the installed SDK emulator_controller.proto. Verify field numbers, orientation, controller authentication and native GPU compatibility when updating Emulator. ADB remains the tool for inventory, power and Flutter targeting. The macOS ARM64 launcher specifies host rendering because automatic selection used software rendering on the tested M5.
