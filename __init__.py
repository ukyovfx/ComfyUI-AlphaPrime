"""AlphaPrime (fork of Comfy Pro Alpha Generator by Rikin Patel): SAM 3.1 picks the subject, LTX-2.5 alpha-gen draws the edges (V3 API)."""
import os

# OpenCV registers its EXR codec once, at its first image read/write, and only if this is set by then (EXR matte output).
os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")

try:
    import folder_paths
except ImportError:  # imported outside ComfyUI (pytest sets up the pack as a package for tests/): register nothing
    folder_paths = None

WEB_DIRECTORY = "./web"
__all__ = ["WEB_DIRECTORY", "comfy_entrypoint"]


def _prefix_for_folder(base: str, folder: str) -> str | None:
    """Folder picked in the Browse dialog -> filename_prefix (relative to the ComfyUI output folder, "/" separators).
    None when the folder is the output folder itself or outside it: the node only writes under ComfyUI/output."""
    base = os.path.realpath(base)
    folder = os.path.realpath(folder)
    try:
        if os.path.commonpath([base, folder]) != base:
            return None
    except ValueError:  # Windows: another drive has no common path
        return None
    rel = os.path.relpath(folder, base)
    return None if rel == "." else rel.replace(os.sep, "/")


def _folder_for_prefix(base: str, prefix: str) -> str:
    """filename_prefix -> the folder it saves to: an absolute path as given (any folder), a relative one under `base`
    (ComfyUI/output). "" when a relative prefix escapes `base` (the node refuses it too)."""
    prefix = str(prefix or "").strip()
    if prefix and os.path.isabs(prefix):
        return os.path.realpath(prefix)
    base = os.path.realpath(base)
    folder = os.path.realpath(os.path.join(base, prefix))
    try:
        return folder if os.path.commonpath([base, folder]) == base else ""
    except ValueError:  # Windows: a prefix on another drive has no common path with base
        return ""


def _discord_webhook_ok(url) -> bool:
    """True only for a real Discord webhook URL (https://discord.com/api/webhooks/<id>/<token>). The notify route posts
    from this machine, so it must not be usable to make it POST to an arbitrary address."""
    import re
    from urllib.parse import urlsplit
    try:
        u = urlsplit(str(url or "").strip())
        port = u.port
    except ValueError:
        return False
    hosts = ("discord.com", "canary.discord.com", "ptb.discord.com", "discordapp.com", "canary.discordapp.com", "ptb.discordapp.com")
    return (u.scheme == "https" and u.hostname in hosts and port is None and not u.username and not u.query
            and not u.fragment and re.fullmatch(r"/api/webhooks/\d+/[\w-]+", u.path) is not None)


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
        @PromptServer.instance.routes.post("/alphaprime/browsedir")
        async def _ap_browsedir(request):
            # Native folder dialog (same mechanism as /alphaprime/browse) for the Output folder. It opens in the
            # current folder (default ComfyUI/output). A folder inside output comes back as a relative
            # filename_prefix; any other folder comes back as its absolute path (the node writes there as given).
            import asyncio as _aio
            try:
                body = await request.json()
            except Exception:
                body = {}
            base = os.path.realpath(folder_paths.get_output_directory())
            initial = base
            cur = str(body.get("prefix") or "").strip()
            cand = _folder_for_prefix(base, cur) if cur else ""
            while cand and not os.path.isdir(cand) and os.path.dirname(cand) != cand:  # not rendered yet: nearest existing parent
                cand = os.path.dirname(cand)
            if cand and os.path.isdir(cand):
                initial = cand

            def _dialog():
                import tkinter as _tk
                from tkinter import filedialog as _fd
                root = _tk.Tk()
                root.withdraw()
                root.attributes("-topmost", True)
                try:
                    return _fd.askdirectory(title="Select the output folder",
                                            initialdir=initial, mustexist=False)
                finally:
                    root.destroy()

            try:
                picked = await _aio.get_running_loop().run_in_executor(None, _dialog)
            except Exception as _e:
                return _web.json_response({"error": f"native dialog unavailable: {_e}"}, status=501)
            if not picked:
                return _web.json_response({"cancelled": True})
            folder = os.path.realpath(picked)
            prefix = _prefix_for_folder(base, folder)
            if prefix is None:  # outside output (or output itself): the absolute path is the prefix
                return _web.json_response({"prefix": folder, "folder": folder, "absolute": True})
            return _web.json_response({"prefix": prefix, "folder": folder})
    except Exception as _e:
        print(f"[AlphaPrime] browsedir route unavailable: {_e}")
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
            # Read-only: never creates the folder. An absolute prefix resolves to itself; a relative one escaping
            # output is reported, not resolved.
            prefix = (request.query.get("prefix") or "").strip()
            base = os.path.realpath(folder_paths.get_output_directory())
            if not prefix:
                return _web.json_response({"output_dir": base, "folder": "", "error": "empty prefix"})
            folder = _folder_for_prefix(base, prefix)
            if not folder:
                return _web.json_response({"output_dir": base, "folder": "",
                                           "error": "a relative prefix must stay inside the ComfyUI output folder"})
            return _web.json_response({"output_dir": base, "folder": folder,
                                       "exists": os.path.isdir(folder)})
    except Exception as _e:
        print(f"[AlphaPrime] outputinfo route unavailable: {_e}")

    try:
        @PromptServer.instance.routes.post("/alphaprime/notify")
        async def _ap_notify(request):
            # Render-finished message to a Discord webhook (the browser cannot post to Discord itself: CORS).
            # Only Discord webhook URLs are accepted, and errors never echo the URL (its last part is a secret).
            try:
                body = await request.json()
            except Exception:
                body = {}
            url = str(body.get("webhook") or "").strip()
            if not _discord_webhook_ok(url):
                return _web.json_response({"error": "not a Discord webhook URL (https://discord.com/api/webhooks/...)"}, status=400)
            text = str(body.get("message") or "AlphaPrime: Render finished")[:1800]
            try:
                import aiohttp
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as session:
                    async with session.post(url, json={"content": text, "username": "AlphaPrime",
                                                       "allowed_mentions": {"parse": []}}) as r:
                        if r.status >= 300:
                            return _web.json_response({"error": f"Discord answered {r.status}"}, status=502)
            except Exception as _e:
                return _web.json_response({"error": f"could not reach Discord ({type(_e).__name__})"}, status=502)
            return _web.json_response({"ok": True})
    except Exception as _e:
        print(f"[AlphaPrime] notify route unavailable: {_e}")
