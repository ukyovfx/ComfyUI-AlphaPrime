"""Preflight / doctor checks for the Pro Alpha fork (R3 + kitchen detection).

Run before the LTX phase is queued. The expensive failure modes this catches:

- Comfy Kitchen int8 attention missing: sampling silently drops from
  ~3.25 s/step to ~5.09 s/step (upstream measurement, README) and nothing
  in the UI says why. Warn loudly with the measured numbers.
- Free VRAM far below what the planned passes need (another app, e.g.
  Resolve, holding the GPU): fail with measured free/required numbers
  instead of dying inside CUDA mid-chunk. Pattern follows
  ensure_model_on_gpu in the SAM 3.1 pack: free_memory first, then verify,
  then raise with numbers.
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


def vram_problem(free_bytes, total_bytes, required_bytes):
    """None if there is enough free VRAM, else a measured error message."""
    if free_bytes >= required_bytes:
        return None
    return (
        "[AlphaPrime][preflight] Not enough free VRAM for the planned LTX "
        f"phase: need ~{format_bytes(required_bytes)} free, measured "
        f"{format_bytes(free_bytes)} free of {format_bytes(total_bytes)}. "
        "Another application is likely holding GPU memory (close it), or "
        "reduce chunk frames / disable native-resolution edges / use the "
        "Draft quality tier."
    )


def run_preflight(*, fast_attention, kitchen_available, width, height,
                  chunk_frames, native_edges, native_width=0,
                  native_height=0, chunk_passes=1, steps=LTX_STEPS, log=print):
    """Execute-time checks. Raises RuntimeError on hard VRAM shortage.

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
        return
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
