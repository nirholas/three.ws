import SwiftUI

@main
struct WatchAgentApp: App {
    @StateObject private var model = AgentModel()

    var body: some Scene {
        WindowGroup {
            if model.paired { HomeView(model: model) } else { PairView(model: model) }
        }
    }
}
