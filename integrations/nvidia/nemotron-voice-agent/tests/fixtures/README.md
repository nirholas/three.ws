# Audio fixtures

Real replies synthesized on 2026-12-08 by NVIDIA Magpie TTS Multilingual
(`magpie-tts-multilingual`, voice `Magpie-Multilingual.EN-US.Aria`, the
default voice of the blueprint's Generic Assistant) through NVIDIA's hosted
endpoint, saved as 16 kHz mono 16-bit PCM WAV.

| File | Text | Gesture it should cue |
| --- | --- | --- |
| `magpie-aria-greeting.wav` | Hello! I'm Nemotron, speaking through a three.ws avatar. | wave |
| `magpie-aria-agree.wav` | Yes, I can help with that. | nod |
| `magpie-aria-farewell.wav` | Thanks for talking with me. Goodbye! | wave |

Used by `tests/test_threews_face.py` (audio frames pass through the overlay
untouched) and by the repository's `tests/nvidia-voice-agent-face-sync.test.js`
(the audio-to-mouth offset analysis recovers a known delay from real speech).
