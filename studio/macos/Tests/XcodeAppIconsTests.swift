import AppKit
import XCTest
@testable import StudioApp

final class XcodeAppIconsTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appending(component: UUID().uuidString)
    private var ios: URL { root.appending(path: "apps/client/ios") }

    override func tearDownWithError() throws {
        if FileManager.default.fileExists(atPath: root.path) { try FileManager.default.removeItem(at: root) }
    }

    private func write(_ text: String, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    private func config(_ name: String, _ flavor: String? = nil, mode: String = "debug", device: String? = nil) throws -> LaunchConfiguration {
        var json: [String: Any] = ["name": name, "revision": name, "cwd": device == nil ? "apps/client" : "${workspaceFolder}/apps/client",
                                   "program": "lib/main.dart", "flutterMode": mode, "occurrence": 0, "unsupported": false]
        json["flavor"] = flavor
        json["deviceId"] = device
        return try JSONDecoder().decode(LaunchConfiguration.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func project(_ directory: URL, customCatalog: Bool = false) throws {
        try write("""
        // !$*UTF8*$!
        { rootObject = ROOT; objects = {
            ROOT = { isa = PBXProject; targets = (TEST, APP); mainGroup = GROUP; };
            GROUP = { isa = PBXGroup; children = (RESOURCES); };
            RESOURCES = { isa = PBXGroup; path = Resources; children = (BRAND); };
            BRAND = { isa = PBXFileReference; path = Brand.xcassets; sourceTree = "<group>"; };
            FILE = { isa = PBXBuildFile; fileRef = BRAND; };
            PHASE = { isa = PBXResourcesBuildPhase; files = (FILE); };
            TEST = { isa = PBXNativeTarget; productType = "com.apple.product-type.bundle.unit-test"; buildConfigurationList = OTHER; };
            OTHER = { isa = XCConfigurationList; buildConfigurations = (WRONG); };
            WRONG = { isa = XCBuildConfiguration; name = "Debug-test"; buildSettings = { ASSETCATALOG_COMPILER_APPICON_NAME = Default; }; };
            APP = { isa = PBXNativeTarget; name = Runner; productType = "com.apple.product-type.application"; buildConfigurationList = LIST; buildPhases = (\(customCatalog ? "PHASE" : "")); };
            LIST = { isa = XCConfigurationList; buildConfigurations = (BASE, DEV, PROD, CUSTOM); };
            BASE = { isa = XCBuildConfiguration; name = Debug; buildSettings = { ASSETCATALOG_COMPILER_APPICON_NAME = Default; }; };
            DEV = { isa = XCBuildConfiguration; name = "Debug-Test"; buildSettings = { ASSETCATALOG_COMPILER_APPICON_NAME = Blue; }; };
            PROD = { isa = XCBuildConfiguration; name = "Release-Test"; buildSettings = { ASSETCATALOG_COMPILER_APPICON_NAME = Gold; }; };
            CUSTOM = { isa = XCBuildConfiguration; name = Beta; buildSettings = { ASSETCATALOG_COMPILER_APPICON_NAME = Blue; }; };
        }; }
        """, to: directory.appending(path: "Runner.xcodeproj/project.pbxproj"))
    }

    private func icon(_ name: String, size: Int, in directory: URL) throws {
        let set = directory.appending(path: "Runner/Assets.xcassets/\(name).appiconset")
        try write(#"{"images":[{"filename":"missing.png"},{"filename":"icon.png","size":"20x20","scale":"2x"}]}"#,
                  to: set.appending(path: "Contents.json"))
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                                                     samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                                     bytesPerRow: 0, bitsPerPixel: 0))
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to: set.appending(path: "icon.png"))
    }

    func testMatchesTargetModeFlavorAndSchemeWithoutGuessingFromDisplayName() throws {
        try project(ios)
        try icon("Default", size: 16, in: ios)
        try icon("Blue", size: 20, in: ios)
        try icon("Gold", size: 24, in: ios)
        try write(#"<Scheme><ProfileAction buildConfiguration="Beta"/></Scheme>"#,
                  to: ios.appending(path: "Runner.xcodeproj/xcshareddata/xcschemes/qa.xcscheme"))
        let configs = try [config("plain"), config("production", "test"), config("release", "test", mode: "release"),
                           config("profile", "qa", mode: "profile"), config("unknown", "missing")]
        let icons = XcodeAppIcons.load(root: root, configurations: configs)
        XCTAssertEqual(icons.mapValues(\.width), ["plain": 16, "production": 20, "release": 24, "profile": 20])
    }

    func testMacDestinationAndInvalidAssetsAreIsolated() throws {
        let mac = root.appending(path: "apps/client/macos")
        try project(mac)
        try project(ios)
        try icon("Default", size: 24, in: mac)
        try icon("Default", size: 16, in: ios)
        try icon("Blue", size: 20, in: ios)
        let blue = ios.appending(path: "Runner/Assets.xcassets/Blue.appiconset/icon.png")
        try Data("bad image".utf8).write(to: blue)
        let configs = try [config("mac", device: "macos"), config("ios"), config("broken", "test")]
        let icons = XcodeAppIcons.load(root: root, configurations: configs)
        XCTAssertEqual(icons.mapValues(\.width), ["mac": 24, "ios": 16])
    }

    func testUsesTargetResourceCatalogAndRejectsExternalImageSymlinks() throws {
        try project(ios, customCatalog: true)
        try icon("Default", size: 30, in: ios)
        let files = FileManager.default
        let catalog = ios.appending(path: "Resources/Brand.xcassets")
        try files.createDirectory(at: catalog.deletingLastPathComponent(), withIntermediateDirectories: true)
        try files.moveItem(at: ios.appending(path: "Runner/Assets.xcassets"), to: catalog)
        try icon("Default", size: 10, in: ios)
        let configs = try [config("custom")]
        XCTAssertEqual(XcodeAppIcons.load(root: root, configurations: configs)["custom"]?.width, 30)

        let file = catalog.appending(path: "Default.appiconset/icon.png")
        let outside = root.deletingLastPathComponent().appending(component: UUID().uuidString + ".png")
        try files.moveItem(at: file, to: outside)
        defer { try? files.removeItem(at: outside) }
        try files.createSymbolicLink(at: file, withDestinationURL: outside)
        XCTAssertTrue(XcodeAppIcons.load(root: root, configurations: configs).isEmpty)
    }
}
