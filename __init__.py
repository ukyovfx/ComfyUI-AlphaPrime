"""AlphaPrime (fork of Comfy Pro Alpha Generator by Rikin Patel): SAM 3.1 picks the subject, LTX-2.5 alpha-gen draws the edges (V3 API)."""
import os

try:
    import folder_paths
except ImportError:  # imported outside ComfyUI (pytest sets up the pack as a package for tests/): register nothing
    folder_paths = None

WEB_DIRECTORY = "./web"
__all__ = ["WEB_DIRECTORY", "comfy_entrypoint"]

if folder_paths is not None:
    from typing_extensions import override

    from comfy_api.latest import ComfyExtension, io

    # models/vitmatte/<hf-folder> (e.g. vitmatte-base-composition-1k); auto-downloaded on first run if empty.
    folder_paths.add_model_folder_path("vitmatte", os.path.join(folder_paths.models_dir, "vitmatte"))

    from .internal import NODES as INTERNAL  # noqa: E402
    from .node import AlphaPrimeGenerator, LegacySelectiveMatte  # noqa: E402
    from .sequence import LegacyLoadPlateSequence, LoadPlateSequence  # noqa: E402

    class AlphaPrimeExtension(ComfyExtension):
        @override
        async def get_node_list(self) -> list[type[io.ComfyNode]]:
            return [AlphaPrimeGenerator, LoadPlateSequence, LegacySelectiveMatte, LegacyLoadPlateSequence, *INTERNAL]

    async def comfy_entrypoint() -> AlphaPrimeExtension:
        return AlphaPrimeExtension()

