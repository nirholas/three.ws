# three-live worker image. Build context is the REPOSITORY ROOT, because the
# worker isolates the CLI with the same exec-core.js the sandbox runner and the
# API's local backends use (one isolation implementation, not a copy):
#
#   docker build -t three-live-worker -f workers/three-live/Dockerfile .
FROM node:22-bookworm-slim

# util-linux provides unshare, setpriv and prlimit: the namespace isolation and
# kernel resource limits every CLI run gets. curl fetches the pinned release.
RUN apt-get update && apt-get install -y --no-install-recommends util-linux ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

# Google's three-live-cli (Apache-2.0), the statically linked Linux release.
# Pinned by version and sha256: a different binary fails the build.
ARG THREE_LIVE_VERSION=1.5.1
ARG THREE_LIVE_SHA256=e23b4e72c06d14da3e6c28c1508c16d8dd207bc58c9543c1c2c83b07837f6bc3
RUN curl -fsSL -o /usr/local/bin/three-live-cli \
        "https://github.com/google/three-live/releases/download/v${THREE_LIVE_VERSION}/three-live-cli-linux-x86_64" \
    && echo "${THREE_LIVE_SHA256}  /usr/local/bin/three-live-cli" | sha256sum -c - \
    && chmod 0755 /usr/local/bin/three-live-cli \
    && /usr/local/bin/three-live-cli --help >/dev/null

WORKDIR /app
COPY api/_lib/sandbox/exec-core.js api/_lib/sandbox/exec-core.js
COPY api/_lib/sandbox/paths.js api/_lib/sandbox/paths.js
# ESM everywhere: exec-core.js is an ES module and /app has no repo package.json.
COPY workers/three-live/package.json package.json
COPY workers/three-live/package.json workers/three-live/package.json
COPY workers/three-live/server.mjs workers/three-live/cli.js workers/three-live/png.js workers/three-live/
COPY workers/three-live/test workers/three-live/test

# The test suite (real compiles, renders, exports, gym episodes and escape
# attempts) needs unshare, which `docker build` does not grant. cloudbuild.yaml
# and cloudbuild.verify.yaml run it against the built image with the namespace
# privileges Cloud Run gen2 gives, and a failure stops the deploy.

RUN chmod -R a+rX /app
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
# Root is deliberate: the 'root' isolation mode unshares the namespaces and then
# drops each CLI run to uid 65534 with no capabilities and no-new-privs. The
# server process itself never evaluates a scene script.
CMD ["node", "workers/three-live/server.mjs"]
