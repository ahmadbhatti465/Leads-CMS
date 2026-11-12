# syntax=docker/dockerfile:1
# LeadFlow web app + background worker (same image, different command).
# Build from the repo root:  docker compose build web worker
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
# Cache downloads across builds and retry flaky connections.
RUN --mount=type=cache,target=/root/.npm     npm ci --no-audit --no-fund --fetch-retries=6 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

FROM base AS build
# Copy every node_modules folder npm created (root and per-workspace), then the source on top.
COPY --from=deps /app ./
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run db:generate && npm run build -w @leadflow/web

FROM base AS runner
# postgresql17-client provides pg_dump for the nightly backups (matches the Postgres 17 server).
RUN apk add --no-cache postgresql17-client tzdata
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app ./
# Run as the image's unprivileged "node" user (uid 1000): this container holds the DB owner login,
# ENCRYPTION_KEY and AUTH_SECRET. Next writes its cache under .next. On a Linux host the ./backups
# folder must be writable by uid 1000.
RUN mkdir -p /backups apps/web/.next/cache && chown -R node:node /backups apps/web/.next
USER node
EXPOSE 3000
# Apply database migrations, (re)create the AI service's restricted DB login, then start the web server.
# The worker overrides this command.
CMD ["sh", "-c", "npm run db:deploy && npm run db:agents-role && npm run start -w @leadflow/web"]
