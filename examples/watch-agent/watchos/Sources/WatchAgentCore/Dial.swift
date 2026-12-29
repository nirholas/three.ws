import Foundation

/// Where a payment sits on the dial. Midnight is at the top and the day runs clockwise.
/// public/dial.js does the same sums for the web version.
public struct Dot: Equatable, Sendable {
    public let angle: Double
    public let radius: Double
    public let opacity: Double

    private static let day = 86_400.0

    /// Returns nil for payments older than a week or in the future.
    public init?(time: Date, amount: String, now: Date, secondsFromGMT: Int) {
        let age = now.timeIntervalSince(time)
        guard age >= 0, age <= 7 * Self.day else { return nil }
        var local = (time.timeIntervalSince1970 + Double(secondsFromGMT)).truncatingRemainder(dividingBy: Self.day)
        if local < 0 { local += Self.day }
        angle = local / Self.day * 2 * .pi
        radius = min(7, 2.5 + log10(1 + (Double(amount) ?? 0)) * 1.5)
        opacity = age < Self.day ? 1 : 1 - 0.7 * (age / (7 * Self.day))
    }
}
