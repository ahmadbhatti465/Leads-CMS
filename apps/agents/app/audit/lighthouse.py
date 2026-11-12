"""Runs the free Lighthouse CLI locally (headless Chrome) and keeps only what we need."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .. import fetch
from ..config import ROOT, get_settings

CATEGORIES = ["performance", "seo", "accessibility", "best-practices"]
METRICS = {
    "first-contentful-paint": "fcp",
    "largest-contentful-paint": "lcp",
    "total-blocking-time": "tbt",
    "cumulative-layout-shift": "cls",
    "speed-index": "speed_index",
}


def lighthouse_command() -> list[str] | None:
    """Finds Lighthouse: LIGHTHOUSE_CMD, the copy in apps/agents/lighthouse, or one on PATH."""
    custom = get_settings().lighthouse_cmd
    if custom:
        return custom.split()
    local = ROOT / "lighthouse" / "node_modules" / "lighthouse" / "cli" / "index.js"
    node = shutil.which("node")
    if local.exists() and node:
        return [node, str(local)]
    found = shutil.which("lighthouse")
    return [found] if found else None


def summarize(report: dict[str, Any]) -> dict[str, Any]:
    """Reduces a ~1MB Lighthouse report to scores, key metrics and top opportunities."""
    cats = report.get("categories", {})
    audits = report.get("audits", {})
    scores = {c: (round(cats[c]["score"] * 100) if cats.get(c, {}).get("score") is not None else None) for c in CATEGORIES}
    metrics = {
        short: {"value": audits.get(key, {}).get("numericValue"), "display": audits.get(key, {}).get("displayValue")}
        for key, short in METRICS.items()
    }
    opportunities = sorted(
        (
            {
                "id": a_id,
                "title": a.get("title"),
                "display": a.get("displayValue"),
                "savings_ms": (a.get("details") or {}).get("overallSavingsMs") or 0,
            }
            for a_id, a in audits.items()
            if (a.get("details") or {}).get("type") == "opportunity" and (a.get("score") is not None and a["score"] < 0.9)
        ),
        key=lambda o: -(o["savings_ms"] or 0),
    )[:6]
    failed_seo = [
        a.get("title")
        for ref in cats.get("seo", {}).get("auditRefs", [])
        if (a := audits.get(ref["id"])) and a.get("score") == 0 and a.get("scoreDisplayMode") == "binary"
    ][:8]
    return {
        "scores": scores,
        "metrics": metrics,
        "opportunities": opportunities,
        "failed_seo_audits": failed_seo,
        "final_url": report.get("finalDisplayedUrl") or report.get("finalUrl"),
    }


def host_pin_rule(host: str, addresses: list[str]) -> str:
    """Chrome --host-resolver-rules value that sends `host` to the address we already checked."""
    ipv4 = [a for a in addresses if ":" not in a]
    addr = ipv4[0] if ipv4 else f"[{addresses[0].split('%')[0]}]"
    return f"MAP {host} {addr}"


# Names of the stack's own services (Docker DNS) and the local machine: Chrome must never resolve them,
# even when an audited page redirects or loads subresources there. IP literals are still only contained
# by the agents container's network (Postgres and the web app are its only neighbours).
INTERNAL_HOSTS = ("localhost", "*.localhost", "postgres", "redis", "web", "worker", "agents", "n8n", "caddy",
                  "host.docker.internal", "gateway.docker.internal", "*.internal", "*.local")


def resolver_rules(pin_rule: str) -> str:
    """The host pin plus rules that make the internal names fail to resolve."""
    return ", ".join([pin_rule, *(f"MAP {h} ~NOTFOUND" for h in INTERNAL_HOSTS)])


def chrome_flags(pin_rule: str | None) -> str:
    flags = "--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage"
    # Quoted: Lighthouse parses this string with yargs and hands each flag to Chrome as one argument.
    return f'{flags} --host-resolver-rules="{pin_rule}"' if pin_rule else flags


def _run_sync(url: str, form_factor: str, timeout: int, pin_rule: str | None = None) -> dict[str, Any]:
    cmd = lighthouse_command()
    if not cmd:
        raise RuntimeError("Lighthouse is not installed (run `npm install` in apps/agents/lighthouse).")
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "report.json"
        args = [
            *cmd,
            url,
            "--output=json",
            f"--output-path={out}",
            "--quiet",
            f"--only-categories={','.join(CATEGORIES)}",
            f"--chrome-flags={chrome_flags(pin_rule)}",
            "--max-wait-for-load=45000",
        ]
        if form_factor == "desktop":
            args.append("--preset=desktop")
        env = {**os.environ}
        if get_settings().chrome_path:
            env["CHROME_PATH"] = get_settings().chrome_path
        proc = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env, check=False)  # noqa: S603
        if not out.exists():
            raise RuntimeError((proc.stderr or proc.stdout or "Lighthouse failed").strip().splitlines()[-1][:300])
        report = json.loads(out.read_text(encoding="utf-8"))
    if report.get("runtimeError"):
        raise RuntimeError(report["runtimeError"].get("message", "Lighthouse runtime error"))
    return summarize(report)


async def run_lighthouse(url: str, form_factor: str) -> dict[str, Any]:
    """Runs in a worker thread (works with any asyncio event loop, incl. Windows selector loops).

    Chrome resolves hostnames itself, outside our SSRF guard. So the page's host is pinned to the public
    address we just checked (a DNS answer that changes in between — rebinding — can't point Chrome at an
    internal host), the stack's service names and localhost don't resolve at all (INTERNAL_HOSTS), and the
    final URL is checked afterwards. Other private addresses reached by IP literal are only contained by
    the agents container's Docker network: run the AI service in Docker when auditing untrusted sites
    from a machine on a private network.
    """
    timeout = get_settings().lighthouse_timeout_s
    pin_rule = None
    host = urlparse(url).hostname
    if host and not get_settings().allow_private_urls:
        pin_rule = resolver_rules(host_pin_rule(host, await fetch.public_addresses(host)))
    summary = await asyncio.to_thread(_run_sync, url, form_factor, timeout, pin_rule)
    # Chrome follows redirects itself, outside our per-hop check: drop results that ended up on a
    # private address. (Subresources are contained by the agents container's Docker network.)
    if summary.get("final_url"):
        await fetch.assert_public_url(summary["final_url"])
    return summary
