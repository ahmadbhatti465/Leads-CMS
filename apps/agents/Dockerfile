# LeadFlow AI agents (FastAPI + LangGraph) with local Lighthouse + Chromium for website audits.

# Lighthouse 13 needs Node >= 22.19, newer than Debian's package: install it (from the lockfile, so the
# version doesn't float between builds) in an official Node image and copy node + the CLI across.
FROM node:22-bookworm-slim AS lighthouse
WORKDIR /lighthouse
COPY lighthouse/package.json lighthouse/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund --fetch-retries=6

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    CHROME_PATH=/usr/bin/chromium AGENTS_HOST=0.0.0.0 AGENTS_PORT=8000

# Downloaded packages are cached between builds (the slim image deletes them by default). Docs, man pages
# and Chromium's UI translations aren't used by headless Chrome, so they're removed in the same layer.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && echo 'Binary::apt::APT::Keep-Downloaded-Packages "true";' > /etc/apt/apt.conf.d/keep-cache \
 && apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates \
 && rm -rf /usr/share/doc/* /usr/share/man/* /usr/share/info/* \
 && find /usr/lib/chromium/locales -type f ! -name 'en-US.pak' -delete

WORKDIR /app

# Lighthouse CLI (free, runs headless Chromium) and the Node it needs.
COPY --from=lighthouse /usr/local/bin/node /usr/local/bin/node
COPY --from=lighthouse /lighthouse ./lighthouse

# Dependencies first (only pyproject.toml), so editing the code doesn't reinstall ~500 MB of packages.
# Cache downloads across builds and retry flaky connections.
COPY pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/pip PIP_NO_CACHE_DIR=0 pip install --retries 10 --timeout 120 .
COPY app ./app
RUN pip install --no-deps --force-reinstall --no-cache-dir .
COPY prompts ./prompts

# Run as an unprivileged user: Chromium loads untrusted websites (with --no-sandbox, which containers
# need), so a browser exploit must not land as root.
# The embedding model cache lives in its home (a fresh named volume copies this owner).
ENV FASTEMBED_CACHE_PATH=/home/agents/fastembed
RUN useradd --system --create-home --uid 10001 agents \
 && mkdir -p "$FASTEMBED_CACHE_PATH" && chown agents "$FASTEMBED_CACHE_PATH"
USER agents

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
CMD ["python", "-m", "app"]
