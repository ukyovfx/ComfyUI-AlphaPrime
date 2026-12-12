# ComfyUI Alpha Prime

**Click one subject in your plate. Get a clean alpha with hair-level edges.**

ComfyUI Alpha Prime is one node that mattes a single chosen subject from a video
plate: **SAM 3.1** picks and tracks that one subject, everyone else is painted
out of a copy of the plate, and **LTX-2.5 alpha-gen** redraws the edge — hair
strands included. Native 4K edges, EXR / PNG16 output, plate frame numbers kept.

It is a fork of
[Comfy Pro Alpha Generator](https://github.com/rik-python/ComfyUI-Comfy-Pro-Alpha-Generator)
by Rikin Patel (GPL-3.0), reworked around SAM 3.1 Multiplex, with stability
fixes for 16 GB cards, a Draft preview tier, and measured numbers instead of
claims.

## Install (5 minutes)

### Option A: ComfyUI Manager

Search for **AlphaPrime** in the Manager and install. Then install the two
companion packs the same way: **ComfyUI-LTXVideo** and **ComfyUI-SAM3**
(the SAM 3.1 build by ukyovfx).

### Option B: manual

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/ukyovfx/ComfyUI-AlphaPrime
git clone https://github.com/ukyovfx/ComfyUI-SAM3
git clone https://github.com/Lightricks/ComfyUI-LTXVideo
pip install -r ComfyUI-AlphaPrime/requirements.txt
```

Restart ComfyUI. The node appears as **AlphaPrime** in the `AlphaPrime`
category. An example workflow is in `example_workflow.json` — drag it into
ComfyUI to start.

## Models (download these yourself)

No weights are redistributed in this repo. Each model keeps its own license.

| File | Put it in | Where to get it |
|---|---|---|
| `sam3.1_multiplex_fp16.safetensors` (~1.63 GB) | `ComfyUI/models/checkpoints/` | Meta's gated SAM 3.1 repo on Hugging Face — request access, accept the SAM License, download |
| `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` (~20 GB) | `ComfyUI/models/diffusion_models/` | Lightricks LTX-2.5 on Hugging Face (LTX-2.x Community License) |
| `ltx-2.5-22b-ic-lora-alpha-gen-0.9.safetensors` (~1.2 GB) | `ComfyUI/models/loras/` | Lightricks LTX-2.5 IC-LoRA Alpha-Gen |
| `ltx-2.5-video-vae-conv-bf16.safetensors` | `ComfyUI/models/vae/` | Lightricks LTX-2.5 (only the conv VAE can encode the plate) |
| `ltx-2.5-audio-vae-bf16.safetensors` | `ComfyUI/models/vae/` | Lightricks LTX-2.5 |
| ViTMatte, Depth Anything V2 Small | — | Auto-downloaded on first run |

You do **not** need the 13 GB text encoder: a precomputed empty prompt is
bundled (`data/empty_prompt_ltx-2.5.safetensors`, LTX-2.x Community License,
full text in `LICENSE-LTX-2.x`).

## First run

1. Load `example_workflow.json`, or add the **AlphaPrime** node and feed it a
   plate (image batch), fps, and first frame number.
2. Press **Load plate**, then click your subject on the preview frame
   (or type what to find, e.g. `person`, and pick the detection).
3. Press **Preview** — 49 frames render so you can judge the matte.
4. Happy? Press **Render** for the full shot. Alpha and RGBA sequences land
   under `output/alphaprime/` by default.

### Quality tiers

- **Best** — 2 LTX passes. Final quality.
- **Fast** — 1 LTX pass, about half the time.
- **Draft** — 1 pass, no native-resolution tiles. For look-dev and triage.

## Requirements

- **ComfyUI**: a recent build. For full speed it must provide the Comfy
  Kitchen int8 attention backend; without it sampling falls back to PyTorch
  attention and runs roughly 1.6x slower. AlphaPrime checks this at run
  start and prints a clear warning with the measured cost if it is missing —
  check the console log before blaming the model.
- **GPU**: NVIDIA CUDA. Verified on RTX 5080 16 GB (peak ~14.2 GB, 4K plate,
  Best). RTX 5090 works and is faster. 12 GB cards are untested.
- **RAM**: grows with shot length at 4K (upstream measured 24 GB for a
  49-frame 4K preview, 97 GB for 242 frames with native edges). Split long
  4K shots on smaller machines.

## Why SAM + LTX (and why 3.1)

LTX alpha-gen draws hair no discriminative matte gets, but it mattes
*everyone* in the frame — it cannot be told which subject you want. SAM picks
the one subject and tracks it; LTX draws that subject's edge on a plate where
the others are gone.

Measured upstream on a 247-frame plate (reference: LTX alpha-gen on the whole
plate; not hand-pulled ground truth): a SAM mask alone keeps **29.4%** of
LTX's hair detail at 2.6x the flicker; the combined pipeline keeps **88.7%**
at 1.2x. The final edge is decided by LTX; SAM decides *who*, how they are
separated from neighbours, and that limbs are not dropped. SAM 3.1 vs 3.0 is
therefore mostly about identity keeping and footprint (checkpoint
3.21 GB → 1.63 GB), not edge detail.

## Measured numbers (sources marked)

- SAM 3.1 propagation: ~20 s for 50 frames, 4096x1536 plate (this fork,
  RTX 5080). Tracking is a few percent of total time; LTX passes dominate.
- LTX steps, 49-frame Fast preview, 4096x1536 plate, RTX 5080 (this fork):
  8 steps 142 s; **6 steps 115 s (-19%)**, coverage unchanged
  (9.79% vs 9.78%), edge-band mean alpha difference 0.035 — the same order
  as changing the seed (~0.028 by upstream's measurement), i.e. redraw
  variation within the margin of error, not systematic quality loss.
  **6 steps is therefore the default for every tier**; switch to 8 in the
  `LTX steps` widget only if you want the original schedule. 5 steps
  measured no faster than 6 (fixed overhead dominates), so it is not offered.
- 49-frame preview, Best, 1080p: 4.7 min (upstream, RTX 5090). Fast is about
  half. Native-resolution edges off is 2–3x faster above 1080p, at the cost
  of upscaled edges.
- int8 attention: 5.09 → 3.25 s/step (upstream measurement).
- 100-frame full shot, 4096x1536 plate, small subject, RTX 5080 (this fork,
  2026-12-12): Fast 251 s; with `proxy size: auto` (0.75x proxy) **186 s
  (-26%)**, coverage unchanged (9.54% vs 9.55%), flicker unchanged.
  Best + native edges 1562 s; with ROI-cropped tiles **1137 s (-27%)**,
  edge-band alpha difference 0.046 vs full tiles.

Numbers from different machines are not comparable. `bench/` contains the
harness used for this fork's figures.

## Troubleshooting

- **"Model setup: ... not installed"** — a weight is missing or in the wrong
  folder. The message names the exact file and folder. After adding files,
  press **R** in ComfyUI to refresh the lists.
- **Runs much slower than the numbers above** — check the console for the
  kitchen-attention warning. Update ComfyUI, or accept the ~1.6x cost.
- **Stops with a free-VRAM message** — another application (Resolve, a
  second ComfyUI, a game) holds the GPU. AlphaPrime measures free VRAM
  before starting and stops with numbers instead of crashing inside CUDA.
  Close the other app and retry.
- **Matte only on the pick frame** — you are on an old SAM3 pack without the
  click/box-first propagation fix. Use the ukyovfx ComfyUI-SAM3 build.
- **Long 4K shot runs out of RAM** — split the shot, or turn native edges
  off for the preview pass.

## Known limitations

- One subject per run (plus optional overlap handling, which costs a third
  LTX pass).
- Simultaneous tracked objects are capped at 16 in the SAM 3.1 session;
  exceeding it is a hard error, not a silent drop.
- Verified environment: Windows + RTX 5080 16 GB. Linux/macOS and smaller
  cards are untested.
- Quality is generative: edges are redrawn, not measured. For legal or
  forensic accuracy use a discriminative matte.

## License and attribution

- Code: GPL-3.0-or-later, same as upstream. Original work © Rikin Patel;
  this fork's changes are in the commit history.
- `data/empty_prompt_ltx-2.5.safetensors` and LTX model usage:
  LTX-2.x Community License (`LICENSE-LTX-2.x`). Note its commercial terms:
  entities with annual revenue ≥ USD 10M need a paid license.
- SAM 3.1 weights: Meta SAM License, obtained by you from Hugging Face.
- Images in `docs/` are this fork's own; upstream demo assets are not reused.
