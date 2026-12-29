# violin-mcp: the MCP server that lets Claude read the owner's synced practice (DECISIONS.md,
# 2026-12-12). Built from the repository root, because it runs the app's own report modules
# (practicelog.js, drills.js, plan.js, ear.js and what they require). Runs as the app's uid
# (app.yaml podSecurity) with a read-only root; it writes only to FILES_DIR, the volume with
# the player's recordings (files.mjs).
FROM docker.io/library/node:26.15.0-alpine3.25@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS deps
WORKDIR /app/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM docker.io/library/node:26.15.0-alpine3.25@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
ENV NODE_ENV=production
WORKDIR /app
COPY *.js ./
COPY packs/ ./packs/
COPY --from=deps /app/mcp/node_modules ./mcp/node_modules
COPY mcp/package.json mcp/*.mjs ./mcp/
EXPOSE 8080
CMD ["node", "/app/mcp/server.mjs"]
