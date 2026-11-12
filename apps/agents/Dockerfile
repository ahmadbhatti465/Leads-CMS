# LeadFlow AI agents (FastAPI + LangGraph) with local Lighthouse + Chromium for website audits.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    CHROME_PATH=/usr/bin/chromium AGENTS_HOST=0.0.0.0 AGENTS_PORT=8000

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium nodejs npm fonts-liberation ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Lighthouse CLI (free, runs headless Chromium).
COPY lighthouse/package.json lighthouse/
RUN --mount=type=cache,target=/root/.npm cd lighthouse && npm install --omit=dev --no-audit --no-fund --fetch-retries=6

COPY pyproject.toml ./
COPY app ./app
# Cache downloads across builds and retry flaky connections.
RUN --mount=type=cache,target=/root/.cache/pip PIP_NO_CACHE_DIR=0 pip install --retries 10 --timeout 120 .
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
