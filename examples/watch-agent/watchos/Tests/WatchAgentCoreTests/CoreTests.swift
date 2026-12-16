import XCTest
@testable import WatchAgentCore

final class CoreTests: XCTestCase {
    // 2026-12-16 20:00 UTC, the same moment test/watch.test.mjs uses.
    let now = Date(timeIntervalSince1970: 1_797_451_200)

    func dot(hour: Double, zone: Int = 0) -> Dot? {
        Dot(time: now.addingTimeInterval((hour - 20) * 3600), amount: "5", now: now, secondsFromGMT: zone)
    }

    func testMidnightIsTopAndNoonIsBottom() throws {
        XCTAssertEqual(try XCTUnwrap(dot(hour: 0)).angle, 0, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(dot(hour: 12)).angle, .pi, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(dot(hour: 17, zone: -5 * 3600)).angle, .pi, accuracy: 1e-9)
    }

    func testOnlyTheLastWeekIsShown() {
        XCTAssertNil(Dot(time: now.addingTimeInterval(-8 * 86_400), amount: "5", now: now, secondsFromGMT: 0))
        XCTAssertNil(Dot(time: now.addingTimeInterval(1), amount: "5", now: now, secondsFromGMT: 0))
    }

    func testDecodesAnAnswer() throws {
        let json = #"{"heard":"x","say":"Flat white, $4.50.","show":"order","order":{"id":"a1","item":"Flat white","amount":"4.50","currency":"USD","status":"ACTIVE","paid":false,"url":"https://payments.coinbase.com/x","sandbox":true,"qr":["101","010","101"]}}"#
        let answer = try JSONDecoder().decode(Answer.self, from: Data(json.utf8))
        XCTAssertEqual(answer.order?.qr?.count, 3)
        XCTAssertEqual(answer.order?.ended, false)
        XCTAssertNil(answer.topup)
    }

    func testTokenIsSentOnlyWhenPaired() throws {
        let server = try XCTUnwrap(URL(string: "https://watch.example"))
        XCTAssertNil(AgentAPI(server: server).request("api/hello").value(forHTTPHeaderField: "Authorization"))
        let paired = AgentAPI(server: server, token: "t").request("api/ask", body: Data("{}".utf8))
        XCTAssertEqual(paired.value(forHTTPHeaderField: "Authorization"), "Bearer t")
        XCTAssertEqual(paired.httpMethod, "POST")
        XCTAssertEqual(paired.url?.absoluteString, "https://watch.example/api/ask")
    }
}
