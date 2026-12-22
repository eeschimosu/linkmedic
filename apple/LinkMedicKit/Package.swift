// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "LinkMedicKit",
    platforms: [
        .iOS(.v18),
        .macOS(.v15)
    ],
    products: [
        .library(name: "LinkMedicKit", targets: ["LinkMedicKit"])
    ],
    targets: [
        .target(
            name: "LinkMedicKit",
            swiftSettings: [
                .swiftLanguageMode(.v6)
            ]
        ),
        .testTarget(
            name: "LinkMedicKitTests",
            dependencies: ["LinkMedicKit"],
            swiftSettings: [
                .swiftLanguageMode(.v6)
            ]
        )
    ]
)
