"""Preflight / doctor checks for the Pro Alpha fork (R3 + kitchen detection).

Run before the LTX phase is queued. The expensive failure modes this catches:

- Comfy Kitchen int8 attention missing: sampling silently drops from
  ~3.25 s/step to ~5.09 s/step (upstream measurement, README) and nothing
  in the UI says why. Warn loudly with the measured numbers.
- Free VRAM below the estimated LTX peak: shrink the chunk (8n+1 steps)
  to fit and warn, instead of failing. The estimate is a measured total
  peak, not a free-VRAM requirement: ComfyUI streams/offloads the int8
  weights, so a render with less free than the estimate still completes
  (slower). Hard-fail only below HARD_FLOOR_BYTES, where another app is
  clearly holding the GPU and CUDA would die mid-chunk anyway.
- Model files: already covered by node.py validate_inputs/_model_problem;
  preflight re-checks at execute time because files can move between
  queueing and execution.

Pure helpers (estimate_*, format_*) have no ComfyUI imports and are unit
tested. ComfyUI/torch imports happen inside run_preflight only.
"""

GB = 1024 ** 3

# Measured anchors (upstream README / 2026-12-11 cut006 run). Estimates are
# deliberately coarse: the point is catching "another app holds the GPU"
# and "16 GB card, 4K, Best" before minutes of sampling, not predicting OOM
# to the byte. LTX int8 weights stream from disk/RAM, so resident VRAM is
# activations + resident slice, not the 20 GB file.
KITCHEN_S_PER_STEP = 3.25
PYTORCH_S_PER_STEP = 5.09
LTX_STEPS = 8
# Below this much free VRAM the LTX phase cannot run at any chunk size
# (VAE decode tiles + resident slice alone exceed it); fail fast with
# numbers. Above it, shrink the chunk and proceed.
HARD_FLOOR_BYTES = 5 * GB


def estimate_peak_vram_bytes(width, height, chunk_frames, native_edges,
                             native_width=0, native_height=0):
    """Rough peak VRAM for the LTX phase at proxy resolution.

    Base: resident slice of the int8 transformer + VAE + conditioning,
    anchored on the measured 14.2 GB peak at 1920x720 proxy / 49f chunk /
    native tiles on a 16 GB card. Activation term scales with
    pixels x chunk frames relative to that anchor.
    """
    anchor_px_frames = 1920 * 720 * 49
    base = 9.0 * GB          # weights slice + VAE + LoRA + conditioning
    activation = 3.5 * GB * (width * height * chunk_frames) / anchor_px_frames
    tiles = 1.7 * GB if native_edges and native_width > width else 0
    return int(base + activation + tiles)


def estimate_ltx_seconds(chunk_passes, kitchen_available, steps=LTX_STEPS):
    """Sampling-only estimate; excludes VAE, SAM, ViTMatte, edge colour. steps: the node's LTX steps (6 default)."""
    per_step = KITCHEN_S_PER_STEP if kitchen_available else PYTORCH_S_PER_STEP
    return chunk_passes * steps * per_step


def format_bytes(n):
    return f"{n / GB:.2f}GB"


def kitchen_warning():
    slowdown = PYTORCH_S_PER_STEP / KITCHEN_S_PER_STEP
    return (
        "[AlphaPrime][preflight] WARNING: Comfy Kitchen int8 attention is NOT "
        "available. LTX sampling will run on PyTorch attention at "
        f"~{PYTORCH_S_PER_STEP:.2f} s/step instead of ~{KITCHEN_S_PER_STEP:.2f} "
        f"s/step ({slowdown:.1f}x slower, upstream measurement). "
        "Update ComfyUI to a build with Comfy Kitchen int8 attention "
        "(0.38+, NVIDIA/AMD) or expect long renders."
    )


