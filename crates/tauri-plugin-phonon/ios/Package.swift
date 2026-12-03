// swift-tools-version:5.3
// Apache-2.0 / MIT Tauri plugin template layout; PhononCoreML is Apache-2.0.
import PackageDescription

let package = Package(
    name: "tauri-plugin-phonon",
    platforms: [.iOS("18.0")],
    products: [
        .library(name: "tauri-plugin-phonon", type: .static, targets: ["tauri-plugin-phonon"]),
    ],
    dependencies: [
        .package(name: "Tauri", path: "../.tauri/tauri-api"),
    ],
    targets: [
        .binaryTarget(name: "PhononTDT", path: "PhononTDT.xcframework"),
        .target(
            name: "PhononCoreML",
            dependencies: ["PhononTDT"],
            path: "Sources/PhononCoreML",
            exclude: ["LICENSE", "NOTICE", "VENDORED.md"]
        ),
        .target(
            name: "tauri-plugin-phonon",
            dependencies: ["Tauri", "PhononCoreML"],
            path: "Sources",
            exclude: ["PhononCoreML"]
        ),
    ]
)
