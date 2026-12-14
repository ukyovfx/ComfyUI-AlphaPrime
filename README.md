# ComfyUI AlphaPrime

SAM3 picks the subject, LTX-2.5 alpha-gen redraws the edge. One node: load a plate, click the subject, render.

## Use
1. Load plate (video or sequence, e.g. `shot_####.png`)
2. Find, then click the subject (Shift+Find detects on start/current/end frames)
3. Preview (49 frames around the pick) or Render full shot

Shortcuts: Space play, H hide mask, Ctrl+Z undo, Alt-click cut, Shift-click add, Ctrl-click remove.
Preset: Best (main) / Prime (boundary tiles, slower).

GPL-3.0. Fork of Comfy Pro Alpha Generator by Rikin Patel.

---

# ComfyUI AlphaPrime（日本語）

SAM3で対象を選び、LTX-2.5が境界を描き直す。1ノードで、プレート読み込み→対象クリック→レンダー。

## 使い方
1. プレート読み込み（動画 or 連番 `shot_####.png`）
2. Findして対象をクリック（Shift+Findで最初/現在/最後を検知）
3. Preview（選択前後49フレーム）かRender（全フレーム）

ショートカット：Space再生、Hマスク表示、Ctrl+Z取り消し、Alt+クリック除外、Shift+クリック追加、Ctrl+クリック削除。
Preset：Best（メイン）/ Prime（境界タイル、遅い）。
