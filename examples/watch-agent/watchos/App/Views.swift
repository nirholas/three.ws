import SwiftUI
import WatchAgentCore

struct PairView: View {
    @ObservedObject var model: AgentModel
    @State private var server = ""
    @State private var code = ""

    var body: some View {
        ScrollView {
            TextField("Server address", text: $server).textInputAutocapitalization(.never)
            TextField("Pairing code", text: $code)
            Button("Pair") { Task { await model.pair(server: server, code: code) } }
                .disabled(server.isEmpty || code.count != 6)
            Text(model.caption).font(.footnote).foregroundStyle(.orange)
        }
    }
}

struct HomeView: View {
    @ObservedObject var model: AgentModel
    @Environment(\.scenePhase) private var phase
    @State private var turn = 0.0

    var body: some View {
        ZStack(alignment: .bottom) {
            DialView(payments: model.payments)
            RobotView(mood: model.mood, turn: turn)
                .clipShape(Circle())
                .padding(24)
                .focusable()
                .digitalCrownRotation($turn, from: -.pi, through: .pi, sensitivity: .medium, isContinuous: true)
            VStack(spacing: 6) {
                if !model.caption.isEmpty {
                    Text(model.caption)
                        .font(.footnote)
                        .multilineTextAlignment(.center)
                        .padding(6)
                        .background(.black.opacity(0.75), in: RoundedRectangle(cornerRadius: 10))
                }
                HStack(spacing: 14) {
                    dockButton("Payments", "list.bullet") { Task { await model.ask("Show my payments") } }
                    // Opens the system input sheet, where the owner can dictate, scribble or type.
                    TextFieldLink(prompt: Text("What do you need?")) {
                        Image(systemName: "mic.fill")
                            .frame(width: 46, height: 46)
                            .background(.white, in: Circle())
                            .foregroundStyle(.black)
                    } onSubmit: { words in
                        Task { await model.ask(words) }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Talk")
                    dockButton("Top up", "plus") { model.showsAmounts = true }
                }
            }
        }
        .ignoresSafeArea(edges: .bottom)
        .sheet(item: $model.code) { code in
            CodeView(code: model.code ?? code).task(id: code.id) { await model.follow(code) }
        }
        .sheet(isPresented: $model.showsPayments) { PaymentsView(payments: model.payments) }
        .confirmationDialog("Top up with Apple Pay", isPresented: $model.showsAmounts) {
            ForEach([10, 20, 50], id: \.self) { amount in
                Button("$\(amount)") { Task { await model.ask("Top up \(amount) dollars") } }
            }
        }
        .task(id: phase) {
            while phase == .active, !Task.isCancelled {
                await model.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private func dockButton(_ label: String, _ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).frame(width: 36, height: 36).background(.gray.opacity(0.3), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Payments of the last week, each at the hour it happened.
struct DialView: View {
    let payments: [Payment]

    var body: some View {
        TimelineView(.everyMinute) { timeline in
            Canvas { context, size in
                let centre = CGPoint(x: size.width / 2, y: size.width / 2)
                let rim = size.width / 2 - 4
                func point(_ angle: Double, _ radius: Double) -> CGPoint {
                    CGPoint(x: centre.x + sin(angle) * radius, y: centre.y - cos(angle) * radius)
                }
                func hand(_ angle: Double, from inner: Double, _ color: Color, _ width: Double) {
                    var path = Path()
                    path.move(to: point(angle, inner))
                    path.addLine(to: point(angle, rim))
                    context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width, lineCap: .round))
                }
                for hour in 0..<24 {
                    hand(Double(hour) / 24 * 2 * .pi, from: rim - (hour % 6 == 0 ? 6 : 3), hour % 6 == 0 ? .gray : .gray.opacity(0.5), 1.5)
                }
                let zone = TimeZone.current.secondsFromGMT()
                if let now = Dot(time: timeline.date, amount: "0", now: timeline.date, secondsFromGMT: zone) {
                    hand(now.angle, from: rim - 15, .white, 2.5)
                }
                for payment in payments {
                    guard let dot = Dot(time: payment.date, amount: payment.amount, now: timeline.date, secondsFromGMT: zone) else { continue }
                    let at = point(dot.angle, rim - 10)
                    let circle = Path(ellipseIn: CGRect(x: at.x - dot.radius, y: at.y - dot.radius, width: dot.radius * 2, height: dot.radius * 2))
                    if payment.incoming {
                        context.fill(circle, with: .color(.green.opacity(dot.opacity)))
                    } else {
                        context.stroke(circle, with: .color(.orange.opacity(dot.opacity)), lineWidth: 2)
                    }
                }
            }
        }
        .accessibilityLabel("\(payments.count) recent payments")
    }
}

struct CodeView: View {
    let code: ScanCode

    var body: some View {
        VStack(spacing: 6) {
            Text(code.title).font(.headline)
            if code.done {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 70)).foregroundStyle(.green)
            } else {
                // watchOS has no QR generator, so the server sends the squares and this draws them.
                Canvas { context, size in
                    let quiet = 3
                    let cell = min(size.width, size.height) / CGFloat(code.qr.count + quiet * 2)
                    for (y, row) in code.qr.enumerated() {
                        for (x, bit) in row.enumerated() where bit == "1" {
                            let square = CGRect(x: CGFloat(x + quiet) * cell, y: CGFloat(y + quiet) * cell, width: cell + 0.3, height: cell + 0.3)
                            context.fill(Path(square), with: .color(.black))
                        }
                    }
                }
                .aspectRatio(1, contentMode: .fit)
                .background(.white, in: RoundedRectangle(cornerRadius: 8))
                .accessibilityLabel("Code to scan")
            }
            Text(code.note).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
    }
}

struct PaymentsView: View {
    let payments: [Payment]

    var body: some View {
        List(payments) { payment in
            HStack {
                Text(payment.date, format: .dateTime.month().day().hour().minute()).font(.footnote).foregroundStyle(.secondary)
                Spacer()
                Text("\(payment.incoming ? "+" : "\u{2212}")\(payment.amount)").foregroundStyle(payment.incoming ? .green : .orange)
            }
        }
        .overlay {
            if payments.isEmpty { Text("No USDC payments yet.").foregroundStyle(.secondary) }
        }
    }
}