def fit_chunk_frames(free_bytes, width, height, chunk_frames, native_edges,
                     native_width=0, native_height=0, min_chunk_frames=17):
    """Largest LTX chunk (8n+1, <= chunk_frames) whose estimated peak fits
    in free_bytes. Never below min_chunk_frames (the caller keeps it above
    the overlap so chunk starts still advance); if even that does not fit,
    return it anyway -- the estimate is a total peak and ComfyUI offloads
    weights, so proceeding beats refusing."""
    floor = min(chunk_frames, max(9, min_chunk_frames))
    chunk = chunk_frames
    while chunk > floor:
        if estimate_peak_vram_bytes(width, height, chunk, native_edges,
                                    native_width, native_height) <= free_bytes:
            return chunk
        chunk -= 8
    return max(floor, chunk)


def vram_problem(free_bytes, total_bytes, required_bytes):
    """None unless free VRAM is below the hard floor. required_bytes is the
    estimated total peak, kept in the message for scale; it is NOT a
    free-VRAM requirement (weights stream/offload)."""
    if free_bytes >= min(required_bytes, HARD_FLOOR_BYTES):
        return None
    return (
        "[AlphaPrime][preflight] Not enough free VRAM to run LTX at any "
        f"chunk size: need at least ~{format_bytes(HARD_FLOOR_BYTES)} free "
        f"(estimated LTX peak ~{format_bytes(required_bytes)}), measured "
        f"{format_bytes(free_bytes)} free of {format_bytes(total_bytes)}. "
        "Another application is likely holding GPU memory; close it and retry."
    )


def run_preflight(*, fast_attention, kitchen_available, width, height,
                  chunk_frames, native_edges, native_width=0,
                  native_height=0, chunk_passes=1, steps=LTX_STEPS,
                  min_chunk_frames=17, log=print):
    """Execute-time checks. Returns the chunk length to actually use
    (shrunk in 8n+1 steps when free VRAM is below the estimated peak).
    Raises RuntimeError only below the hard VRAM floor.

    kitchen_available is passed in (node.py._kitchen_attention) so this
    module stays importable and testable outside ComfyUI.
    """
    if fast_attention and not kitchen_available:
        log(kitchen_warning())
    est = estimate_ltx_seconds(chunk_passes, kitchen_available and fast_attention, steps)
    log(f"[AlphaPrime][preflight] LTX sampling estimate: ~{est / 60:.1f} min "
        f"({chunk_passes} chunk-passes x {steps} steps, "
        f"{'kitchen int8' if kitchen_available and fast_attention else 'PyTorch'} attention; "
        "excludes SAM/ViTMatte/VAE/edge colour)")

    import torch
    if not torch.cuda.is_available():
        return chunk_frames
    import comfy.model_management as mm
    required = estimate_peak_vram_bytes(width, height, chunk_frames,
                                        native_edges, native_width,
                                        native_height)
    device = mm.get_torch_device()
    # Evict other ComfyUI-managed models first (SAM/ViTMatte leftovers),
    # then measure what is really free. Mirrors ensure_model_on_gpu.
    try:
        mm.free_memory(required, device)
    except Exception:
        pass
    free_bytes, total_bytes = torch.cuda.mem_get_info(device)
    log(f"[AlphaPrime][preflight] VRAM free {format_bytes(free_bytes)} / "
        f"{format_bytes(total_bytes)}, estimated LTX peak "
        f"~{format_bytes(required)}")
    problem = vram_problem(free_bytes, total_bytes, required)
    if problem:
        raise RuntimeError(problem)
    fitted = fit_chunk_frames(free_bytes, width, height, chunk_frames,
                              native_edges, native_width, native_height,
                              min_chunk_frames)
    if fitted != chunk_frames:
        log(f"[AlphaPrime][preflight] free VRAM below the estimated peak: "
            f"chunk {chunk_frames} -> {fitted} frames to fit "
            f"({format_bytes(free_bytes)} free). More, smaller chunks; "
            "quality unchanged.")
    elif free_bytes < required:
        log("[AlphaPrime][preflight] free VRAM below the estimated peak "
            "even at the smallest chunk; proceeding anyway (weights "
            "stream/offload, may run slower).")
    return fitted
