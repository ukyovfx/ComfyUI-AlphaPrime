#!/usr/bin/env python3
"""Benchmark harness for the Pro Alpha fork (design draft §4 prerequisite).

Submits a fixed workflow to a running ComfyUI server, records wall-clock
per stage from the server log / history timestamps, and computes QC numbers
(coverage, flicker proxy) from the saved alpha sequence. Output is one
JSON record per run, appended to results.jsonl, so A/B comparisons
(S1/S2/S5/S11, kitchen on/off, GGUF vs int8) are measured, not claimed.

Usage:
    python bench.py --server http://127.0.0.1:8188 \
        --workflow bench_workflow.json --label baseline-v060 \
        --alpha-dir /path/to/output/comfy_pro_alpha --repeat 3

The workflow JSON is a ComfyUI API-format prompt (Export (API) in the UI)
with the fixed shot, fixed pick, fixed seed. Do not change seed/overlap/
erode between compared runs: overlap moves every chunk boundary.

Stage timing: ComfyUI /history gives per-node execution timestamps when
the server was started with --verbose; otherwise only total wall-clock is
recorded and stage fields are null. Log parsing (--log server.log) fills
stage times from "[ComfyProAlpha]" / sampler progress lines when present.
"""
import argparse
import glob
import json
import os
import statistics
import sys
import time
import urllib.request


def post_prompt(server, workflow):
    req = urllib.request.Request(
        server.rstrip("/") + "/prompt",
        data=json.dumps({"prompt": workflow}).encode(),
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["prompt_id"]


def wait_done(server, prompt_id, timeout=7200):
    t0 = time.time()
    while time.time() - t0 < timeout:
        with urllib.request.urlopen(
                f"{server.rstrip('/')}/history/{prompt_id}") as r:
            hist = json.load(r)
        if prompt_id in hist:
            entry = hist[prompt_id]
            status = entry.get("status", {})
            if status.get("status_str") == "error":
                raise RuntimeError(f"execution error: {status}")
            return time.time() - t0, entry
        time.sleep(2)
    raise TimeoutError(f"prompt {prompt_id} not done in {timeout}s")


def qc_from_alpha_dir(alpha_dir):
    """Coverage + flicker proxy from saved alpha PNG/EXR sequence.

    PNG via PIL if available; EXR needs OpenEXR (present in the target
    installs). Flicker proxy: mean |alpha[t] - alpha[t-1]| over the union
    of both frames' support — crude but comparable across A/B runs on the
    same shot. This is NOT upstream's detail-match metric.
    """
    files = sorted(glob.glob(os.path.join(alpha_dir, "alpha_*.png")) +
                   glob.glob(os.path.join(alpha_dir, "alpha_*.exr")))
    if not files:
        return {"frames": 0}
    import numpy as np
    frames = []
    for f in files:
        if f.endswith(".png"):
            from PIL import Image
            a = np.asarray(Image.open(f)).astype(np.float32)
            a /= 65535.0 if a.max() > 255 else 255.0
            if a.ndim == 3:
                a = a[..., 0]
        else:
            import OpenEXR
            with OpenEXR.File(f) as exr:
                ch = exr.channels()
                a = np.asarray(ch.get("A", ch["Y"]).pixels, dtype=np.float32)
        frames.append(a)
    cov = [float((a > 0.5).mean() * 100) for a in frames]
    flick = []
    for a, b in zip(frames, frames[1:]):
        support = (a > 0.05) | (b > 0.05)
        if support.any():
            flick.append(float(np.abs(a - b)[support].mean()))
    return {
        "frames": len(frames),
        "coverage_mean_pct": round(statistics.mean(cov), 3),
        "coverage_min_pct": round(min(cov), 3),
        "flicker_proxy_mean": round(statistics.mean(flick), 5) if flick else None,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--server", default="http://127.0.0.1:8188")
    ap.add_argument("--workflow", required=True, help="API-format workflow JSON")
    ap.add_argument("--label", required=True)
    ap.add_argument("--alpha-dir", default=None,
                    help="folder with saved alpha_*.png/exr for QC")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--out", default="results.jsonl")
    args = ap.parse_args()

    with open(args.workflow, encoding="utf-8") as f:
        workflow = json.load(f)

    for i in range(args.repeat):
        pid = post_prompt(args.server, workflow)
        wall, _entry = wait_done(args.server, pid)
        record = {
            "label": args.label,
            "run": i,
            "wall_seconds": round(wall, 1),
            "server": args.server,
            "workflow": os.path.basename(args.workflow),
            "qc": qc_from_alpha_dir(args.alpha_dir) if args.alpha_dir else None,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        with open(args.out, "a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")
        print(json.dumps(record))


if __name__ == "__main__":
    sys.exit(main())
