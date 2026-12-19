# three.ws 3D Toolkit — remote MCP server (Streamable HTTP) with headless Chromium for rendering.
#   docker build -t three-ws-3d-toolkit .
#   docker run --rm -p 8080:8080 --read-only --tmpfs /tmp:size=1g --cap-drop ALL \
#     --security-opt no-new-privileges three-ws-3d-toolkit
# Remote mode: https model URLs only, no file access, screenshot_scene off unless
# THREE_WS_3D_ALLOW_HOSTS is set. Nothing a user sends is written to disk.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    THREE_WS_3D_MODE=remote \
    THREE_WS_3D_NO_SANDBOX=1 \
    PORT=8080
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE NOTICE README.md ./
COPY renderer ./renderer
COPY workers ./workers
COPY assets ./assets
# Headless Chromium plus the system libraries it needs, and one font family for image labels.
RUN node node_modules/playwright-core/cli.js install --with-deps chromium-headless-shell \
 && apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* /tmp/* \
 && chmod -R a+rX /ms-playwright
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# The container is the sandbox boundary (non-root, read-only root fs, no capabilities);
# Chromium's own sandbox needs user namespaces Docker does not grant by default.
CMD ["node", "dist/cli.js", "--remote", "--host", "0.0.0.0"]
