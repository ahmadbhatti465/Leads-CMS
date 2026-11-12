# syntax=docker/dockerfile:1
# LeadFlow web app + background worker (one image, built once; the worker runs it with another command).
# Build from the repo root:  docker compose build web
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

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
# .next/cache only speeds up the next `next build`; the server doesn't need it.
RUN npm run db:generate && npm run build -w @leadflow/web && rm -rf apps/web/.next/cache

FROM build AS prod-deps
# Drop build/test tooling (TypeScript, ESLint, Vitest, Tailwind, type packages…). Keep the two dev tools
# the containers run: tsx (worker, db:agents-role, seed) and the Prisma CLI (db:deploy), at the lockfile versions.
RUN --mount=type=cache,target=/root/.npm \
    npm prune --omit=dev --no-audit --no-fund \
 && npm install --no-save --omit=dev --no-audit --no-fund --fetch-retries=6 tsx@4.23.15 prisma@7.10.1

FROM base AS runner
# postgresql17-client provides pg_dump for the nightly backups (matches the Postgres 17 server).
RUN apk add --no-cache postgresql17-client tzdata \
 && mkdir -p /backups && chown node:node /backups
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
# Owned by the unprivileged "node" user (uid 1000) in the same layer, so nothing is stored twice: this
# container holds the DB owner login, ENCRYPTION_KEY and AUTH_SECRET, and Next writes its cache under .next.
# On a Linux host the ./backups folder must be writable by uid 1000.
COPY --from=prod-deps --chown=node:node /app ./
USER node
EXPOSE 3000
# Apply database migrations, (re)create the AI service's restricted DB login, then start the web server.
# The worker overrides this command.
CMD ["sh", "-c", "npm run db:deploy && npm run db:agents-role && npm run start -w @leadflow/web"]
