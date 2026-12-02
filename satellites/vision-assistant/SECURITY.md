# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues, discussions or pull requests.

Open a private report through
[GitHub Security Advisories](https://github.com/nirholas/three.ws/security/advisories/new) with
"three.ws Vision Assistant" in the title. Include what you found, the steps to reproduce it, and the
version or commit you tested. We will confirm that we received your report and keep you informed
while we work on a fix.

## Supported versions

There is no release yet: only the latest commit on `main` is supported. Once releases begin, fixes
are made on `main` and shipped in the next release, and older releases do not receive fixes.

## Handling keys

This app is designed so that a three.ws API key never reaches the browser. The key stays on the
server. The browser receives only a session token, valid for one hour, that the app server signs
and checks itself; three.ws never sees it. If you find a way for the key to reach the browser, a
build output or a log, or a way to use the relay without a valid session token, please report it as
a vulnerability.
