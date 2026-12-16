# Watch agent for Apple Watch

> **Not built yet.** This was written on a machine without Xcode. Neither the app nor the Swift tests have been compiled. The server it talks to is tested. If you build it, please open an issue with what you had to change.

A native app for watchOS 10 and later. The robot is drawn in code with SceneKit, so there is no model file. Apple has deprecated SceneKit, but at the time of writing it is the 3D framework a watch app can use.

- **Talk:** the microphone opens the watch's own input sheet, where you can dictate, scribble or type.
- **Listen:** answers are spoken aloud.
- **Turn the Digital Crown** to turn the robot.
- **Tap on the wrist** when a payment arrives while the app is open.

## Build it

On a Mac with Xcode:

```bash
brew install xcodegen
cd examples/watch-agent/watchos
swift test                # server calls and dial maths, no watch needed
xcodegen && open WatchAgent.xcodeproj
```

Choose your team under Signing, then run it on a watch or in the simulator. The app only connects over https, so put the server behind an https address first and set `PUBLIC_URL` to it. Type that address and the pairing code on the watch once; the token is kept in the keychain.

## Why Apple Pay opens on the phone

Coinbase's Apple Pay button has to be shown in a web view, and watchOS has none. So the watch shows a code, and the phone finishes the payment.

Paying on the watch itself is possible with Apple's PassKit, but it needs an Apple merchant ID and a card processor that accepts the Apple Pay token. That is a separate account and a separate integration, so it is not included here.
