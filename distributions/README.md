# distributions/

Packaging and listing sources for third-party distribution channels. Each subdirectory is the source of truth for what we publish to that channel.

| Directory | Channel |
|---|---|
| [hermes/](hermes) | Hermes agent overlay: three.ws plugin plus install scripts for Linux/macOS and Windows. |
| [nvidia-brev/](nvidia-brev/README.md) | NVIDIA Brev launchable (Dockerfile, license notes). |
| [pay-skills/](pay-skills/README.md) | Pay-skills provider catalog (PAY.md plus OpenAPI per service). |
| [rapidapi/](rapidapi/README.md) | RapidAPI Hub import files (OpenAPI 3.0.3) for the free 3D API and Crypto Data API, plus the listing steps. |
| [sync/](sync) | Scripts for one pass over every externally hosted distribution (Hermes merge and overlay refresh, extension publish). Run by hand: the daily Cloud Build job ended with Google Cloud on 2026-12-10. |
| [winget/](winget/README.md) | Windows Package Manager manifests and schemas. |
