# syntax=docker/dockerfile:1
# Portable image for the NestJS API (Oracle Always Free VM, Fly, any Docker host).
# Build from the REPO ROOT:  docker build -f infra/api.Dockerfile -t vc-api .
# NOT used by Render (Render uses the native Node runtime, see render.yaml).

ARG NODE_VERSION=22

# ---- 1. build packages/shared -------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS shared
WORKDIR /repo/packages/shared
COPY packages/shared/package.json packages/shared/package-lock.json ./
RUN npm ci --include=dev
COPY packages/shared/ ./
RUN npm run build && npm prune --omit=dev

# ---- 2. build apps/api --------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY --from=shared /repo/packages/shared ./packages/shared
WORKDIR /repo/apps/api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --include=dev
COPY apps/api/ ./
RUN npx prisma generate && npm run build
# Keep the Prisma CLI (needed for `migrate deploy` at start) but drop other dev deps
# only if prisma is a runtime dependency; otherwise keep node_modules as-is.
RUN if node -e "process.exit(require('./package.json').dependencies?.prisma ? 0 : 1)"; then \
      npm prune --omit=dev; \
    fi

# ---- 3. runtime ---------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /repo
COPY --from=build --chown=node:node /repo/packages/shared ./packages/shared
COPY --from=build --chown=node:node /repo/apps/api ./apps/api
WORKDIR /repo/apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
