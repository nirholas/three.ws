# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/nirholas/three-ws-forge-3d/security/advisories/new).
Include the steps to reproduce the problem and its impact.

## Scope

The bot decrypts end-to-end encrypted X Chat messages with its own keys, holds API keys that spend money, handles
photos people send, and can serve expiring viewer links on a public address. Problems that are in scope include:

- leaking the bot's X Chat key blob (`CHAT_PRIVATE_KEYS_B64`), API keys or tokens, for example through logs,
  error messages, files or redirects to other hosts
- reading another person's messages, photos, models or viewer links, or guessing or reusing an expired
  `/m/<token>` link
- requests the bot makes to hosts it shouldn't reach (SSRF), such as fetching a "post photo" from anywhere other
  than X's media host
- malicious images or GLB files that crash the bot, exhaust memory or escape the size and pixel limits
- getting a refused category generated anyway (minors, public figures, sexual content, violence, hate, weapons),
  including through prompt injection into the triage
- bypassing the per-user quota, the global spend cap, the refusal cooldown, or the limits that survive `/delete`
- data kept longer than the bot's `/privacy` reply says, or `/delete` leaving a person's data behind
- non-admin users reaching `/stats`, `/pause` or `/resume`
- unauthenticated access to the TripoSR worker when `LOCAL3D_TOKEN` is set

Out of scope: problems in X, xAI, fal.ai, Meshy or three.ws themselves, and in chatxdk (report those to their
owners); deployments run by other people; and findings that need the operator's env file or server access.

## Supported versions

Only the latest commit on `main` is supported.
