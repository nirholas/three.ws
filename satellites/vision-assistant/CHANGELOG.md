# Changelog

## [Unreleased]

### Changed

- Ported to three.ws from Convai Vision Assistant for the web (Apache-2.0; see NOTICE). The Convai
  Web SDK and its LiveKit transport are replaced by a turn-based transport on the three.ws API:
  speech detection in the browser, 16 kHz WAV to speech recognition, one still per question to
  vision, the agent's streamed chat reply, and one speech-synthesis call per reply.
- The app server signs its own one-hour session tokens and relays each call to three.ws with the
  API key, which never reaches the browser. Relay bodies are validated, size-capped and stripped of
  extra fields; three.ws rate limits come back as readable messages.
- Characters are three.ws agents from the key's account, or the public agent directory when the
  account has none (or when `THREE_WS_CHARACTERS=public`). `THREE_WS_URL` points at another origin.
- Rebranded the interface, logo, colours, copy, documentation and screenshots to three.ws.

### Added

- Automatic account character discovery with an API key.
- Character background artwork and full-image previews with resilient image fallbacks.
- An illustrated README covering sharing sources, transcript layouts and character selection.

- Voice and text conversations with configurable three.ws characters.
- Camera, browser tab, window, screen, selected area and image sharing.
- Push to talk, hands-free mode, captions, transcript and vision pause controls.
- Compact floating window where the browser supports it.
- Server-side API key configuration with short-lived browser session tokens.
- Local development, Node and Docker deployment options.
- Unit, accessibility and browser tests; build credential and size checks.
