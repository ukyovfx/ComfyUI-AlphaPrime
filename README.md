<!-- Name decided by Matsuo 2026-12-11: AlphaPrime. -->

# AlphaPrime

**One ComfyUI node that mattes one chosen subject with generative-quality edges.**
Click the subject on the plate: SAM 3.1 picks and tracks that one subject, everyone
else is painted out of a copy of the plate, and LTX-2.5 alpha-gen draws the edge —
hair strands included. Native 4K edges, EXR/PNG16 out, plate frame numbers kept.

AlphaPrime is a fork of
[Comfy Pro Alpha Generator](https://github.com/rik-python/ComfyUI-Comfy-Pro-Alpha-Generator)
by Rikin Patel (GPL-3.0), reworked around **SAM 3.1 Multiplex** instead of SAM 3.0,
with stability fixes for 16 GB cards and honest, measured numbers.

## Why SAM + LTX (and why 3.1)

LTX-2.5 alpha-gen draws hair no discriminative matte gets, but it mattes *everyone*
in the frame — it cannot be told which subject you want. SAM picks the one subject
and tracks it; LTX draws that subject's edge on a plate where the others are gone.

Measured upstream on a 247-frame plate (reference: LTX alpha-gen on the whole plate;
not hand-pulled ground truth): a SAM mask alone keeps **29.4%** of LTX's hair detail
at 2.6x the flicker; the combined pipeline keeps **88.7%** at 1.2x. The final edge
is decided by LTX; SAM decides *who*, how they are separated from neighbours, and
that limbs are not dropped. That is also why SAM 3.1 vs 3.0 is mostly about identity
keeping and footprint (checkpoint 3.21 GB → 1.63 GB), not edge detail.

## Requirements

- **ComfyUI**: recent build with the Comfy Kitchen int8 attention backend available.
  Without it the node silently falls back to PyTorch attention and sampling is
  roughly 1.6x slower (upstream measurement: 3.25 vs 5.09 s/step). Check the log
  line from the preflight/doctor step before blaming the model.
  <!-- TODO: pin the exact tested ComfyUI revision here before release. -->
- **GPU**: NVIDIA CUDA. Verified on RTX 5080 16 GB (peak ~14.2 GB at 4K preview,
  Best quality). 12 GB cards are untested.
- **RAM**: grows with shot length at 4K. Upstream measured 24 GB for a 49-frame
  4K preview and 97 GB for a 242-frame 4K shot (native edges on, RTX 5090 machine).
  Split long 4K shots on smaller machines.
- **Companion packs**: ComfyUI-LTXVideo; a SAM 3.1-capable SAM3 pack
  (see Models). <!-- TODO: link the SAM 3.1 pack once its repo is public. -->

## Models (none are redistributed here)

Download each weight yourself under its own license; this repo ships no weights.

| Model | Where | Notes |
|---|---|---|
| SAM 3.1 Multiplex checkpoint (`sam3.1_multiplex_fp16.safetensors`, ~1.63 GB) | Meta's gated Hugging Face repo; request access and accept the SAM License | Place in `ComfyUI/models/checkpoints/`. SAM 3.0 weights are not used. |
| LTX-2.5 model (int8 convrot recommended) | Lightricks / Comfy-Org LTX-2.5 releases, under the LTX-2.x Community License | Note the license's commercial-entity terms (annual revenue ≥ USD 10M needs a paid license). |
| Alpha-Gen IC-LoRA | Same LTX-2.5 release channels | Required for alpha generation. |
| LTX conv video VAE + audio VAE | Same | Only the conv VAE can encode the plate. |
| ViTMatte | Auto-downloaded on first run | Edge refinement. |
| Depth Anything V2 Small (~99 MB) | Auto-downloaded | Overlap mode front/back decisions. |

The one bundled tensor, `data/empty_prompt_ltx-2.5.safetensors` (25 KB, a precomputed
empty-prompt conditioning so the 13 GB text encoder never loads), is distributed
under the LTX-2.x Community License; a full copy is in `LICENSE-LTX-2.x`.

## Measured numbers (sources marked)

- SAM 3.1 propagation: ~20 s for 50 frames, 4096x1536 plate (this fork, RTX 5080).
  Tracking is a few percent of total time; LTX passes dominate.
- 49-frame preview, Best quality, 1080p: 4.7 min (upstream measurement, RTX 5090).
  Fast quality (1 LTX pass) is about half. Native-resolution edges off is 2–3x
  faster on plates above 1080p, at the cost of upscaled edges.
- int8 attention: 5.09 → 3.25 s/step, edge movement 0.004 (upstream measurement).

Numbers from different machines are not comparable; the bench table in this repo
records machine, ComfyUI revision, and settings for every figure we publish.
<!-- TODO: link bench results once the bench harness lands. -->

## Known limitations

- One subject per run (plus optional overlap handling). Crowds crossing the
  subject need overlap mode and cost a third LTX pass.
- Simultaneous tracked objects are capped (16 in the SAM 3.1 session); exceeding
  it is a hard error, not a silent drop.
- If another application holds VRAM, the run stops with a measured free-VRAM
  message instead of crashing inside CUDA. Close the other app and retry.
- Verified environment is Windows + RTX 5080 16 GB. Linux/macOS and smaller
  cards are untested.
- Quality is generative: edges are redrawn, not measured. For legal/forensic
  accuracy use a discriminative matte.

## License and attribution

- Code: GPL-3.0-or-later, same as upstream. Original work © Rikin Patel;
  this fork's changes are listed in the changelog. Modified files carry notices.
- `data/empty_prompt_ltx-2.5.safetensors` and LTX model usage:
  LTX-2.x Community License (`LICENSE-LTX-2.x`).
- SAM 3.1 weights: Meta SAM License, obtained by you from Hugging Face.
- Example images in `docs/` are this fork's own; upstream demo assets are not reused.
