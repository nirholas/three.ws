// swift-tools-version: 5.9
// The part of the app with no screens: server calls and dial maths. `swift test` runs it on
// a Mac without a watch or a simulator. The app itself is described by project.yml.
import PackageDescription

let package = Package(
    name: "WatchAgentCore",
    platforms: [.watchOS(.v10), .macOS(.v13)],
    products: [.library(name: "WatchAgentCore", targets: ["WatchAgentCore"])],
    targets: [
        .target(name: "WatchAgentCore"),
        .testTarget(name: "WatchAgentCoreTests", dependencies: ["WatchAgentCore"]),
    ]
)