# --- integrated Read: file browse routes for the plate picker ---
if folder_paths is not None:
    try:
        from server import PromptServer
        from aiohttp import web as _web

    except Exception as _e:
        print(f"[AlphaPrime] browse route unavailable: {_e}")
    try:
        @PromptServer.instance.routes.post("/alphaprime/browse")
        async def _ap_browse(request):
            # Native OS file dialog on the ComfyUI machine (local desktop use): returns the real
            # path, so picking ONE frame of a sequence can auto-expand to the #### pattern via
            # seqinfo. A browser file input never reveals the path, which forced the old
            # "type the pattern yourself" warning. Unavailable (headless/remote) -> 501, and the
            # JS falls back to uploading the picked file(s).
            import asyncio as _aio
            try:
                body = await request.json()
            except Exception:
                body = {}
            initial = body.get("initial_dir") or ""
            if not os.path.isdir(initial):
                initial = ""

            def _dialog():
                import tkinter as _tk
                from tkinter import filedialog as _fd
                root = _tk.Tk()
                root.withdraw()
                root.attributes("-topmost", True)
                try:
                    return _fd.askopenfilename(
                        title="Select plate (video, image, or one frame of a sequence)",
                        initialdir=initial or None,
                        filetypes=[("Plate", "*.mp4 *.mov *.mkv *.png *.jpg *.jpeg *.exr *.tif *.tiff *.webp"),
                                   ("All files", "*.*")])
                finally:
                    root.destroy()

            try:
                path = await _aio.get_running_loop().run_in_executor(None, _dialog)
            except Exception as _e:
                return _web.json_response({"error": f"native dialog unavailable: {_e}"}, status=501)
            if not path:
                return _web.json_response({"cancelled": True})
            return _web.json_response({"path": path})
    except Exception as _e:
        print(f"[AlphaPrime] browse route unavailable: {_e}")
    try:
        @PromptServer.instance.routes.post("/alphaprime/upload")
        async def _ap_upload(request):
            # One or many files (fallback when the native dialog is unavailable). Files keep
            # their names inside one hashed subfolder, so a multi-selected sequence still
            # patternizes to #### via seqinfo scanning that folder.
            reader = await request.multipart()
            import uuid as _uuid
            dest_dir = os.path.join(folder_paths.get_input_directory(), "alphaprime", _uuid.uuid4().hex[:8])
            paths = []
            while True:
                field = await reader.next()
                if field is None:
                    break
                if not getattr(field, "filename", None):
                    continue
                name = os.path.basename(field.filename.replace("\\", "/"))
                if name in ("", ".", ".."):  # a name like "a/" or ".." would resolve to the folder itself
                    continue
                os.makedirs(dest_dir, exist_ok=True)
                dest = os.path.join(dest_dir, name)
                with open(dest, "wb") as f:
                    while True:
                        chunk = await field.read_chunk()
                        if not chunk:
                            break
                        f.write(chunk)
                paths.append(dest)
            if not paths:
                return _web.json_response({"error": "no file in the upload"}, status=400)
            return _web.json_response({"path": paths[0], "paths": paths})
    except Exception as _e:
        print(f"[AlphaPrime] upload route unavailable: {_e}")
    try:
        @PromptServer.instance.routes.get("/alphaprime/seqinfo")
        async def _ap_seqinfo(request):
            # Actual on-disk range of a sequence: one frame (muscat_0001.png), a ####/%04d
            # pattern (muscat_####.png), or a folder. Load uses it to repair a stale
            # plate_first/plate_last left over from the previous plate (e.g. 1001-1203 on a
            # 1-100 plate), which used to fail with "no plate frames found".
            import re as _re
            path = request.query.get("path", "")
            exts = r"(?:png|jpg|jpeg|exr|tif|tiff|webp|bmp|dpx)"
            if os.path.isdir(path):
                nums = []
                for n in os.listdir(path):
                    mm = _re.search(r"(\d+)\." + exts + r"$", n, _re.I)
                    if mm:
                        nums.append(int(mm.group(1)))
                return _web.json_response({"path": path, "first": min(nums) if nums else 0,
                                           "last": max(nums) if nums else 0, "count": len(nums)})
            base = os.path.basename(path)
            m = _re.search(r"(\d+|#+|%0?\d*d)(\." + exts + r")$", base, _re.I)
            if not m:
                return _web.json_response({"path": path, "first": 0, "last": 0, "count": 0})
            token, ext = m.group(1), m.group(2)
            stem = base[:m.start(1)]
            pattern = path if not token.isdigit() else os.path.join(
                os.path.dirname(path), stem + "#" * len(token) + ext)
            nums = []
            try:
                for n in os.listdir(os.path.dirname(path) or "."):
                    mm = _re.fullmatch(_re.escape(stem) + r"(\d+)" + _re.escape(ext), n, _re.I)
                    if mm:
                        nums.append(int(mm.group(1)))
            except OSError:
                pass
            fallback = int(token) if token.isdigit() else 0
            return _web.json_response({"path": pattern, "first": min(nums) if nums else fallback,
                                       "last": max(nums) if nums else fallback, "count": len(nums)})
    except Exception as _e:
        print(f"[AlphaPrime] seqinfo route unavailable: {_e}")

    try:
        @PromptServer.instance.routes.get("/alphaprime/outputinfo")
        async def _ap_outputinfo(request):
            # Absolute save folder for a filename_prefix, so the Render screen can always show
            # where files will land (ComfyUI/output/<prefix>) instead of a bare relative prefix.
            # Read-only: never creates the folder; a prefix escaping output is reported, not resolved.
            prefix = (request.query.get("prefix") or "").strip()
            base = os.path.realpath(folder_paths.get_output_directory())
            if not prefix:
                return _web.json_response({"output_dir": base, "folder": "", "error": "empty prefix"})
            folder = os.path.realpath(os.path.join(base, prefix))
            try:
                inside = os.path.commonpath([base, folder]) == base
            except ValueError:  # Windows: a prefix on another drive ("D:/x") has no common path with base
                inside = False
            if not inside:
                return _web.json_response({"output_dir": base, "folder": "",
                                           "error": "prefix points outside the ComfyUI output folder"})
            return _web.json_response({"output_dir": base, "folder": folder,
                                       "exists": os.path.isdir(folder)})
    except Exception as _e:
        print(f"[AlphaPrime] outputinfo route unavailable: {_e}")
