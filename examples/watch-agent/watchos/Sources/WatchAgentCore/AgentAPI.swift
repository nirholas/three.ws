import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct Payment: Decodable, Identifiable, Equatable, Sendable {
    public let id: String
    public let direction: String
    public let amount: String
    public let time: Double
    public var date: Date { Date(timeIntervalSince1970: time / 1000) }
    public var incoming: Bool { direction == "in" }
}

public struct Activity: Decodable, Sendable {
    public let balance: String
    public let payments: [Payment]
}

public struct Order: Decodable, Identifiable, Sendable {
    public let id: String
    public let item: String
    public let amount: String
    public let status: String
    public let paid: Bool
    public let qr: [String]?
    public var ended: Bool { !["ACTIVE", "PROCESSING"].contains(status) }
}

public struct Topup: Decodable, Identifiable, Sendable {
    public let id: String
    public let amount: String
    public let status: String
    public let arrived: Bool
    public let qr: [String]?
    public var ended: Bool { arrived || status == "FAILED" }
}

/// What the agent answered, and what to put on the screen.
public struct Answer: Decodable, Sendable {
    public let say: String
    public let show: String?
    public let order: Order?
    public let topup: Topup?
    public let activity: Activity?
}

public struct AgentError: LocalizedError, Sendable {
    public let status: Int
    public let message: String
    public var errorDescription: String? { message }
}

/// Talks to the watch-agent server. The Coinbase key stays on that server; the watch only
/// ever holds the token it was given when it was paired.
public struct AgentAPI: Sendable {
    public let server: URL
    public var token: String?

    public init(server: URL, token: String? = nil) {
        self.server = server
        self.token = token
    }

    private struct Failure: Decodable { let message: String }
    private struct Paired: Decodable { let token: String }
    private struct OrderReply: Decodable { let order: Order }
    private struct Code: Encodable { let code: String }
    private struct Words: Encodable { let text: String; let tzOffset: Int }

    public func request(_ path: String, body: Data? = nil) -> URLRequest {
        var request = URLRequest(url: server.appendingPathComponent(path), timeoutInterval: 15)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func send<T: Decodable>(_ path: String, body: Data? = nil) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request(path, body: body))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            let message = (try? JSONDecoder().decode(Failure.self, from: data))?.message
            throw AgentError(status: status, message: message ?? "The server answered \(status).")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    public func pair(code: String) async throws -> String {
        let reply: Paired = try await send("api/pair", body: JSONEncoder().encode(Code(code: code)))
        return reply.token
    }

    public func ask(_ text: String, secondsFromGMT: Int) async throws -> Answer {
        // The server counts minutes west of Greenwich, as browsers do.
        let words = Words(text: text, tzOffset: -secondsFromGMT / 60)
        return try await send("api/ask", body: JSONEncoder().encode(words))
    }

    public func activity() async throws -> Activity { try await send("api/activity") }

    public func order(_ id: String) async throws -> Order {
        let reply: OrderReply = try await send("api/orders/\(id)")
        return reply.order
    }

    public func topup(_ id: String) async throws -> Topup { try await send("api/topups/\(id)") }
}
