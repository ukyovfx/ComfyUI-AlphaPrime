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

        @PromptServer.instance.routes.get("/alphaprime/list")
        async def _ap_list(request):
            d = request.query.get("dir") or folder_paths.get_input_directory()
            try:
                names = sorted(os.listdir(d))
            except OSError as e:
                return _web.json_response({"error": str(e)}, status=400)
            entries = [{"name": n, "dir": os.path.isdir(os.path.join(d, n)),
                        "path": os.path.join(d, n)} for n in names]
            return _web.json_response({"dir": d, "parent": os.path.dirname(d.rstrip("\\/")) or d,
                                       "entries": entries})
    except Exception as _e:
        print(f"[AlphaPrime] browse route unavailable: {_e}")
    try:
        @PromptServer.instance.routes.post("/alphaprime/upload")
        async def _ap_upload(request):
            reader = await request.multipart()
            field = await reader.next()
            name = os.path.basename(field.filename or "plate")
            dest_dir = os.path.join(folder_paths.get_input_directory(), "alphaprime")
            os.makedirs(dest_dir, exist_ok=True)
            dest = os.path.join(dest_dir, name)
            with open(dest, "wb") as f:
                while True:
                    chunk = await field.read_chunk()
                    if not chunk:
                        break
                    f.write(chunk)
            return _web.json_response({"path": dest})
    except Exception as _e:
        print(f"[AlphaPrime] upload route unavailable: {_e}")
    try:
        @PromptServer.instance.routes.get("/alphaprime/seqinfo")
        async def _ap_seqinfo(request):
            import re as _re
            path = request.query.get("path", "")
            m = _re.search(r"(\d+)(\.[^.]+)$", os.path.basename(path))
            if not m:
                return _web.json_response({"path": path, "first": 0, "last": 0})
            digits, ext = m.group(1), m.group(2)
            stem = os.path.basename(path)[:m.start(1)]
            pattern = os.path.join(os.path.dirname(path), stem + "#" * len(digits) + ext)
            nums = []
            try:
                for n in os.listdir(os.path.dirname(path) or "."):
                    mm = _re.fullmatch(_re.escape(stem) + r"(\d+)" + _re.escape(ext), n)
                    if mm:
                        nums.append(int(mm.group(1)))
            except OSError:
                pass
            return _web.json_response({"path": pattern, "first": min(nums) if nums else int(digits),
                                       "last": max(nums) if nums else int(digits), "count": len(nums)})
    except Exception as _e:
        print(f"[AlphaPrime] seqinfo route unavailable: {_e}")
