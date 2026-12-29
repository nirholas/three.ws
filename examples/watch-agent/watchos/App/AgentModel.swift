import AVFoundation
import SwiftUI
import WatchAgentCore
import WatchKit

/// A code for someone to scan: a payment to take, or an Apple Pay top-up to finish on the phone.
struct ScanCode: Identifiable {
    enum Kind { case order, topup }
    let id: String
    let kind: Kind
    let title: String
    let qr: [String]
    var note: String
    var done = false
}

@MainActor
final class AgentModel: ObservableObject {
    enum Mood { case resting, talking, happy }

    @Published private(set) var paired = false
    @Published private(set) var caption = ""
    @Published private(set) var payments: [Payment] = []
    @Published private(set) var mood = Mood.resting
    @Published var code: ScanCode?
    @Published var showsPayments = false
    @Published var showsAmounts = false

    private var api: AgentAPI?
    private var seen: Set<String>?
    private let voice = AVSpeechSynthesizer()

    init() {
        if let saved = UserDefaults.standard.string(forKey: "server"), let server = URL(string: saved), let token = Vault.token {
            api = AgentAPI(server: server, token: token)
            paired = true
        }
    }

    func pair(server: String, code: String) async {
        let address = server.contains("://") ? server : "https://\(server)"
        guard let url = URL(string: address), url.scheme == "https", url.host != nil else {
            caption = "Enter the server address, like watch.example.com."
            return
        }
        do {
            let token = try await AgentAPI(server: url).pair(code: code)
            Vault.token = token
            UserDefaults.standard.set(url.absoluteString, forKey: "server")
            api = AgentAPI(server: url, token: token)
            caption = ""
            paired = true
        } catch {
            caption = error.localizedDescription
        }
    }

    func ask(_ words: String) async {
        guard let api, !words.isEmpty else { return }
        caption = "\u{201C}\(words)\u{201D}"
        do {
            let answer = try await api.ask(words, secondsFromGMT: TimeZone.current.secondsFromGMT())
            say(answer.say)
            if let order = answer.order, let qr = order.qr {
                code = ScanCode(id: order.id, kind: .order, title: "$\(order.amount)", qr: qr, note: order.item)
            } else if let topup = answer.topup, let qr = topup.qr {
                code = ScanCode(id: topup.id, kind: .topup, title: "+$\(topup.amount)", qr: qr, note: "Scan with your phone")
            } else if let activity = answer.activity {
                payments = activity.payments
                showsPayments = true
            } else if answer.show == "topup" {
                showsAmounts = true
            }
        } catch {
            fail(error)
        }
    }

    /// Runs while a code is on screen, and stops when it closes.
    func follow(_ shown: ScanCode) async {
        guard let api else { return }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, code?.id == shown.id else { return }
            do {
                let done: Bool, ended: Bool, speech: String
                switch shown.kind {
                case .order:
                    let order = try await api.order(shown.id)
                    (done, ended, speech) = (order.paid, order.ended, "$\(order.amount) paid.")
                case .topup:
                    let topup = try await api.topup(shown.id)
                    (done, ended, speech) = (topup.arrived, topup.ended, "$\(topup.amount) added to your wallet.")
                }
                guard code?.id == shown.id else { return }
                if done {
                    code?.done = true
                    code?.note = "Done"
                    celebrate(speech)
                    return
                }
                if ended {
                    code?.note = "This did not go through."
                    return
                }
            } catch {
                code?.note = error.localizedDescription
            }
        }
    }

    func refresh() async {
        guard let api else { return }
        do {
            payments = try await api.activity().payments
            if let seen, let new = payments.first(where: { $0.incoming && !seen.contains($0.id) }) {
                celebrate("\(new.amount) USDC just came in.")
            }
            seen = Set(payments.map(\.id))
        } catch {
            if seen == nil { fail(error) }
        }
    }

    private func celebrate(_ words: String) {
        WKInterfaceDevice.current().play(.success)
        say(words, mood: .happy)
    }

    private func say(_ words: String, mood: Mood = .talking) {
        caption = words
        self.mood = mood
        voice.stopSpeaking(at: .immediate)
        voice.speak(AVSpeechUtterance(string: words))
        Task {
            try? await Task.sleep(for: .seconds(6))
            if caption == words {
                caption = ""
                self.mood = .resting
            }
        }
    }

    private func fail(_ error: Error) {
        if (error as? AgentError)?.status == 401 {
            Vault.token = nil
            paired = false
        }
        caption = error.localizedDescription
    }
}
