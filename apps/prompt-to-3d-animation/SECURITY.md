# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/nirholas/prompt-to-3d-animation/security/advisories/new). Include the steps to reproduce the problem and
its impact.

## Scope

The app runs a local server that holds your xAI API key. Problems that are in scope include:

- leaking the API key to the page or to other hosts
- the server answering requests from anything other than its own page on localhost
- media downloads reaching private networks (SSRF)
- path traversal in saved output files
- bypassing the limits on retries and checks, which spend money

## Supported versions

Only the latest commit on `main` is supported.
