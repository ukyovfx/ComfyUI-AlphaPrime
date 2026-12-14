# ComfyUI AlphaPrime

SAM3 picks the subject, LTX-2.5 alpha-gen redraws the edge. One node: load a plate, click the subject, render.

## Install

1. In ComfyUI Manager, search **ComfyUI Alpha Prime** and install. Or clone manually:
   `git clone https://github.com/ukyovfx/ComfyUI-AlphaPrime ComfyUI/custom_nodes/ComfyUI-AlphaPrime`
   then `pip install -r requirements.txt` in the ComfyUI Python environment.
2. Install the two dependency node packs from Manager: **ComfyUI-SAM3** and **ComfyUI-LTXVideo**.
3. Download the models below into the listed `ComfyUI/models/` folders, then restart ComfyUI (or press R to refresh model lists). Missing models show as `MISSING:` in the node with the exact file name.

| File | Folder | Source |
|---|---|---|
| `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` | `diffusion_models/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors) |
| `ltx-2.5-22b-ic-lora-alpha-gen-0.9.safetensors` | `loras/` | [LTX-2.5-22b-IC-LoRA-Alpha-Gen](https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Alpha-Gen/blob/main/ltx-2.5-22b-ic-lora-alpha-gen-0.9.safetensors) |
| `ltx-2.5-video-vae-conv-bf16.safetensors` | `vae/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/vae/ltx-2.5-video-vae-conv-bf16.safetensors) |
| `ltx-2.5-audio-vae-bf16.safetensors` | `vae/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/vae/ltx-2.5-audio-vae-bf16.safetensors) |
| SAM 3.1 weights | per ComfyUI-SAM3 | see the ComfyUI-SAM3 pack (gated on Hugging Face) |

Optional: `ltx-2.5-22b-ic-lora-clean-plate-1.0.safetensors` in `loras/` (edge colour = perfect only; gated). The text encoder is not needed: the built-in empty prompt is used by default.
ViTMatte and Depth Anything download automatically on first run.

## Use
1. Load plate (video or sequence, e.g. `shot_####.png`)
2. Find, then click the subject (Shift+Find detects on start/current/end frames)
3. Preview (49 frames from the pick frame) or Render full shot (In / Out on the scrubber limit the range)

Shortcuts: Space play, J / K / L reverse / stop / play, I / O set In / Out, H hide mask, Ctrl+Z undo, Alt-click cut, Shift-click add, Ctrl-click remove.
Preset: Best (main) / Prime (boundary tiles, slower).

GPL-3.0. Fork of Comfy Pro Alpha Generator by Rikin Patel.

---

# ComfyUI AlphaPrime（日本語）

SAM3で対象を選び、LTX-2.5が境界を描き直す。1ノードで、プレート読み込み→対象クリック→レンダー。

## 導入

1. ComfyUI Managerで **ComfyUI Alpha Prime** を検索してインストール。手動なら
   `git clone https://github.com/ukyovfx/ComfyUI-AlphaPrime ComfyUI/custom_nodes/ComfyUI-AlphaPrime`
   のあと、ComfyUIのPython環境で `pip install -r requirements.txt`。
2. 依存ノードパック2つをManagerから入れる：**ComfyUI-SAM3** と **ComfyUI-LTXVideo**。
3. 下のモデルを `ComfyUI/models/` の各フォルダへ置き、ComfyUIを再起動（またはRキーでモデル一覧更新）。足りないモデルはノードに `MISSING:` とファイル名で表示される。

| ファイル | フォルダ | 入手先 |
|---|---|---|
| `ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors` | `diffusion_models/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors) |
| `ltx-2.5-22b-ic-lora-alpha-gen-0.9.safetensors` | `loras/` | [LTX-2.5-22b-IC-LoRA-Alpha-Gen](https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Alpha-Gen/blob/main/ltx-2.5-22b-ic-lora-alpha-gen-0.9.safetensors) |
| `ltx-2.5-video-vae-conv-bf16.safetensors` | `vae/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/vae/ltx-2.5-video-vae-conv-bf16.safetensors) |
| `ltx-2.5-audio-vae-bf16.safetensors` | `vae/` | [Lightricks/LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5/blob/main/vae/ltx-2.5-audio-vae-bf16.safetensors) |
| SAM 3.1 weights | ComfyUI-SAM3の指示通り | ComfyUI-SAM3パック参照（Hugging Faceで要承認） |

任意：`ltx-2.5-22b-ic-lora-clean-plate-1.0.safetensors` を `loras/` へ（edge colour = perfect用、要承認）。テキストエンコーダは不要で、内蔵の空プロンプトが既定。
ViTMatteとDepth Anythingは初回実行時に自動ダウンロードされる。

## 使い方
1. プレート読み込み（動画 or 連番 `shot_####.png`）
2. Findして対象をクリック（Shift+Findで最初/現在/最後を検知）
3. Preview（選択フレームから49フレーム）かRender（全フレーム。スクラバーのIn / Outで範囲を絞れる）

ショートカット：Space再生、J / K / L 逆再生 / 停止 / 再生、I / O でIn / Out、Hマスク表示、Ctrl+Z取り消し、Alt+クリック除外、Shift+クリック追加、Ctrl+クリック削除。
Preset：Best（メイン）/ Prime（境界タイル、遅い）。
