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


def _run_sync(url: str, form_factor: str, timeout: int) -> dict[str, Any]:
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
            "--chrome-flags=--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage",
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
    """Runs in a worker thread (works with any asyncio event loop, incl. Windows selector loops)."""
    timeout = get_settings().lighthouse_timeout_s
    summary = await asyncio.to_thread(_run_sync, url, form_factor, timeout)
    # Chrome follows redirects itself, outside our per-hop check: drop results that ended up on a
    # private address. (Subresources are contained by the agents container's Docker network.)
    if summary.get("final_url"):
        await fetch.assert_public_url(summary["final_url"])
    return summary
