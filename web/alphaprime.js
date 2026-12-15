/**
 * AlphaPrime: picker + result viewer + About panel.
 *
 * Three screens, one viewer: 1 Plate (load/drop the plate), 2 Subject (pick/cut/add), 3 Render (result).
 * The viewer is the panel: it flexes to fill the node, the plate letterboxes inside it, and everything else is
 * one header row, one state line, a scrubber and an action row. Each screen shows only its own items: Plate = the
 * plate bar, Subject = Find / layers / Clear picks, Render = output settings, Preview / Render, QC and the
 * Pick/Result tabs.
 *
 * Picker: scrub the plate, type what to find ("person", "dog, bike"...), Find (SAM3 text detection on this
 * frame, capped at MAX_DETECTIONS matches), click a subject = target (other detections near it are excluded automatically),
 * Alt-click = cut a part (someone else's hand),
 * Shift-click = add a part (own hand SAM3 missed), Ctrl-click = remove the nearest cut/add.
 * Viewer: after a run, wipe between plate and matte comp, scrub, QC badge.
 */
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE = "AlphaPrimeGenerator";
const LEGACY = "SelectiveMatte";  // old node id: workflows saved before the rename
const TITLE = "AlphaPrime";
const VERSION = "0.3.1";
const ADVANCED = ["quality", "ltx_steps", "skip_sam3", "proxy_scale", "fps", "plate_first", "plate_last", "ltx_model", "alpha_lora", "clean_plate_lora", "text_encoder", "video_vae", "audio_vae", "vitmatte",
    "chunk", "overlap", "fast_attention", "seed", "erode", "dilate", "near_px",
    "stabilize_radius", "sam3_threshold", "overlap_mode", "v13_depth", "hair_guide", "hair_radius",
    "native_edges", "edge_colour", "track_backward", "selection_cap"];
const HIDDEN = ["picks", "render"];
// Overlap (v13) tuning: listed with the other Advanced settings, greyed out while the v13 switch is off
const V13_ADVANCED = ["attn_grow", "attn_blur", "attn_strength", "occluder_reach", "limb_cap", "front_smoothing"];
// Comfy Compositing brand (comfycompositing.com), adapted to ComfyUI's dark canvas.
const BRAND = {
    navy: "#0a0a0a", navy2: "#141414", navy3: "#1f1f1f", line: "#3a3a3a", text: "#f5f5f5", muted: "#b8b8b8",
    blue: "#ff7a1a", purple: "#ff9e4a", amber: "#ff7a1a", good: "#5dd39e", bad: "#f26d7d",
};
const COLORS = [BRAND.blue, BRAND.purple, "#5fd4c8", "#e6d94a", "#ff7eb6", "#8bd450", "#c3a6ff", "#9aa4b2"];
const TARGET = BRAND.amber, CUT = BRAND.bad, ADD = BRAND.good;
const MAX_OTHERS = 8;  // excluded detections (one SAM3 track each)
const MAX_DETECTIONS = 12;  // the one Find cap (SAM3 node, JS and the report node): top by confidence (when
                            // reported) then area; more just floods the viewer

const SANS = `"Hanken Grotesk", "Segoe UI", system-ui, sans-serif`;
const MONO = `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
const css = `
.sm-root{display:flex;flex-direction:column;gap:8px;font:12.5px/1.4 ${SANS};color:${BRAND.text};width:100%;height:100%;box-sizing:border-box;padding:2px 0 4px}
.sm-file{display:inline-flex;align-items:center;gap:7px;min-width:0;max-width:62%;height:26px;box-sizing:border-box;padding:0 11px;background:${BRAND.navy};border:1px solid ${BRAND.line};border-radius:999px;font:11px/1 ${MONO};color:${BRAND.muted}}
.sm-file .sm-dot{flex:0 0 7px}.sm-file span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-file.ok{border-color:${BRAND.good}66;color:${BRAND.text}}.sm-file.warn{border-color:${BRAND.amber}88;color:${BRAND.text}}
.sm-select{appearance:none;-webkit-appearance:none;color-scheme:dark;height:30px;box-sizing:border-box;min-width:0;max-width:100%;padding:0 30px 0 12px;background:${BRAND.navy2} url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'><path d='M1 1l4 4 4-4' fill='none' stroke='%23ff7a1a' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/></svg>") no-repeat right 11px center;color:${BRAND.text};border:1px solid ${BRAND.line};border-radius:8px;font:600 12.5px/1 ${SANS};cursor:pointer;outline:none}
.sm-select:hover{border-color:${BRAND.amber}}.sm-select:focus-visible{border-color:${BRAND.amber};box-shadow:0 0 0 2px ${BRAND.amber}55}
.sm-select option{background:${BRAND.navy3};color:${BRAND.text};font:600 12.5px ${SANS}}
.sm-empty-actions{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.sm-empty::before{content:"";position:absolute;inset:12px;border:1.5px dashed ${BRAND.line};border-radius:12px;pointer-events:none;transition:border-color .12s,background .12s}
.sm-empty.drag::before{border-color:${BRAND.amber};background:${BRAND.amber}14}
.sm-root [hidden]{display:none!important}.sm-sp{flex:1 1 0;min-width:0}
.sm-state{display:flex;align-items:center;gap:8px;min-height:30px}
.sm-stepper{display:inline-flex;flex:0 0 auto;gap:2px;background:#0a0a0a;border:1px solid #3a3a3a;border-radius:8px;padding:2px}
.sm-stepper button{flex:0 0 auto;white-space:nowrap;border:0;background:none;padding:0 14px;height:24px;border-radius:6px;cursor:pointer;font:600 12px/1 ${SANS};color:#b8b8b8}
.sm-stepper button:hover{color:#f5f5f5}.sm-stepper button.on{background:#ff7a1a;color:#0a0a0a}
.sm-stepper button.done{color:#5dd39e}
.sm-state-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11.5px/1.4 ${MONO};color:#cfcfcf}
.sm-file{cursor:pointer}.sm-file:hover{border-color:${BRAND.amber}}
.sm-btn.small{--h:26px;height:var(--h);padding:0 10px;font-size:11.5px}
.sm-btn.main{--h:38px;height:var(--h);padding:0 22px;font-size:13.5px}
.sm-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sm-outpanel{display:flex;flex-direction:column;gap:8px;border:1px solid ${BRAND.line};border-radius:8px;padding:10px 12px;background:${BRAND.navy}}
.sm-outrow{display:flex;align-items:center;gap:8px;min-width:0;min-height:30px}
.sm-outlabel{flex:0 0 72px;font:600 11px/1 ${SANS};color:${BRAND.muted}}
.sm-outpair{display:flex;align-items:center;gap:8px;min-width:0}
.sm-outpair .sm-outlabel{flex:0 0 auto}
.sm-outpair + .sm-outpair{margin-left:16px}
.sm-outrow>.sm-outpair{flex:0 0 auto}
.sm-outpair .sm-outbox.sm-startbox{flex:0 0 84px}
.sm-outrow .sm-select{flex:0 0 112px;width:112px}
.sm-outrow .sm-btn{flex:0 0 auto}
.sm-outfoot{display:flex;flex-direction:column;gap:4px;border-top:1px solid ${BRAND.line};padding-top:8px;min-width:0}
.sm-pathrow{display:flex;align-items:baseline;gap:8px;min-width:0}
.sm-pathrow .sm-outlabel{line-height:1.45}
.sm-pth{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-ptail{flex:0 0 auto;white-space:nowrap;color:${BRAND.muted}99}
.sm-actions .sm-btn,.sm-actions .sm-select{--h:34px;height:34px}
.sm-outbox{flex:1;min-width:0;height:30px;box-sizing:border-box;border:1px solid ${BRAND.line};border-radius:8px;background:${BRAND.navy2}}
.sm-outbox:focus-within{border-color:${BRAND.amber}}
.sm-outbox.bad{border-color:${BRAND.bad}}
.sm-hook .sm-input{-webkit-text-security:disc}.sm-hook:focus-within .sm-input{-webkit-text-security:none}
.sm-check{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;font:600 11.5px/1 ${SANS};color:${BRAND.text};cursor:pointer;white-space:nowrap}
.sm-check input{accent-color:${BRAND.amber};margin:0;cursor:pointer}
.sm-notenote{margin-left:80px;font:11px/1.45 ${SANS};color:${BRAND.muted}}
.sm-outbox .sm-input{width:100%;height:100%;box-sizing:border-box;font:11.5px/1 ${MONO}}
.sm-outdir{flex:1 1 0;min-width:0;display:flex;align-items:baseline;gap:8px;font:11px/1.45 ${MONO};color:${BRAND.muted};overflow:hidden;white-space:nowrap;user-select:text}
.sm-outdir.empty{font-family:${SANS};font-style:italic}
.sm-outdir i{font-style:normal;color:${BRAND.muted}99}
.sm-outdir b{color:${BRAND.text};font-weight:600}
.sm-ov-tl,.sm-ov-tr{position:absolute;top:10px;z-index:2}.sm-ov-tl{left:10px}.sm-ov-tr{right:10px}
.sm-empty.bar{inset:auto 0 0 0;flex-direction:row;padding:10px;background:rgba(10,10,10,.82);border-top:1px solid #333}.sm-empty.bar::before{display:none}.sm-empty.bar .sm-empty-title{font-size:13px}.sm-empty.bar .sm-empty-text{display:none}.sm-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;text-align:center}
.sm-empty-title{font:700 16px/1.2 ${SANS};color:${BRAND.text}}
.sm-empty-text{font:12.5px/1.45 ${SANS};color:${BRAND.muted};max-width:46ch}
.sm-btn.big{--h:38px;height:var(--h);padding:0 20px;font-size:13.5px}
.sm-btn.icon{padding:0;width:30px}
.sm-btn,.sm-find,.sm-seg{--h:30px;height:var(--h);box-sizing:border-box;border-radius:8px}
.sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 12px;background:${BRAND.navy2};border:1px solid ${BRAND.line};color:${BRAND.text};cursor:pointer;font:600 12px/1 ${SANS};white-space:nowrap;text-decoration:none}
.sm-btn svg{width:14px;height:14px;flex:0 0 14px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;opacity:.85}
.sm-btn:hover{background:${BRAND.navy3};border-color:${BRAND.amber}}
.sm-btn.primary{background:${BRAND.amber};border-color:${BRAND.amber};color:${BRAND.navy}}
.sm-btn.primary svg{fill:currentColor;stroke:none;opacity:1}
.sm-btn.primary:hover{filter:brightness(1.07)}
.sm-btn.quiet{background:transparent;border-color:transparent;color:${BRAND.muted}}
.sm-btn.quiet:hover{background:${BRAND.navy2};color:${BRAND.text}}
.sm-btn:disabled{opacity:.4;cursor:default;filter:none}
.sm-btn.primary:disabled{background:${BRAND.navy2};border-color:${BRAND.line};color:${BRAND.text}}
.sm-btn.primary:disabled svg{fill:currentColor}
.sm-btn:disabled:hover{background:${BRAND.navy2};border-color:${BRAND.line}}
.sm-btn:focus-visible,.sm-seg button:focus-visible,.sm-stepper button:focus-visible{outline:2px solid ${BRAND.purple};outline-offset:2px}
.sm-find{width:240px;max-width:min(240px,calc(100% - 150px));min-width:140px;display:flex;align-items:stretch;border:1px solid ${BRAND.line};background:${BRAND.navy};overflow:hidden}
.sm-find:focus-within{border-color:${BRAND.purple}}
.sm-input{flex:1;min-width:0;background:transparent;border:0;color:${BRAND.text};padding:0 10px;font:12.5px/1 ${SANS};outline:none}
.sm-input::placeholder{color:${BRAND.muted}}
.sm-find .sm-btn{height:auto;border:0;border-left:1px solid ${BRAND.line};border-radius:0}
.sm-view{position:relative;flex:1 1 auto;width:100%;min-height:220px;background:${BRAND.navy};border:1px solid ${BRAND.line};border-radius:10px;overflow:hidden}
.sm-view canvas{position:absolute;inset:0;width:100%;height:100%}
.sm-hint{position:absolute;left:8px;bottom:8px;right:8px;background:#0a0a0ae0;border-radius:8px;padding:6px 10px;pointer-events:none;font:12px/1.45 ${SANS};color:#e8e8e8}
.sm-dot{width:7px;height:7px;border-radius:50%}
.sm-scrub{display:grid;grid-template-columns:minmax(0,1fr) 168px;gap:2px 8px;align-items:center;font:10.5px ${MONO};color:${BRAND.muted}}.sm-scrub input{width:100%;margin:0;appearance:none;-webkit-appearance:none;background:transparent;height:16px;cursor:pointer}.sm-scrub input::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:#4d4d4d}.sm-scrub input::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:${BRAND.amber};margin-top:-5px;border:none}.sm-scrub input::-moz-range-track{height:4px;border-radius:2px;background:#4d4d4d}.sm-scrub input::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:${BRAND.amber};border:none}.sm-markers{position:relative;height:10px;grid-column:1}.sm-markers i{position:absolute;top:2px;width:6px;height:6px;border-radius:50%;background:#ff7a1a;transform:translateX(-50%)}.sm-markers i.bad{background:${BRAND.bad};border-radius:1px}.sm-markers i.pick{cursor:pointer;width:8px;height:8px;top:1px}.sm-markers i.key{cursor:pointer;width:7px;height:7px;top:1.5px;border-radius:50%;background:${BRAND.good}}.sm-markers i.key.tgt{background:${BRAND.amber};box-shadow:0 0 0 2px #fff}.sm-markers i.key.found{background:transparent;box-shadow:inset 0 0 0 2px ${BRAND.good}}.sm-markers i.pick:hover{background:#fff;box-shadow:0 0 0 2px #ff7a1a}.sm-markers .sm-span{position:absolute;top:3px;height:4px;border-radius:2px;background:${BRAND.amber};transform:none;width:auto;box-shadow:inset 2px 0 0 #fff8,inset -2px 0 0 #fff8}.sm-scrub>span{text-align:right;white-space:nowrap;overflow:hidden}.sm-scrub>.sm-span-btns:not(.sm-transport){justify-content:flex-end}.sm-span-btns{display:flex;gap:4px}.sm-transport{grid-column:1/-1}.sm-transport button{min-width:36px}.sm-transport button.on{color:${BRAND.amber};border-color:${BRAND.amber}}.sm-span-btns button{background:${BRAND.navy2};border:1px solid ${BRAND.line};color:${BRAND.muted};border-radius:5px;padding:1px 7px;font:600 10px/1.6 ${MONO};cursor:pointer}.sm-span-btns button:hover{color:${BRAND.text};border-color:${BRAND.amber}}
.sm-seg{display:inline-flex;gap:2px;background:${BRAND.navy};border:1px solid ${BRAND.line};padding:2px}
.sm-seg button{border:0;background:none;padding:0 14px;border-radius:6px;cursor:pointer;font:600 12px/1 ${SANS};color:${BRAND.muted}}
.sm-seg button:hover{color:${BRAND.text}}
.sm-seg button.on{background:${BRAND.purple};color:${BRAND.navy}}
.sm-qc{display:flex;gap:6px;flex-wrap:wrap}
.sm-layers{display:flex;gap:6px;flex-wrap:wrap;max-height:58px;overflow-y:auto;scrollbar-width:thin}
.sm-layer{display:inline-flex;align-items:center;gap:7px;height:26px;box-sizing:border-box;padding:0 5px 0 10px;background:${BRAND.navy};border:1px solid ${BRAND.line};border-radius:999px;font:600 11.5px/1 ${SANS};color:${BRAND.text};cursor:pointer;white-space:nowrap}
.sm-layer:hover{border-color:${BRAND.amber}}
.sm-layer.on{border-color:${BRAND.amber};background:${BRAND.navy3}}
.sm-layer button{border:0;background:none;padding:0;width:18px;height:18px;display:grid;place-items:center;color:${BRAND.muted};cursor:pointer}
.sm-layer button:hover{color:${BRAND.text}}
.sm-layer button.sm-del{font:600 13px/1 ${SANS}}
.sm-layer button.sm-del:hover{color:${BRAND.bad}}
.sm-layer svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.sm-badge{--c:${BRAND.muted};border:1px solid var(--c);color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);border-radius:999px;padding:1px 9px;font:600 10.5px/1.6 ${MONO}}
.sm-g{--c:${BRAND.good}}.sm-a{--c:${BRAND.amber}}.sm-r{--c:${BRAND.bad}}
`;

function injectCss() {
    if (document.getElementById("sm-css")) return;
    const s = document.createElement("style");
    s.id = "sm-css";
    s.textContent = css;
    document.head.appendChild(s);
}

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
}

// 24x24 line icons (stroke = currentColor), so buttons are told apart by symbol, not by colour.
const ICON = {
    plate: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15l5-5 4 4 3-3 6 6"/>',
    find: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    preview: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    run: '<path d="M7 4.5v15l12-7.5z"/>',
    clear: '<path d="M6 6l12 12M18 6L6 18"/>',
    reload: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    tune: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    next: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M19 8v6M16 11h6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    eyeOff: '<path d="M2.5 12S6 5.5 12 5.5c1.7 0 3.2.5 4.5 1.3M21.5 12S18 18.5 12 18.5c-1.7 0-3.2-.5-4.5-1.3M4 4l16 16"/>',
    bell: '<path d="M6 17v-6a6 6 0 0 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/>',
};

const FORMATS = [["png16", "PNG 16bit"], ["exr16", "EXR 16bit"], ["exr32", "EXR 32bit"]];

// Render-finished notification (sound + Discord). Kept in this browser's localStorage, not in the workflow: a workflow
// is shared and a webhook URL is a secret. The server posts to Discord (/alphaprime/notify): the browser cannot (CORS).
const NOTIFY_KEY = "alphaprime.notify";
/** Same shape the server accepts (__init__._discord_webhook_ok): https://discord.com/api/webhooks/<id>/<token>. */
const DISCORD_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
function readNotify() {
    try {
        const v = JSON.parse(localStorage.getItem(NOTIFY_KEY) || "{}");
        return { sound: v.sound !== false, discord: v.discord === true, url: typeof v.url === "string" ? v.url : "" };
    } catch { return { sound: true, discord: false, url: "" }; }
}
function writeNotify(n) {
    try { localStorage.setItem(NOTIFY_KEY, JSON.stringify({ sound: !!n.sound, discord: !!n.discord, url: String(n.url || "") })); }
    catch { /* storage blocked: the settings just do not persist */ }
}
let _audio = null;
/** The shared AudioContext. Browsers only let it start after a user gesture, so Render / Test touch it first. */
function audioCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { _audio ??= new AC(); } catch { return null; }
    if (_audio.state === "suspended") _audio.resume().catch(() => {});
    return _audio;
}
/** "Pe-ro-n": three quick rising notes, the last one rings out. Returns false when audio is unavailable. */
function playChime() {
    const a = audioCtx();
    if (!a) return false;
    const t0 = a.currentTime + 0.03;
    for (const [hz, at, len] of [[659.25, 0, 0.14], [880, 0.12, 0.14], [1318.5, 0.25, 0.7]]) {
        const o = a.createOscillator(), g = a.createGain();
        o.type = "triangle"; o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(0.22, t0 + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(g); g.connect(a.destination);
        o.start(t0 + at); o.stop(t0 + at + len + 0.05);
    }
    return true;
}
/** Check box with a label; stops the events the graph canvas would otherwise take as a drag / shortcut. */
function checkbox(text, checked, title) {
    const wrap = el("label", "sm-check");
    wrap.title = title;
    const input = document.createElement("input");
    input.type = "checkbox"; input.checked = !!checked;
    wrap.append(input, el("span", null, text));
    for (const ev of ["pointerdown", "mousedown", "keydown", "keyup", "keypress"]) wrap.addEventListener(ev, (e) => e.stopPropagation());
    return { wrap, input };
}

/** filename_prefix for the next subject: shot -> shot_2 -> shot_3 (its own folder, the last subject's files stay). */
const nextPrefix = (p) => {
    p = String(p ?? "").trim().replace(/[\\/]+$/, "");  // "shot/" would give "shot/_2": a folder named _2 inside it
    if (!p) return "";
    const m = /^(.*)_(\d+)$/.exec(p);
    return m ? `${m[1]}_${+m[2] + 1}` : `${p}_2`;
};

/** Output folder for one exported layer: a sibling of the current folder (so a chosen D:/shots/... stays where the
 *  user put it), "alphaprime/<name>" when the current prefix has no parent. */
const siblingPrefix = (prefix, name) => {
    const m = /^(.*)[\\/][^\\/]+[\\/]*$/.exec(String(prefix ?? "").trim());
    return m && m[1] !== "" ? `${m[1]}/${name}` : `alphaprime/${name}`;
};

/** Shorten a long path in the MIDDLE (keeps the drive/root and the last folders, which tell shots apart).
 *  "C:\\a\\b\\c\\d\\shot\\v2" -> "C:\\a\\…\\shot\\v2". The full path stays in the tooltip. */
function shortPath(p, max = 56) {
    const s = String(p ?? "");
    if (s.length <= max) return s;
    const sep = s.includes("\\") && !s.includes("/") ? "\\" : "/";
    const parts = s.split(/[\\/]/);
    const unc = parts[0] === "" && parts[1] === "" && parts.length > 3;  // \\server\share\...: keep both server and share
    const head = unc ? `${sep}${sep}${parts[2]}${sep}${parts[3]}` : parts[0] === "" ? sep + (parts[1] ?? "") : parts[0];  // "/home" or "C:"
    const rest = parts.slice(unc ? 4 : parts[0] === "" ? 2 : 1);
    let tail = [];
    let len = head.length + 2;  // head + sep + "…"
    for (let i = rest.length - 1; i >= 0; i--) {
        if (len + rest[i].length + 1 > max && tail.length) break;
        tail.unshift(rest[i]); len += rest[i].length + 1;
    }
    if (tail.length >= rest.length) return s;
    let out = `${head}${sep}…${sep}${tail.join(sep)}`;
    if (out.length > max) out = "…" + out.slice(out.length - max + 1);  // a single huge folder name: clip the front
    return out;
}

/** True for a full path (C:\x, C:/x, /x, \\server\x): the node writes there as given instead of under ComfyUI/output. */
const isAbsPath = (p) => /^(?:[A-Za-z]:[\\/]|[\\/])/.test(String(p ?? "").trim());

/** File-name stem as the server will store it (internal._stem): letters, digits . _ - only, never empty. */
const cleanStem = (s) => String(s ?? "").trim().replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+|\.+$/g, "").slice(0, 64) || "alpha";
const DEFAULT_DIGITS = 4;
const DEFAULT_START = 1001;  // first frame number of the saved files (VFX plates start at 1001)
/** Frame-number padding as the server clamps it (internal._digits): 1..8, default 4. */
const cleanDigits = (n) => { const v = parseInt(n, 10); return Number.isFinite(v) ? Math.max(1, Math.min(8, v)) : DEFAULT_DIGITS; };
/** Start frame as the node takes it (first_frame: 0..10^7); anything else falls back to 1001. */
const cleanStart = (n) => { const v = parseInt(n, 10); return Number.isFinite(v) ? Math.max(0, Math.min(10 ** 7, v)) : DEFAULT_START; };
/** File name box text -> {stem, digits}. "alpha_####" = stem alpha, 4 digits (digits = number of trailing #, 1..8).
 *  No # at all keeps `fallback` digits. The "_" before the #s is the node's own separator, so it is not part of the stem. */
function parseName(text, fallback = DEFAULT_DIGITS) {
    const m = /^(.*?)(#+)$/.exec(String(text ?? "").trim());
    if (!m) return { stem: cleanStem(String(text ?? "").replace(/_+$/, "")), digits: cleanDigits(fallback) };
    return { stem: cleanStem(m[1].replace(/_+$/, "")), digits: cleanDigits(m[2].length) };
}
/** {stem, digits} -> "alpha_####" (what the box shows). */
const formatName = (stem, digits) => `${stem}_${"#".repeat(cleanDigits(digits))}`;

/** Shortest readable label for a canvas tag: the layer name, hard-clipped (full names live in the layer chips). */
const shortTag = (s) => (s.length > 14 ? s.slice(0, 13) + "…" : s);

const SAM3_MISSING = "Needs the ComfyUI-SAM3 node pack: open the Manager > Custom Nodes Manager, search SAM3, install " +
    "ComfyUI-SAM3, then restart ComfyUI.";
/** True when the SAM3 nodes are not installed (picking and detecting need them). */
const noSam3 = () => !LiteGraph.registered_node_types?.LoadSAM3Model;

/** Button with an icon and a label span (change b.label.textContent, not b.textContent, to keep the icon). */
function btn(cls, icon, text) {
    const b = el("button", `sm-btn ${cls}`.trim());
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg>`;
    b.label = el("span", null, text);
    b.append(b.label);
    return b;
}

const viewUrl = (f) => api.apiURL(`/view?filename=${encodeURIComponent(f.filename)}&subfolder=${encodeURIComponent(f.subfolder)}&type=${f.type}&r=${Math.random()}`);

function loadImage(src) {
    return new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = src;
    });
}

/** Tint a white-on-black mask PNG into a coloured overlay (offscreen canvas) and keep pixels for hit tests. */
function tintMask(img, color) {
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height);
    const [r, gg, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const hit = new Uint8Array(c.width * c.height);
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let i = 0; i < hit.length; i++) {
        const v = data.data[i * 4];
        hit[i] = v > 127 ? 1 : 0;
        if (hit[i]) { const x = i % c.width, y = (i / c.width) | 0;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        data.data[i * 4] = r; data.data[i * 4 + 1] = gg; data.data[i * 4 + 2] = b;
        data.data[i * 4 + 3] = v > 127 ? 255 : 0;
    }
    g.putImageData(data, 0, 0);
    const bounds = x1 < 0 ? null : [x0 / c.width, y0 / c.height, (x1 + 1) / c.width, (y1 + 1) / c.height];
    return { canvas: c, hit, w: c.width, h: c.height, bounds };
}

function hideWidget(w) {
    if (!w || w.sm_hidden) return;
    w.sm_hidden = { type: w.type, computeSize: w.computeSize };
    w.type = "sm-hidden";
    w.hidden = true;
    w.computeSize = () => [0, -4];
}

function showWidget(w) {
    if (!w || !w.sm_hidden) return;
    w.type = w.sm_hidden.type;
    w.computeSize = w.sm_hidden.computeSize;
    w.hidden = false;
    delete w.sm_hidden;
}

/** Queue a tiny helper graph (detect / part preview) and resolve with the ui payload of its report node. */
async function runHelper(prompt, reportId, key, onWait) {
    // Listen BEFORE posting: a fully cached helper finishes in ~10 ms and its websocket "executed" message can arrive
    // before the /prompt response that tells us the prompt id. Events are buffered until the id is known, and
    // /history is polled as a backstop in case a message is missed anyway (reconnect, other tab).
    const seen = [];
    let pid = null, settle = null;
    const onExec = (e) => { seen.push(["ok", e.detail]); settle?.(); };
    const onErr = (e) => { seen.push(["err", e.detail]); settle?.(); };
    api.addEventListener("executed", onExec);
    api.addEventListener("execution_error", onErr);
    const done = () => { api.removeEventListener("executed", onExec); api.removeEventListener("execution_error", onErr); };
    try {
        const res = await api.fetchApi("/prompt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt, client_id: api.clientId, front: true }),
        });
        const body = await res.json();
        if (!res.ok || body.error) throw new Error(body.error?.message || JSON.stringify(body.node_errors || body));
        pid = body.prompt_id;
    } catch (e) {
        done();
        throw e;
    }
    return new Promise((resolve, reject) => {
        let timer = null;
        const finish = (fn, v) => { done(); clearInterval(timer); settle = null; onWait?.(false); fn(v); };
        settle = () => {
            for (const [kind, d] of seen) {
                if (d?.prompt_id !== pid) continue;
                if (kind === "err") return finish(reject, new Error(d.exception_message || "helper failed"));
                if (d.node === reportId && d.output?.[key]) return finish(resolve, d.output[key][0]);
            }
        };
        settle();
        const deadline = Date.now() + 600000;
        timer = setInterval(async () => {
            if (Date.now() > deadline) return finish(reject, new Error("helper timed out (10 min)"));
            try {
                const h = await (await api.fetchApi(`/history/${pid}`)).json();
                const entry = h[pid];
                if (!settle) return;
                if (!entry) {  // not finished: is it waiting behind someone else's render? (ComfyUI runs one job at a time)
                    const q = await (await api.fetchApi("/queue")).json();
                    const running = (q.queue_running || []).map((x) => x[1]);
                    onWait?.(running.length > 0 && !running.includes(pid));
                    return;
                }
                const out = entry?.outputs?.[reportId]?.[key];
                if (out) return finish(resolve, out[0]);
                if (entry.status?.status_str === "error") finish(reject, new Error("helper failed (see the ComfyUI console)"));
            } catch { /* server busy: try again */ }
        }, 1000);
    });
}

/** A point well inside a mask overlay, preferring its centroid, away from (x,y). Normalized coords or null. */
function interiorPoint(o, x, y) {
    if (!o) return null;
    let sx = 0, sy = 0, n = 0;
    for (let j = 0; j < o.h; j += 4) for (let i = 0; i < o.w; i += 4) if (o.hit[j * o.w + i]) { sx += i; sy += j; n++; }
    if (!n) return null;
    let cx = sx / n, cy = sy / n;
    if (!o.hit[Math.round(cy) * o.w + Math.round(cx)]) {  // concave mask: nearest inside pixel to the centroid
        let best = Infinity, bx = cx, by = cy;
        for (let j = 0; j < o.h; j += 4) for (let i = 0; i < o.w; i += 4) {
            if (!o.hit[j * o.w + i]) continue;
            const d = (i - cx) ** 2 + (j - cy) ** 2;
            if (d < best) { best = d; bx = i; by = j; }
        }
        cx = bx; cy = by;
    }
    const nx = cx / o.w, ny = cy / o.h;
    return Math.hypot(nx - x, ny - y) < 0.03 ? null : [nx, ny];
}

/** Share of mask b covered by mask a (both overlays of the same size). */
function coverage(a, b) {
    if (!a || !b || a.w !== b.w || a.h !== b.h) return 0;
    let inter = 0, area = 0;
    for (let i = 0; i < b.hit.length; i += 3) if (b.hit[i]) { area++; if (a.hit[i]) inter++; }
    return area ? inter / area : 0;
}

/** IoU of two normalized boxes [cx, cy, w, h]. */
function boxIou(a, b) {
    const [ax, ay, aw, ah] = a, [bx, by, bw, bh] = b;
    const x0 = Math.max(ax - aw / 2, bx - bw / 2), x1 = Math.min(ax + aw / 2, bx + bw / 2);
    const y0 = Math.max(ay - ah / 2, by - bh / 2), y1 = Math.min(ay + ah / 2, by + bh / 2);
    const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    return inter / (aw * ah + bw * bh - inter || 1);
}

/** Top MAX_DETECTIONS by confidence (SAM3 reports none today, so area decides), area as tie-break.
 *  `keep` (a box) always survives: a re-Find must not cap away the current target. */
function capDetections(list, keep = null) {
    if (list.length <= MAX_DETECTIONS) return list;
    const score = (p) => [p.confidence ?? p.score ?? 0, p.area || 0];
    const ranked = [...list].sort((a, b) => score(b)[0] - score(a)[0] || score(b)[1] - score(a)[1]);
    const kept = ranked.slice(0, MAX_DETECTIONS);
    if (keep && !kept.some((p) => boxIou(p.box, keep) > 0.25)) {
        const match = ranked.slice(MAX_DETECTIONS).sort((a, b) => boxIou(b.box, keep) - boxIou(a.box, keep))[0];
        if (match && boxIou(match.box, keep) > 0.25) kept[MAX_DETECTIONS - 1] = match;
    }
    return kept;
}

/** Stable key of a detection across re-Finds: its temp mask filename (unique per detect run). */
const keyOf = (p) => p?.mask?.filename || `d${p?.id}`;

/** Id of the detection in `subs` that is the target when looking at `frame`: on the pick frame its own id, anywhere else
 *  the subject nearest the target's box (ids only mean something on their own frame). null for a clicked-point target
 *  (no box) or when nothing matches. The viewer's highlighted chip and deleteLayer must agree, so both call this. */
function targetIdFor(target, subs, frame) {
    if (!target?.box) return null;
    if (!subs || frame === target.frame) return target.id;
    const tb = target.box;
    const cost = (p) => Math.hypot(p.box[0] - tb[0], p.box[1] - tb[1]) + Math.abs(p.box[3] - tb[3]);
    return [...subs].sort((a, b) => cost(a) - cost(b))[0]?.id ?? null;
}

/** Collapsible "About" section at the bottom of the node: what it does, who made it, the license. */
function aboutPanel() {
    const a = el("a", "sm-btn", "AlphaPrime on GitHub");
    a.href = "https://github.com/ukyovfx/ComfyUI-AlphaPrime"; a.target = "_blank"; a.rel = "noopener";
    a.title = `AlphaPrime v${VERSION}`;
    a.addEventListener("pointerdown", (e) => e.stopPropagation());
    return a;
}

class Picker {
    constructor(node) {
        this.node = node;
        this.w = Object.fromEntries(node.widgets.map((w) => [w.name, w]));
        this.info = null;          // plate proxy: {frames, width, height, fingerprint, subfolder, first_frame}
        this.frame = 0;
        this.img = null;           // current plate frame
        this.imgMissing = false;   // temp proxy gone (ComfyUI restart): seek auto-reloads the plate once
        this.plateLoad = null;     // in-flight loadPlate() promise (manual + auto share one)
        this.autoReloadFor = null; // fingerprint|subfolder already auto-reloaded (no retry loop)
        this.autoReloading = false;
        this.subjects = [];          // detections on picks.detect.frame: {id, box, area, mask, overlay}
        this.parts = {};           // token -> overlay
        this.result = null;        // {info, previews, view}
        this.pending = null;       // Final's report while edge colour is still running
        this.tab = "pick";
        this.mode = null;  // stepper mode: plate | subject | render (null = derive from state)
        this.wipe = 0.5;
        this.picks = this.readPicks();
        this.layerHidden = new Set();  // detections hidden from the layer list (keyed by temp mask filename)
        this.maskHidden = false;
        this.build();
        this.restore();
        // a run that fails or is cancelled during edge colour must not stay on "still working"
        // (the matte is already saved by then: show Final's result with a note instead of nothing)
        this.onStop = () => {
            const out = this._pendingOut;
            this._pendingOut = null; this._run = null;
            if (!this.pending) return;
            this.pending = null;
            if (out) this.showResult(out, true); else this.render();
        };
        api.addEventListener("execution_error", this.onStop);
        api.addEventListener("execution_interrupted", this.onStop);
        // ComfyUI caches a node whose inputs did not change and then sends NO result for it: a Render repeated with the
        // same picks (typically the first one after a reload, when the in-memory result is gone) used to show nothing.
        this.onCached = (e) => {
            if (!(e.detail?.nodes || []).map(String).includes(String(this.node.id))) return;
            const run = this._run; this._run = null;
            this.reshowSaved(run ? (run.preview ? "preview" : "full") : null);
        };
        api.addEventListener("execution_cached", this.onCached);
    }

    /** Node deleted: stop playback and drop the global listeners / observer (they would keep this picker alive and redraw it forever). */
    destroy() {
        this.stopPlay();
        api.removeEventListener("execution_error", this.onStop);
        api.removeEventListener("execution_interrupted", this.onStop);
        api.removeEventListener("execution_cached", this.onCached);
        this.resizeObs?.disconnect();
        clearTimeout(this._outTimer);
        clearTimeout(this._noteTimer);
        this.destroyed = true;
    }

    readPicks() {
        try { return Object.assign({ cuts: [], adds: [], others: [] }, JSON.parse(this.w.picks.value || "{}")); }
        catch { return { cuts: [], adds: [], others: [] }; }
    }

    writePicks() {
        const v = JSON.stringify(this.picks);
        if (v !== this.w.picks.value) { (this.undoStack ??= []).push(this.w.picks.value); if (this.undoStack.length > 50) this.undoStack.shift(); }
        this.w.picks.value = v;
        this.node.setDirtyCanvas(true, true);
        this.updateStatus();
    }

    undo() {
        const prev = this.undoStack?.pop();
        if (prev == null) return;
        this.w.picks.value = prev;
        this.picks = this.readPicks();
        this.restoreDetections().then(() => this.render());
        this.render();  // at once: In/Out and markers come back without waiting for the mask reload
    }

    // ------------------------------------------------------------ DOM
    build() {
        injectCss();
        const root = el("div", "sm-root");

        // Stepper modes: Plate = load/change the plate, Subject = pick/add/cut, Render = the result.
        // Output settings and Preview/Render sit below the viewer on every screen (always visible).
        // Each mode shows only its own controls; the viewer stays one canvas underneath.
        this.stateText = el("span", "sm-state-text");
        const stateLine = el("div", "sm-state");
        const headerRow = el("div", "sm-state");  // plate chip + reload/advanced: one light row above the stepper
        this.stepper = el("div", "sm-stepper");
        this.stepBtns = {};
        for (const [k, label] of [["plate", "1 Plate"], ["subject", "2 Subject"], ["render", "3 Render"]]) {
            const b = el("button", null, label); b.type = "button";
            b.onclick = () => this.goMode(k);
            b.addEventListener("pointerdown", (e) => e.stopPropagation());
            this.stepBtns[k] = b; this.stepper.append(b);
        }
        this.reloadBtn = btn("quiet icon", "reload", "");
        this.reloadBtn.title = "Load the plate again (after changing the clip, crop or resize upstream)";
        this.reloadBtn.onclick = () => this.loadPlate();
        this.advBtn = btn("quiet", "tune", "Advanced");
        this.advBtn.onclick = () => this.toggleAdvanced();
        stateLine.append(this.stepper, this.stateText);

        this.tabs = el("div", "sm-seg sm-ov-tl");
        for (const [k, label] of [["pick", "Pick"], ["result", "Result"]]) {
            const t = el("button", null, label);
            t.onclick = () => { this.tab = k; this.seek(this.frame); };
            t.dataset.k = k;
            this.tabs.appendChild(t);
        }
        // The alpha/comp view switch lives here (the QC row that used to hold it is behind the Advanced toggle,
        // so with Advanced collapsed the Result view could never be switched).
        this.viewTog = el("button", null, "Show comp");
        this.viewTog.title = "Switch the result view between the matte and the comp over grey";
        this.viewTog.onclick = () => {
            if (!this.result) return;
            this.result.view = this.result.view === "alpha" ? "comp" : "alpha";
            this.updateViewTog();
            this.render();
        };
        this.tabs.appendChild(this.viewTog);
        this.loadBtn = btn("primary big", "plate", "Load plate");
        this.loadBtn.title = "Run the nodes feeding 'images' and show the plate here";
        this.loadBtn.onclick = () => this.loadPlate();
        this.emptyCard = el("div", "sm-empty");
        this.emptyTitle = el("div", "sm-empty-title", "Drop plate here");
        this.emptyText = el("div", "sm-empty-text");
        this.browseBtn = btn("big", "plate", "Browse file…");
        this.browseBtn.onclick = () => this.browsePlate();
        const emptyActions = el("div", "sm-empty-actions");
        emptyActions.append(this.loadBtn, this.browseBtn);
        this.emptyCard.append(this.emptyTitle, emptyActions, this.emptyText);
        // Keep presses on the card (buttons) away from the graph canvas so they always register as clicks.
        for (const ev of ["pointerdown", "mousedown", "dblclick"]) this.emptyCard.addEventListener(ev, (e) => e.stopPropagation());
        // Drag & drop a video / image file onto the node (path via Electron file.path when available).
        this.emptyCard.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); this.emptyCard.classList.add("drag"); });
        this.emptyCard.addEventListener("dragleave", () => this.emptyCard.classList.remove("drag"));
        this.emptyCard.addEventListener("drop", (e) => {
            e.preventDefault(); e.stopPropagation();  // not the app's own drop handler (it would open the file as a workflow)
            this.emptyCard.classList.remove("drag");
            const files = [...(e.dataTransfer?.files || [])];
            const path = files[0]?.path || e.dataTransfer?.getData("text/plain");  // path: Electron only
            if (!this.w.plate_path) return;
            if (path && String(path).trim()) this.setPlatePath(String(path).trim());
            else if (files.length) this.uploadPlateFiles(files);  // browsers hide the path: upload, as Browse does
            else alert("AlphaPrime: could not get the file from the drop. Use Browse file…");
        });
        this.promptBox = el("input", "sm-input");
        this.promptBox.placeholder = "person, dog, bike…";
        this.promptBox.title = "What to detect. Comma-separate several (e.g. 'dog, person' to also exclude people)";
        this.promptBox.value = this.picks.prompt || this.picks.detect?.prompt || "";
        // Keys typed here must not reach the graph canvas (Delete, Ctrl+C, space...).
        for (const ev of ["keydown", "keyup", "keypress"]) this.promptBox.addEventListener(ev, (e) => e.stopPropagation());
        this.promptBox.addEventListener("keydown", (e) => { if (e.key === "Enter") this.detect(); });
        this.promptBox.addEventListener("change", () => { this.picks.prompt = this.promptText(); this.writePicks(); });
        this.detectBtn = btn("", "find", "Find");
        this.detectBtn.title = "Detect up to " + MAX_DETECTIONS + " matches on this frame, then click the one you want";
        this.detectBtn.onclick = (e) => this.detect(false, e.shiftKey);  // Shift+Find = multi-frame
        this.findEl = el("div", "sm-find sm-ov-tr");
        this.findEl.append(this.promptBox, this.detectBtn);

        this.clearBtn = btn("quiet", "clear", "Clear picks");
        this.clearBtn.title = "Remove the target, cuts, adds and all keyframe markers (Ctrl+Z undoes)";
        this.clearBtn.onclick = () => {
            // view = the loaded plate: without it a saved workflow reopens with no plate and the next Load can't tell it changed
            this.picks = { cuts: [], adds: [], others: [], detect: this.picks.detect, prompt: this.picks.prompt, view: this.picks.view,
                           layerNames: this.picks.layerNames, span: this.picks.span, lastOut: this.picks.lastOut,
                           lastResult: this.picks.lastResult };
            // No `keys`: clearing the picks removes every keyframe marker (the next Find/selection records its own).
            this.parts = {};
            this.writePicks(); this.render();
        };
        this.newBtn = btn("quiet", "next", "New subject");
        this.newBtn.title = "Done with this subject? Keeps its files, clears the picks, and renders the next subject " +
            "(another person on the same plate) into its own folder (filename_prefix _2, _3...)";
        this.newBtn.onclick = () => this.newSubject();
        this.previewBtn = btn("", "preview", "Preview 49f");
        this.previewBtn.onclick = () => this.queue(true);
        this.runBtn = btn("primary main", "run", "Render");  // same 34px row height as Preview / preset (CSS .sm-actions)
        this.runBtn.onclick = () => this.queue(false);
        // Output settings are always on the Render screen (not buried in Advanced): where it saves,
        // in what format, and where the last render actually went (kept in picks, survives reload).
        this.outBox = el("input", "sm-input sm-out");
        this.outBox.placeholder = "folder (alphaprime/shot or D:/shots/shot01)";
        this.outBox.title = "Output folder. A relative name (alphaprime/shot) is created under ComfyUI/output; " +
            "a full path (D:/shots/shot01 or /mnt/shots/shot01) is used as given, anywhere on this machine. " +
            "Files are written inside it as alpha_<frame>.exr / .png";
        this.outBox.value = this.w.filename_prefix?.value || "";
        for (const ev of ["keydown", "keyup", "keypress"]) this.outBox.addEventListener(ev, (e) => e.stopPropagation());
        this.outBox.addEventListener("input", () => {
            if (this.w.filename_prefix) this.w.filename_prefix.value = this.outBox.value;
            this.syncOutput();
        });
        this.formatSel = el("select", "sm-select");
        this.formatSel.title = "Matte format: PNG 16bit · EXR 16bit (half float) · EXR 32bit (float, bigger files)";
        for (const [v, t] of FORMATS) {
            const o = el("option", null, t); o.value = v; this.formatSel.append(o);
        }
        for (const ev of ["pointerdown", "mousedown"]) this.formatSel.addEventListener(ev, (e) => e.stopPropagation());
        this.formatSel.onchange = () => { if (this.w.format) this.w.format.value = this.formatSel.value; this.syncOutput(); };
        this.scaleSel = el("select", "sm-select");
        this.scaleSel.title = "Output resolution: Full size = plate size · Half size = half width and height";
        this.scaleSel.style.flexBasis = this.scaleSel.style.width = "176px";  // room for "Full size 1920×1080"
        this.scaleOpts = {};
        for (const [v, t] of [["native", "Full size"], ["half", "Half size"]]) {
            const o = el("option", null, t); o.value = v; this.scaleSel.append(o); this.scaleOpts[v] = o;
        }
        for (const ev of ["pointerdown", "mousedown"]) this.scaleSel.addEventListener(ev, (e) => e.stopPropagation());
        this.scaleSel.onchange = () => { if (this.w.output_scale) this.w.output_scale.value = this.scaleSel.value; this.syncOutput(); };
        // Two rows with one label column: folder on top, format + resolution under it, then the resolved paths.
        const outRow = el("div", "sm-outrow");
        const outWrap = el("div", "sm-outbox"); outWrap.append(this.outBox);
        this.outBrowse = btn("small", "folder", "Browse…");
        this.outBrowse.title = "Pick the output folder in a folder dialog (any folder on the ComfyUI machine)";
        this.outBrowse.onclick = () => this.browseOutput();
        this.outBrowse.addEventListener("pointerdown", (e) => e.stopPropagation());
        outRow.append(el("span", "sm-outlabel", "Output"), outWrap, this.outBrowse);
        const fmtRow = el("div", "sm-outrow");
        const fmtPair = el("div", "sm-outpair"), scalePair = el("div", "sm-outpair");
        fmtPair.append(el("span", "sm-outlabel", "Format"), this.formatSel);
        fmtPair.firstChild.style.flexBasis = "72px";  // same label column as Output / Saves to
        scalePair.append(el("span", "sm-outlabel", "Resolution"), this.scaleSel);
        fmtRow.append(fmtPair, scalePair);
        // File name: <prefix>_<frame>.<ext>. Prefix and zero-padding are node widgets (file_prefix / frame_digits).
        this.stemBox = el("input", "sm-input");
        this.stemBox.placeholder = formatName("alpha", DEFAULT_DIGITS);
        this.stemBox.maxLength = 72;
        this.stemBox.title = "File name pattern: alpha_#### → alpha_1001.exr. The number of # is the frame number padding " +
            "(#### = 4 digits, ##### = 5). Letters, digits . _ - only.";
        this.stemBox.value = formatName(cleanStem(this.w.file_prefix?.value ?? "alpha"), this.w.frame_digits?.value ?? DEFAULT_DIGITS);
        for (const ev of ["keydown", "keyup", "keypress"]) this.stemBox.addEventListener(ev, (e) => e.stopPropagation());
        this.stemBox.addEventListener("input", () => {
            const { stem, digits } = parseName(this.stemBox.value, this.w.frame_digits?.value ?? DEFAULT_DIGITS);
            if (this.w.file_prefix) this.w.file_prefix.value = stem;
            if (this.w.frame_digits && /#$/.test(this.stemBox.value.trim())) this.w.frame_digits.value = digits;
            this.syncOutput();
        });
        this.stemBox.addEventListener("change", () => {  // leaving the box: normalise to stem_#### (adds the #### when missing)
            const { stem, digits } = parseName(this.stemBox.value, this.w.frame_digits?.value ?? DEFAULT_DIGITS);
            if (this.w.file_prefix) this.w.file_prefix.value = stem;
            if (this.w.frame_digits) this.w.frame_digits.value = digits;
            this.stemBox.value = formatName(stem, digits);
            this.syncOutput();
        });
        const stemWrap = el("div", "sm-outbox"); stemWrap.append(this.stemBox);
        // Start frame: the number of the plate's first frame in the file names (node widget first_frame, default 1001).
        // A render of a span keeps the plate's numbering (In frame 20 of a 1001 start -> alpha_1021).
        this.startBox = el("input", "sm-input");
        this.startBox.inputMode = "numeric";
        this.startBox.maxLength = 8;
        this.startBox.placeholder = String(DEFAULT_START);
        this.startBox.title = "Start frame: the frame number of the plate's first frame in the file names " +
            `(${DEFAULT_START} = alpha_${DEFAULT_START}.exr for the first frame). A sequence plate uses its own first frame.`;
        this.startBox.value = String(cleanStart(this.w.first_frame?.value));
        for (const ev of ["keydown", "keyup", "keypress"]) this.startBox.addEventListener(ev, (e) => e.stopPropagation());
        this.startBox.addEventListener("input", () => {  // digits only; the picks are written on change (one undo step)
            const t = this.startBox.value.trim();
            if (/^\d{1,8}$/.test(t)) this.setStart(cleanStart(t));
        });
        this.startBox.addEventListener("change", () => {
            this.setStart(cleanStart(this.startBox.value.trim() === "" ? this.w.first_frame?.value : this.startBox.value));
            this.startBox.value = String(cleanStart(this.w.first_frame?.value));
            this.writePicks();
            this.render();
        });
        const startWrap = el("div", "sm-outbox sm-startbox"); startWrap.append(this.startBox);
        const startPair = el("div", "sm-outpair");
        startPair.append(el("span", "sm-outlabel", "Start frame"), startWrap);
        const nameRow = el("div", "sm-outrow");
        nameRow.append(el("span", "sm-outlabel", "File name"), stemWrap, startPair);
        // Resolved paths: label column matches the rows above; long paths are shortened in the middle (full path on hover).
        this.outDir = el("div", "sm-outdir");
        this.lastOut = el("div", "sm-pathrow");
        this.lastOutVal = el("div", "sm-outdir");
        this.lastOut.append(el("span", "sm-outlabel", "Last saved"), this.lastOutVal);
        const savesRow = el("div", "sm-pathrow");
        savesRow.append(el("span", "sm-outlabel", "Saves to"), this.outDir);
        const outFoot = el("div", "sm-outfoot");
        outFoot.append(savesRow, this.lastOut);
        // Notify: chime and/or a Discord message when a full Render finishes (Preview never notifies).
        const nf = readNotify();
        const snd = checkbox("Sound", nf.sound, "Play a short chime when a full Render finishes");
        const dsc = checkbox("Discord", nf.discord, "Post a message to a Discord channel when a full Render finishes");
        this.soundChk = snd.input; this.discordChk = dsc.input;
        this.hookBox = el("input", "sm-input");
        this.hookBox.placeholder = "Discord webhook URL";
        this.hookBox.autocomplete = "off"; this.hookBox.spellcheck = false;
        this.hookBox.value = nf.url;
        this.hookBox.title = "Discord channel > Edit > Integrations > Webhooks > Copy Webhook URL. Saved in this browser only, " +
            "never in the workflow.";
        for (const ev of ["keydown", "keyup", "keypress"]) this.hookBox.addEventListener(ev, (e) => e.stopPropagation());
        this.hookWrap = el("div", "sm-outbox sm-hook"); this.hookWrap.append(this.hookBox);
        this.testBtn = btn("small", "bell", "Test");
        this.testBtn.title = "Play the chime / send a test message with the settings above";
        this.testBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        this.testBtn.onclick = () => this.testNotify();
        const saveNotify = () => { writeNotify({ sound: this.soundChk.checked, discord: this.discordChk.checked, url: this.hookBox.value.trim() }); this.syncNotify(); };
        this.soundChk.addEventListener("change", () => { if (this.soundChk.checked) playChime(); saveNotify(); });
        this.discordChk.addEventListener("change", saveNotify);
        this.hookBox.addEventListener("input", saveNotify);
        const notifyRow = el("div", "sm-outrow");
        notifyRow.append(el("span", "sm-outlabel", "Notify"), snd.wrap, dsc.wrap, this.hookWrap, this.testBtn);
        this.notifyNote = el("div", "sm-notenote");
        this.notifyNote.hidden = true;
        this.outPanel = el("div", "sm-outpanel");
        this.outPanel.append(outRow, nameRow, fmtRow, notifyRow, this.notifyNote, outFoot);
        this.syncNotify();
        this.actions = el("div", "sm-actions");
        // Preset select lives on the Render screen: it is a quality/output choice, not part of picking.
        const sel = el("select", "sm-select"); this.presetSel = sel;
        sel.title = "Preset: Best = v7, 1 LTX pass (fast) · Prime = v12, 2 LTX passes (best edges). "
            + "Everyone / Draft: Advanced widgets";
        for (const [v, t] of [["fast", "Best"], ["best", "Prime"]]) {
            const o = el("option", null, t); o.value = v; sel.append(o);
        }
        for (const ev of ["pointerdown", "mousedown"]) sel.addEventListener(ev, (e) => e.stopPropagation());
        sel.onchange = () => {
            if (this.w.skip_sam3) this.w.skip_sam3.value = false;  // choosing a preset leaves "everyone" (Advanced)
            if (this.w.quality)
                this.w.quality.value = sel.value === "best" ? "Best (v12, 2 LTX passes)" : "Fast (v7, 1 LTX pass)";
            this.syncQuality();
        };
        this.actions.append(this.clearBtn, this.newBtn, el("span", "sm-sp"), sel, this.previewBtn, this.runBtn);

        const view = this.view = el("div", "sm-view");
        this.canvas = el("canvas");
        this.hint = el("div", "sm-hint");
        view.append(this.canvas, this.hint, this.tabs, this.findEl, this.emptyCard);
        this.canvas.addEventListener("pointerdown", (e) => this.onPointer(e));
        this.canvas.tabIndex = 0;
        this.canvas.addEventListener("keydown", (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); this.undo(); return; }
            if (e.ctrlKey || e.metaKey || e.altKey) return;  // Ctrl+L / Ctrl+O / Ctrl+H ... belong to the browser, not to J/K/L, I/O, H
            if (e.key.toLowerCase() === "h") { this.maskHidden = !this.maskHidden; this.render(); }
            if (e.key === " ") { e.preventDefault(); this.togglePlay(); }
            if (e.key.toLowerCase() === "j") this.play(-1);
            if (e.key.toLowerCase() === "k") this.stopPlay();
            if (e.key.toLowerCase() === "l") this.play(1);
            if (e.key.toLowerCase() === "i") this.setSpan("in");
            if (e.key.toLowerCase() === "o") this.setSpan("out");
            if (e.key === "[") this.jumpKey(-1);  // previous / next keyframe marker
            if (e.key === "]") this.jumpKey(1);
        });
        this.canvas.addEventListener("pointermove", (e) => {
            if (e.buttons && this.tab === "result") return this.onPointer(e);
            if (!e.buttons && this.tab === "pick") this.hoverAt(e);
        });
        this.canvas.addEventListener("pointerleave", () => {
            this.canvas.style.cursor = "";
            if (this.hoverId != null || this.hoverMarker) { this.hoverId = null; this.hoverMarker = null; this.render(); }
        });
        this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
        this.resizeObs = new ResizeObserver(() => { if (!this.destroyed) this.render(); });
        this.resizeObs.observe(view);

        this.layers = el("div", "sm-layers");  // roto layer list: one chip per detection on this frame
        this.scrub = el("div", "sm-scrub");
        this.slider = el("input");
        this.slider.type = "range"; this.slider.min = 0; this.slider.value = 0;
        this.slider.oninput = () => this.seek(+this.slider.value);
        this.frameLabel = el("span", null, "frame 1");
        this.markers = el("div", "sm-markers");
        this.spanBtns = el("div", "sm-span-btns");
        for (const [t, title, fn] of [["In", "Render from this frame (I)", () => this.setSpan("in")],
                                     ["Out", "Render to this frame (O)", () => this.setSpan("out")],
                                     ["All", "Render the full shot (only resets In/Out; picks and markers stay. Undo restores it)", () => this.setSpan(null)],
                                     ["↶", "Undo the last change to picks, markers or In/Out (Ctrl+Z)", () => this.undo()]]) {
            const b = el("button", null, t); b.type = "button"; b.title = title;
            b.onclick = () => { fn(); this.canvas.focus({ preventScroll: true }); };  // focus on the viewer: Ctrl+Z keeps working
            b.addEventListener("pointerdown", (e) => e.stopPropagation());
            this.spanBtns.append(b);
            if (t === "↶") this.undoBtn = b;
        }
        this.transport = el("div", "sm-span-btns sm-transport");
        this.playBtns = {};
        // Transport: |◀ first frame + ◀ reverse play (one arrow, no bar) + ▶/⏸ play-pause toggle + ▶| last frame.
        for (const [key, t, title, fn] of [
            ["start", "|\u25C0", "First frame ([ / ] jump between keyframe markers)", () => { this.stopPlay(); if (this.info) this.seek(this.playRange()[0]); }],
            [-1, "\u25C0", "Reverse play (J)", () => this.playDir === -1 && this.playTimer ? this.stopPlay() : this.play(-1)],
            [1, "\u25B6", "Play (L / Space)", () => this.playDir === 1 && this.playTimer ? this.stopPlay() : this.play(1)],
            ["end", "\u25B6|", "Last frame", () => { this.stopPlay(); if (this.info) this.seek(this.playRange()[1]); }],
        ]) {
            const b = el("button", null, t); b.type = "button"; b.title = title;
            b.onclick = fn;
            b.addEventListener("pointerdown", (e) => e.stopPropagation());
            this.playBtns[key] = b;
            this.transport.append(b);
        }
        this.scrub.append(this.transport, this.slider, this.frameLabel, this.markers, this.spanBtns);

        this.qc = el("div", "sm-qc");
        this.qc.hidden = true;  // syncUI shows it with the result (it describes the last render)
        const chip = el("button", "sm-file warn"); chip.type = "button"; this.fileChip = chip;
        chip.onclick = () => {  // plate name = change plate (images input wins when connected: then it reloads)
            const linked = this.node.inputs?.find((i) => i.name === "images")?.link != null;
            if (linked) this.loadPlate(); else this.browsePlate();
        };
        for (const ev of ["pointerdown", "mousedown"]) chip.addEventListener(ev, (e) => e.stopPropagation());
        headerRow.append(chip, el("span", "sm-sp"), this.reloadBtn, this.advBtn);
        root.append(headerRow, stateLine, view, this.layers, this.scrub, this.qc, this.outPanel, this.actions, aboutPanel());

        // Min height only, no max: the frontend gives the panel all spare node height, so it grows/shrinks when the
        // node is resized. (Never derive the height from node.size ourselves: the node grows to fit -> feedback loop.)
        this.widget = this.node.addDOMWidget("pro_alpha_ui", "sm-ui", root, {
            serialize: false, hideOnZoom: false, getMinHeight: () => 660,
        });
        // The frontend's side panel (Parameters / app mode) draws a copy of each widget and writes ITS width into
        // widget.width; the canvas then sizes our panel to that (~265 px) instead of the node. Always use node width.
        Object.defineProperty(this.widget, "width", { configurable: true, get: () => undefined, set: () => {} });

        HIDDEN.forEach((n) => hideWidget(this.w[n]));
        ADVANCED.forEach((n) => hideWidget(this.w[n]));
        hideWidget(this.w.filename_prefix);  // shown as outBox in the Render output panel instead
        hideWidget(this.w.format);  // shown as the format select next to it
        hideWidget(this.w.output_scale);  // shown as the resolution select next to that
        hideWidget(this.w.file_prefix);  // shown as the File name box
        hideWidget(this.w.frame_digits);  // the number of # in the File name box
        hideWidget(this.w.first_frame);  // shown as the Start frame box
        for (const name of ["overlap_mode", "hair_guide", "edge_colour", "track_backward", "skip_sam3", "quality"]) {
            const w = this.w[name];
            if (!w) continue;
            const cb = w.callback;
            w.callback = (...a) => { const r = cb?.apply(w, a); this.syncQuality(); return r; };
        }
        // Typing / changing the plate path updates the file chip (the widget callback only fires on edit).
        if (this.w.plate_path) {
            const cb = this.w.plate_path.callback;
            this.w.plate_path.callback = (...a) => { const r = cb?.apply(this.w.plate_path, a); this.updateStatus(); return r; };
        }
        this.syncQuality();
        this.updateStatus();
    }

    /** Preset select mirrors the widgets (reopened workflow, or the user changed Quality / skip_sam3 directly).
     *  Everyone / Draft are set in the Advanced widgets only: shown as extra entries instead of a wrong "Best",
     *  added and removed as needed (they are not base list entries). */
    syncPreset() {
        if (!this.presetSel) return;
        [...this.presetSel.options].filter((o) => o.dataset.extra).forEach((o) => o.remove());
        const q = String(this.w.quality?.value ?? "");
        if (this.everyone() || q.startsWith("Draft")) {
            const [v, t] = this.everyone() ? ["everyone", "Everyone (Advanced)"] : ["draft", "Draft (Advanced)"];
            const extra = el("option", null, t); extra.value = v; extra.dataset.extra = "1"; this.presetSel.append(extra);
            this.presetSel.value = v;
        } else {
            this.presetSel.value = q.startsWith("Best") ? "best" : "fast";
        }
    }

    /** The plate path that is actually read: the plate field, unless 'images' is connected (then it is ignored). */
    plateSrc() {
        const linked = this.node.inputs?.find((i) => i.name === "images")?.link != null;
        return linked ? "" : String(this.w.plate_path?.value || "").trim();
    }

    /** File chip: which plate the node is set up to read, and whether it is loaded. */
    updateFileChip() {
        const c = this.fileChip;
        if (!c) return;
        const path = this.plateSrc();  // "" when 'images' is connected: it wins over the plate field (as in node.py)
        const base = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;
        const linked = this.node.inputs?.find((i) => i.name === "images")?.link != null;
        let state = "warn", text, title = path;
        if (this.info && (this.loadedSrc === undefined || this.loadedSrc === path)) {
            state = "ok";
            text = `${path ? base(path) : "images input"} · ${this.info.width}×${this.info.height} · ${this.info.frames} fr`;
            const { width: w, height: h } = this.info;
            if (!(w === 1920 && (h === 1080 || h === 1088)))  // LTX alpha-gen's sweet spot: 1920x1088
                title += "\nLTX alpha-gen is tuned for 1920x1088 (1080p is padded automatically). Other sizes work, "
                    + "but edges can be softer. Resize upstream for best quality; for 4K, matte a 1080p proxy.";
        } else if (this.info && this.loadedSrc !== path) {
            text = `${path ? base(path) : "images input"} · changed, Load plate again`;
        } else if (path) {
            text = `${base(path)} · not loaded`;
        } else if (linked) {
            text = "images connected · not loaded";
            title = "images input is connected. Click to load/reload the plate.";
        } else {
            text = "no plate";
            title = "Click to choose a plate file, drop one on the viewer, or connect 'images'";
        }
        const dot = el("span", "sm-dot"); dot.style.background = state === "ok" ? BRAND.good : BRAND.amber;
        c.replaceChildren(dot, el("span", null, text));
        c.className = `sm-file ${state}`;
        c.title = (title ? title + "\n" : "") + (linked ? "Click: reload plate" : "Click: change plate");
    }

    /** Overlap (v13) replaces the quality setting. Every control stays VISIBLE (hidden ones get missed) and is
     *  greyed out while it has no effect: quality in v13, the v13 options without the switch. */
    syncQuality() {
        const everyone = this.everyone();  // plain LTX: no picks, so quality, overlap and backward tracking don't apply
        const v13 = !!this.w.overlap_mode?.value && !everyone;
        const advanced = !this.w[ADVANCED[0]]?.sm_hidden;
        const grey = (w, off) => { if (w) w.disabled = off; };
        grey(this.w.quality, v13 || everyone);
        grey(this.w.overlap_mode, everyone);
        grey(this.w.track_backward, everyone);
        grey(this.w.v13_depth, !v13);
        grey(this.w.hair_guide, !v13);
        grey(this.w.hair_radius, !(v13 && this.w.hair_guide?.value));
        V13_ADVANCED.forEach((n) => {
            (advanced ? showWidget : hideWidget)(this.w[n]);
            grey(this.w[n], !v13);
        });
        // v14: only plates bigger than 1920x1088 have native-resolution edges to render (unknown size: active)
        const iw = this.info?.width, ih = this.info?.height;
        const [bw, bh] = ih > iw ? [1088, 1920] : [1920, 1088];  // LTX's frame in the plate's orientation
        const big = !iw || iw > bw || ih > bh;
        grey(this.w.native_edges, !big);
        grey(this.w.clean_plate_lora, this.w.edge_colour?.value !== "perfect");  // v15: only perfect uses it
        this.updateRunTitle();
        this.previewBtn.title = `Matte 49 frames from the ${everyone ? "scrubber" : "pick"} frame (a few minutes) to check the edges first`;
        this.syncPreset();
        if (this.stateText) this.syncUI();  // "matte everyone" needs no subject: enables Preview / Render
        this.fitNode();
    }

    everyone() { return !!this.w.skip_sam3?.value; }

    /** Label of the result view switch (a "Show comp" / "Show alpha" seg button in the tab overlay). */
    updateViewTog() {
        if (this.viewTog) this.viewTog.textContent = this.result?.view === "comp" ? "Show alpha" : "Show comp";
    }

    /** Render button tooltip: what it does plus a rough time estimate (measured 5080 runs; was a status chip). */
    updateRunTitle() {
        const everyone = this.everyone();
        this.runBtn.title = this.picks.span ? `Render span frames ${this.num(this.picks.span.in)}-${this.num(this.picks.span.out)}`
            : everyone ? "Matte the whole plate with plain LTX (everyone in frame) and save the files"
            : (this.w.track_backward?.value ?? true)
            ? "Matte the whole plate (picks are tracked backward and forward) and save the files"
            : "Matte every frame from the pick frame to the end and save the files";
        if (this.info?.frames) {
            // node.py: matte-everyone runs Fast; overlap (v13) replaces the quality setting (3 LTX passes, so at least Best)
            const q = everyone ? "Fast" : this.w.overlap_mode?.value ? "Best" : String(this.w.quality?.value || "");
            const per = q.startsWith("Best") ? 10.7 : q.startsWith("Draft") ? 1.8 : 3.1;
            const sp = this.picks.span;  // full Render covers only the In/Out span
            const frames = sp ? Math.max(1, Math.abs(sp.out - sp.in) + 1) : this.info.frames;
            const mins = Math.max(1, Math.round(frames * per / 60));
            this.runBtn.title += ` · about ${mins} min for ${frames} frames (rough estimate, one GPU)`;
        }
    }

    /** Plate frame number of index i (first_frame, e.g. 1001 for VFX plates). */
    num(i) { return (this.info?.first_frame ?? this.w.first_frame?.value ?? DEFAULT_START) + i; }

    /** Start frame box -> first_frame widget. The loaded plate's info carries the same number (frame labels, result
     *  offsets), so it follows, or the labels and the saved file names would disagree. */
    setStart(n) {
        if (this.w.first_frame) this.w.first_frame.value = n;
        if (this.info) this.info.first_frame = n;
        this.node.setDirtyCanvas?.(true, true);
        this.updateFrameLabel();
        this.updateRunTitle();
        this.syncOutput();
    }

    updateFrameLabel() {
        if (this.frameLabel && this.info) this.frameLabel.textContent = `frame ${this.num(this.frame)}  (${this.frame + 1} / ${this.info.frames})`;
    }

    /** API prompt of everything feeding our `images` (and first_frame) input, plus that link. */
    async upstream() {
        const { output } = await app.graphToPrompt();
        const me = output[String(this.node.id)];
        if (!me) throw new Error(`The ${TITLE} node is muted or bypassed.`);
        const images = me.inputs.images;
        const ff = me.inputs.first_frame;  // a number, or a link when first_frame is wired from another node
        const prompt = {};
        const visit = (id) => {
            if (prompt[id] || !output[id]) return;
            prompt[id] = output[id];
            for (const v of Object.values(output[id].inputs || {})) if (Array.isArray(v) && typeof v[0] === "string") visit(v[0]);
        };
        if (Array.isArray(ff)) visit(ff[0]);  // also in the plate-path case: a link without its nodes is an invalid prompt
        if (!Array.isArray(images)) {
            const pp = this.w.plate_path?.value;
            if (!pp) throw new Error("Set 'plate file / sequence' or connect the images input.");
            prompt.pi = { class_type: "AlphaPrime_PlateInput", inputs: { path: pp, first: this.w.plate_first?.value || 0, last: this.w.plate_last?.value || 0 } };
            return { prompt, images: ["pi", 0], firstFrame: ff ?? 1 };
        }
        visit(images[0]);
        return { prompt, images, firstFrame: ff ?? 1 };
    }

    /** Run a helper graph on the CURRENT plate (upstream nodes are cached by ComfyUI, so this is quick). */
    async helper(build, reportId, key) {
        const up = await this.upstream();
        const onWait = (w) => { if (w !== !!this.waiting) { this.waiting = w; this.render(); } };
        return runHelper({ ...up.prompt, ...build(up.images, up.firstFrame) }, reportId, key, onWait);
    }

    /** A new plate file (Browse / drop): set the path AND reset the range widgets that belong to the previous plate.
     *  First frame of a sequence -> #### pattern + detected range. seqinfo reports first = last = 0 for anything that
     *  is not a sequence frame (a video): then the range stays 0/0 (load everything) and digits in a video's name
     *  must NOT become plate_first (it is a 1-based position for videos). */
    /** Write a widget value AND its on-screen field: assigning widget.value alone does not repaint
     *  the DOM input in the new frontend, so the plate field kept showing the previous plate's path
     *  after Browse/Load. Sync element/inputEl, fire the callback, and dirty the canvas. */
    setWidget(name, v) {
        const w = this.w[name];
        if (!w) return;
        w.value = v;
        for (const e of [w.element, w.inputEl, w.domElement]) {
            if (!e) continue;
            const input = e.matches?.("input,textarea,select") ? e : e.querySelector?.("input,textarea,select");
            if (input && document.activeElement !== input) input.value = v;
        }
        w.callback?.(v);
        this.node.setDirtyCanvas?.(true, true);
        app.graph?.setDirtyCanvas?.(true, true);
    }

    async setPlatePath(path) {
        const set = (name, v) => this.setWidget(name, v);
        let first = 0, last = 0, p = path;
        try {
            const info = await (await api.fetchApi(`/alphaprime/seqinfo?path=${encodeURIComponent(path)}`)).json();
            p = info.path;
            if (info.first || info.last) {
                const sel = parseInt((path.match(/(\d+)\.[^.]+$/) || [])[1], 10);
                first = Number.isFinite(sel) ? sel : info.first;
                last = info.last;
            }
        } catch { /* route missing (restart ComfyUI): use the path as given, whole file */ }
        set("plate_path", p); set("plate_first", first); set("plate_last", last); set("first_frame", first || DEFAULT_START);
        // Picking a file IS the load: no separate "Load plate" press after Browse/drop.
        // queue=true so a load still running for the previous plate cannot swallow this one.
        return this.loadPlate(false, true);
    }

    /** Repair plate_first/plate_last/first_frame against the files actually on disk before
     *  loading. A range left over from the previous plate (muscat 1-100 still carrying
     *  1001-1203) matches no frames and used to fail the load/detect outright; a partially
     *  overlapping range is clamped, a disjoint/inverted one resets to the full plate.
     *  Open ends (0) stay open. Videos report no sequence range and are left alone. */
    async fixPlateRange() {
        const path = this.plateSrc();
        if (!path) return;
        let info;
        try {
            info = await (await api.fetchApi(`/alphaprime/seqinfo?path=${encodeURIComponent(path)}`)).json();
        } catch { return; }  // route missing (restart ComfyUI): load as-is, backend still clamps
        const actualFirst = info?.first || 0, actualLast = info?.last || 0;
        if (!info.count || actualLast < actualFirst) return;  // frame 0 is a real first frame
        if (info.path && info.path !== path) this.setWidget("plate_path", info.path);
        const curFirst = this.w.plate_first?.value || 0, curLast = this.w.plate_last?.value || 0;
        const effFirst = curFirst || actualFirst, effLast = curLast || actualLast;
        if (effLast < actualFirst || effFirst > actualLast || effFirst > effLast) {
            this.setWidget("plate_first", actualFirst);
            this.setWidget("plate_last", actualLast);
            this.setWidget("first_frame", actualFirst);
            return;
        }
        if (curFirst && curFirst < actualFirst) this.setWidget("plate_first", actualFirst);
        if (curLast && curLast > actualLast) this.setWidget("plate_last", actualLast);
        this.setWidget("first_frame", Math.max(effFirst, actualFirst));
    }

    async browsePlate() {
        // Native OS dialog on the ComfyUI machine first: it returns the real path, so picking
        // ONE frame of a sequence auto-expands to the #### pattern (setPlatePath -> seqinfo).
        // Only when that is unavailable (headless/remote server) fall back to a browser file
        // input + upload; multi-selecting the sequence frames patternizes the same way.
        this.browseBtn.disabled = true;
        this.browseBtn.label.textContent = "Browsing…";
        try {
            const cur = this.w.plate_path?.value || "";
            const dir = cur.replace(/[#][^\\/]*$/, "").replace(/[\\/][^\\/]*$/, "");
            const res = await api.fetchApi("/alphaprime/browse", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ initial_dir: dir }),
            });
            const data = await res.json().catch(() => ({}));
            if (data.cancelled) return;
            // setPlatePath loads the picked plate by itself (and moves to Subject): the
            // user never presses "Load plate" after Browse.
            if (res.ok && data.path) return await this.setPlatePath(data.path);
            // Any non-OK (404/405 route missing before restart, 501 no dialog) falls through
            // to the upload multi-select below instead of dead-ending on an alert.
        } catch { /* network error: same fallback */ }
        finally {
            this.browseBtn.disabled = false;
            this.browseBtn.label.textContent = "Browse file…";
        }
        const input = el("input"); input.type = "file"; input.multiple = true;
        input.accept = "video/*,image/*,.exr,.tif,.tiff,.mov,.mp4,.mkv";
        input.onchange = () => this.uploadPlateFiles([...(input.files || [])]);
        input.click();
    }

    /** Files picked in the browser (Browse fallback, or dropped on the viewer): the path is hidden, so upload them
     *  to the server (one hashed folder, so a multi-selected sequence still patternizes) and load from there. */
    async uploadPlateFiles(files) {
        if (!files.length) return;
        if (files[0].path) return this.setPlatePath(files[0].path);
        const fd = new FormData();
        for (const f of files) fd.append("file", f);
        try {
            const res = await api.fetchApi("/alphaprime/upload", { method: "POST", body: fd });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.path) throw new Error(data.error || `the server answered ${res.status}`);
            await this.setPlatePath(data.path);  // auto-loads, same as the native dialog path
        } catch (e) { alert("Upload failed (restart ComfyUI?): " + e.message); }
    }

    /** Load (or reload) the plate proxy. `auto` = the restart recovery in seek(): no alert on failure
     *  (opening a workflow must not pop one), the manual-reload hint stays instead, and the current
     *  tab/frame/picks are kept. Concurrent calls share the one in-flight load. */
    async loadPlate(auto = false, queue = false) {
        if (this.plateLoad) {
            if (!queue) return this.plateLoad;
            // A load for the previous plate is still running (e.g. restart auto-reload):
            // sharing it would silently drop the plate Browse just picked, leaving the old
            // plate on screen until "Load plate" was pressed by hand. Load the new one next.
            const running = this.plateLoad;
            return running.catch(() => {}).then(() => {
                if (this.plateLoad === running) this.plateLoad = null;
                return this.loadPlate(auto);
            });
        }
        this.plateLoad = (async () => {
            this.loadBtn.disabled = true;
            this.loadBtn.label.textContent = "Loading…";
            try {
                await this.fixPlateRange();  // stale range from the previous plate -> actual files
                const info = await this.helper((images, firstFrame) => ({
                    pp: { class_type: "AlphaPrime_PlateProxy", inputs: { images, width: 960, first_frame: firstFrame } },
                }), "pp", "alphaprime_plate");
                const prevFp = this.picks.view?.fingerprint || this.picks.plate;
                const changed = prevFp && prevFp !== info.fingerprint;
                this.info = info;
                this.loadedSrc = this.plateSrc();
                this.syncQuality();  // native_edges greys out for plates of 1920x1088 or smaller
                this.picks.view = info;
                this.pruneKeys();  // reload: no stale keyframe markers (the writePicks below saves it)
                if (changed) {
                    // New plate: old picks/detections/layers belong to the previous clip — clear them all.
                    this.picks = { cuts: [], adds: [], others: [], view: info, lastOut: this.picks.lastOut };
                    this.subjects = []; this.parts = {}; this.frameSubjects = {};
                    this.result = null; this.frame = 0;
                    if (this.promptBox) this.promptBox.value = "";
                }
                // Span belongs to the previous plate too: a changed plate cleared it above; an
                // out-of-range span (old workflow, shorter clip) must not survive either.
                const sp = this.picks.span;
                if (sp && (sp.in < 0 || sp.out >= info.frames || sp.in > sp.out)) delete this.picks.span;
                this.writePicks();
                this.slider.max = info.frames - 1;
                if (!auto) { this.tab = "pick"; this.mode = "subject"; }
                await this.seek(Math.min(this.frame, info.frames - 1));
            } catch (e) {
                if (auto) { this.imgMissing = true; this.render(); }  // hint offers the manual reload
                else alert(`${TITLE}: could not load the plate\n${e.message}`);
            } finally {
                this.loadBtn.disabled = false;
                this.loadBtn.label.textContent = "Load plate";
            }
        })();
        try { return await this.plateLoad; } finally { this.plateLoad = null; }
    }

    /** Temp proxies are cleared on a ComfyUI restart while info/picks survive in the workflow: the first
     *  failed seek regenerates them by itself instead of leaving a black viewer + manual reload. Once per
     *  plate (autoReloadFor, reset by the next successful seek) so a plate that still cannot load — file
     *  moved, upstream broken — falls back to the hint instead of looping helper jobs. */
    autoReloadPlate() {
        if (!this.info) return;
        if (this.plateLoad) {  // a load is already running: re-check once it settles (autoReloadFor stops loops)
            this.plateLoad.then(() => { if (this.imgMissing) this.autoReloadPlate(); });
            return;
        }
        const key = `${this.info.fingerprint || ""}|${this.info.subfolder || ""}`;
        if (this.autoReloadFor === key) return;
        this.autoReloadFor = key;
        this.autoReloading = true;
        this.render();
        this.loadPlate(true).finally(() => { this.autoReloading = false; this.render(); });
    }

    /** Grow the node to fit its widgets; never shrink below the size the user dragged it to. */
    fitNode() {
        const min = this.node.computeSize();
        this.node.setSize([Math.max(this.node.size[0], 640), Math.max(this.node.size[1], min[1])]);
        app.graph?.setDirtyCanvas(true, true);
    }

    toggleAdvanced() {
        const show = !!this.w[ADVANCED[0]]?.sm_hidden;
        ADVANCED.forEach((n) => (show ? showWidget : hideWidget)(this.w[n]));
        if (!show) {  // collapse: shrink back instead of leaving a tall empty node
            const min = this.node.computeSize();
            this.node.setSize([this.node.size[0], min[1]]);
        }
        this.advBtn.label.textContent = show ? "Hide advanced" : "Advanced";
        this.syncQuality();
    }

    /** Quiet by default: the state line (syncUI) carries the essentials, everything else lives in tooltips
     *  (plate size advice on the file chip, time estimate on the Render button, cut/add frames on the markers). */
    updateStatus() {
        // Keep the plate field's displayed text in sync with its value (Browse/Load/restore set it
        // programmatically; the DOM input does not repaint on widget.value assignment alone).
        const pw = this.w.plate_path;
        if (pw) for (const e of [pw.element, pw.inputEl, pw.domElement]) {
            if (!e) continue;
            const input = e.matches?.("input,textarea,select") ? e : e.querySelector?.("input,textarea,select");
            if (input && document.activeElement !== input && input.value !== String(pw.value ?? "")) input.value = pw.value ?? "";
        }
        this.updateFileChip();
        this.updateRunTitle();
        this.syncUI();
    }

    /** Next subject on the same plate: keep the last one's files (its own folder), clear the picks and the result.
     *  The plate and this frame's detections stay, so the next subject is one click away. */
    newSubject() {
        const w = this.w.filename_prefix;
        const next = nextPrefix(w.value) || "alphaprime/shot_2";
        const kept = this.result?.info?.out_dir || w.value;
        if (!confirm(`Done with this subject?\n\nIts files stay in ${kept}.\nThe picks are cleared and the next ` +
                     `subject renders into ${next}.`)) return;
        w.value = next;
        this.picks = { cuts: [], adds: [], others: [], detect: this.picks.detect, prompt: this.picks.prompt,
                       view: this.picks.view, layerNames: this.picks.layerNames, span: this.picks.span,
                       lastOut: this.picks.lastOut };  // no keys: the previous subject's keyframe markers go with it
        this.parts = {};
        this.result = null;
        this.pending = null;
        this.tab = "pick";
        this.writePicks();
        this.node.setDirtyCanvas?.(true, true);
        this.render();
    }

    /** Output folder via the server's native folder dialog (same machine as ComfyUI). The answer comes back as a
     *  filename_prefix: relative to ComfyUI/output for a folder inside it, else the absolute path (the node writes there). */
    async browseOutput() {
        this.outBrowse.disabled = true;
        this.outBrowse.label.textContent = "Browsing…";
        try {
            const res = await api.fetchApi("/alphaprime/browsedir", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ prefix: String(this.w.filename_prefix?.value ?? "") }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `the server answered ${res.status}`);
            if (data.cancelled) return;
            if (!data.prefix) return;
            this._outFolder = { prefix: data.prefix, folder: data.folder };
            this.setWidget("filename_prefix", data.prefix);
            this.outBox.value = data.prefix;
            this.syncOutput();
        } catch (e) {
            alert(`${TITLE}: the folder dialog is not available (${e.message}).\n` +
                  "It needs ComfyUI running on this machine (restart ComfyUI after updating). Type the folder in the Output box instead.");
        } finally {
            this.outBrowse.disabled = false;
            this.outBrowse.label.textContent = "Browse…";
        }
    }

    /** Render output panel: prefix + format mirror the widgets; the save folder is resolved to an
     *  absolute path by the server (fallback: ComfyUI/output/<prefix> before a restart adds the route).
     *  The last saved folder comes from picks, so it is still there after reopening the workflow. */
    syncOutput() {
        if (!this.outPanel) return;
        const prefix = String(this.w.filename_prefix?.value ?? "").trim();
        if (document.activeElement !== this.outBox) this.outBox.value = this.w.filename_prefix?.value ?? "";
        const fmt = String(this.w.format?.value ?? "png16") === "exr" ? "exr16" : String(this.w.format?.value ?? "png16");
        if (this.formatSel.value !== fmt) this.formatSel.value = fmt;
        const scale = String(this.w.output_scale?.value ?? "native");
        if (this.scaleSel && this.scaleSel.value !== scale) this.scaleSel.value = scale;
        const ext = fmt.startsWith("exr") ? "exr" : "png";
        // Resolution labels carry the real size once the plate is loaded (Half size = floor(w/2) x floor(h/2), as the node does).
        const iw = this.info?.width, ih = this.info?.height;
        const dims = (d) => (iw && ih ? ` ${Math.max(1, Math.floor(iw / d))}×${Math.max(1, Math.floor(ih / d))}` : "");
        for (const [v, name, d] of [["native", "Full size", 1], ["half", "Half size", 2]]) {
            const t = name + dims(d);
            if (this.scaleOpts[v].textContent !== t) this.scaleOpts[v].textContent = t;
        }
        // File name: prefix + zero padding (node widgets file_prefix / frame_digits).
        const stem = cleanStem(this.w.file_prefix?.value ?? "alpha");
        const digits = cleanDigits(this.w.frame_digits?.value ?? DEFAULT_DIGITS);
        if (document.activeElement !== this.stemBox) this.stemBox.value = formatName(stem, digits);
        // Old node definition (ComfyUI not restarted after the update): the widgets do not exist, so say so
        // instead of letting typed values vanish.
        if (document.activeElement !== this.startBox) this.startBox.value = String(cleanStart(this.w.first_frame?.value));
        const nameOk = !!(this.w.file_prefix && this.w.frame_digits);
        this.stemBox.disabled = !nameOk;
        this.startBox.disabled = !this.w.first_frame;
        if (!nameOk) this.stemBox.title = "File name settings need a ComfyUI restart (the node was updated)";
        // Path = middle-shortened to the width that is free (panel width minus label column and the fixed tail);
        // the tail (file pattern / format) never gets clipped. The full path is the tooltip.
        const budget = (tailLen) => {
            const w = this.outPanel.clientWidth;
            return w > 0 ? Math.max(24, Math.min(160, Math.floor((w - 24 - 72 - 8) / 6.7) - tailLen - 2)) : 56;
        };
        const setPath = (box, path, tail) => {
            const text = shortPath(path, budget(tail.length));
            const key = `${text}\u0000${tail}`;
            if (box._key !== key) {
                box._key = key;
                const p = el("span", "sm-pth", text), t = el("span", "sm-ptail", tail);
                box.replaceChildren(p, t);
            }
            box.title = tail ? `${path}\n${tail}` : path;
        };
        const show = (folder) => {
            this.outDir.classList.toggle("empty", !prefix || this._outBad === prefix);
            if (!prefix || this._outBad === prefix) {  // nothing typed, or the server refused it (relative path leaving ComfyUI/output)
                const text = !prefix ? "type an output folder above (alphaprime/shot or D:/shots/shot01)"
                    : "a relative folder must stay inside ComfyUI/output; use a full path (D:/shots/shot01) for anywhere else";
                this.outDir._key = null;
                if (this.outDir.textContent !== text) this.outDir.textContent = text;
                this.outDir.title = text;
                return;
            }
            // Real file name: <prefix>_<frame, padded>.<ext>, numbered from the first rendered frame (internal._save):
            // the Start frame number + the In point when a span is set, else the Start frame itself.
            const ex = Math.max(0, cleanStart(this.w.first_frame?.value) + (this.picks.span?.in ?? 0));
            const name = `${stem}_${String(ex).padStart(digits, "0")}.${ext}`;
            setPath(this.outDir, folder, `${name}${scale === "half" ? " · Half size" : ""}`);
        };
        // Before the server answers: an absolute prefix is its own folder, a relative one sits under ComfyUI/output.
        show(this._outFolder?.prefix === prefix ? this._outFolder.folder : isAbsPath(prefix) ? prefix : `ComfyUI/output/${prefix}`);
        // Ask the server for the real folder (debounced). A prefix typed while a request is in flight is picked up by the
        // syncOutput that follows it; a prefix the server could not answer (_outAsked) is not asked again, so a missing
        // route (before the ComfyUI restart) cannot loop.
        if (prefix && this._outFolder?.prefix !== prefix && this._outAsked !== prefix && !this._outFetching) {
            clearTimeout(this._outTimer);
            this._outTimer = setTimeout(async () => {
                if (this.destroyed) return;
                this._outFetching = true;
                let d = null;
                try {
                    const r = await api.fetchApi(`/alphaprime/outputinfo?prefix=${encodeURIComponent(prefix)}`);
                    d = r.ok ? await r.json() : null;
                } catch { /* route missing until restart: the ComfyUI/output/<prefix> fallback stays */ }
                this._outFetching = false;
                this._outAsked = prefix;
                if (d?.folder) this._outFolder = { prefix, folder: d.folder };
                else if (d && "folder" in d) this._outBad = prefix;  // answered, but no folder: the node refuses this prefix
                if (!this.destroyed) this.syncOutput();
            }, 250);
        }
        const last = this.picks.lastOut;
        this.lastOut.hidden = !last?.dir;
        if (last?.dir) {
            const info = last.format ? `  (${last.format}${last.frames ? ` · frames ${last.first}–${last.first + last.frames - 1}` : ""})` : "";
            setPath(this.lastOutVal, last.dir, info.trim());
        }
    }

    /** Post a message through the server to a Discord webhook (throws with a readable message). */
    async sendDiscord(url, message) {
        const res = await api.fetchApi("/alphaprime/notify", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ webhook: url, message }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `the server answered ${res.status}`);
    }

    /** One line under the Notify row for a few seconds (test result / failure); empty = back to the validation hint. */
    setNote(text) {
        this._notifyMsg = text;
        clearTimeout(this._noteTimer);
        if (text) this._noteTimer = setTimeout(() => { this._notifyMsg = ""; if (!this.destroyed) this.syncNotify(); }, 8000);
        this.syncNotify();
    }

    /** Notify row: red webhook box + a hint while Discord is on without a valid URL. */
    syncNotify() {
        if (!this.hookWrap) return;
        const bad = this.discordChk.checked && !DISCORD_RE.test(this.hookBox.value.trim());
        this.hookWrap.classList.toggle("bad", bad);
        const text = this._notifyMsg || (bad ? "Discord needs a webhook URL: https://discord.com/api/webhooks/…" : "");
        this.notifyNote.hidden = !text;
        if (this.notifyNote.textContent !== text) this.notifyNote.textContent = text;
    }

    async testNotify() {
        const sound = this.soundChk.checked, discord = this.discordChk.checked, url = this.hookBox.value.trim();
        if (!sound && !discord) return this.setNote("Turn on Sound or Discord first.");
        if (sound && !playChime()) this.setNote("Sound is not available in this browser.");
        if (!discord) return;
        if (!DISCORD_RE.test(url)) return this.syncNotify();
        this.testBtn.disabled = true;
        try {
            await this.sendDiscord(url, "AlphaPrime: test notification");
            this.setNote("Discord test message sent.");
        } catch (e) {
            this.setNote(`Discord failed: ${e.message}`);
        } finally { this.testBtn.disabled = false; }
    }

    /** A full Render finished (showResult, final report only): chime and/or Discord, per the Notify settings. */
    notifyDone(info) {
        const n = readNotify();
        if (n.sound) { try { playChime(); } catch (e) { console.warn("[AlphaPrime] chime failed", e); } }
        if (!n.discord) return;
        if (!DISCORD_RE.test(n.url)) return this.setNote("Discord notification skipped: no valid webhook URL.");
        const fmt = FORMATS.find(([v]) => v === info.format)?.[1] || (info.format === "exr" ? "EXR 16bit" : info.format || "");
        const last = info.first_frame + info.frames - 1;
        const text = `AlphaPrime: Render finished · frames ${info.first_frame}–${last}` + (fmt ? ` · ${fmt}` : "") +
            (info.out_dir ? ` · saved to ${info.out_dir}` : "");
        this.sendDiscord(n.url, text).catch((e) => {
            console.warn("[AlphaPrime] Discord notification failed", e);
            this.setNote(`Discord notification failed: ${e.message}`);
        });
    }

    goMode(m) {
        if (m === "plate") this.stopPlay();  // scrub/transport are hidden there; don't play blind
        this.mode = m;
        this.tab = m === "render" && (this.result || this.pending) ? "result" : "pick";
        this.render();
    }

    /** Stepper modes: Plate=load, Subject=pick/cut, Render=output settings + render + result.
     *  syncUI shows each screen's own items only (see the list inside). */
    syncUI() {
        // info alone means a plate is loaded: this.img is only the temp proxy preview, which is gone after a
        // ComfyUI restart (seek fails) while info/picks survive in the workflow. Gating on img made a loaded
        // plate fall back to the full "Drop plate here" card over a black canvas.
        const plate = !!this.info, subject = !!this.picks.target || this.everyone(), result = !!this.result;
        const linked = this.node.inputs?.find((i) => i.name === "images")?.link != null;
        // State line: subject / render range / result, in one glance.
        const sp = this.picks.span;
        const range = sp ? `frames ${this.num(sp.in)}–${this.num(sp.out)}`
            : plate ? `frames ${this.num(0)}–${this.num(this.info.frames - 1)} (all)` : "";
        const who = this.everyone() ? "everyone"
            : this.picks.target ? (this.picks.target.box ? `target #${this.picks.target.id + 1}` : "target: clicked object")
            : "no subject yet";
        this.stateText.textContent = plate
            ? [who, range, result ? "result ready" : null, this.maskHidden ? "masks hidden (H)" : null]
                .filter(Boolean).join("  ·  ")
            : "no plate — click the plate name above, drop a file, or connect 'images'";
        // Render is always the main action and names its range; Preview stays small and optional.
        this.runBtn.label.textContent = plate ? `Render ${sp ? `${this.num(sp.in)}–${this.num(sp.out)}` : "all"}` : "Render";
        this.previewBtn.classList.remove("primary");
        this.runBtn.classList.add("primary");
        // Never show the empty/drop card once a plate is loaded (info set), whatever tab/img state:
        // changing the plate is the plate-name click (Browse) or the reload button.
        const mode = this.mode || (plate ? "subject" : "plate");
        for (const [k, b] of Object.entries(this.stepBtns || {})) {
            b.classList.toggle("on", k === mode);
            b.classList.toggle("done", (k === "plate" && plate) || (k === "subject" && subject) || (k === "render" && result));
        }
        // The Plate screen always shows its own card/bar, whatever tab is selected: it is about the plate.
        this.emptyCard.hidden = mode !== "plate";
        // Loaded plate: only a bottom bar over the image, never the full Change-plate card.
        this.emptyCard.classList.toggle("bar", plate);
        this.emptyTitle.textContent = plate ? "Change plate" : "Drop plate here";
        const hasPath = !!String(this.w.plate_path?.value || "").trim();
        this.emptyText.textContent = linked
            ? "Runs the nodes feeding 'images' and shows the plate here."
            : hasPath ? "Browse loads the picked file automatically. Load plate is only for a path typed above."
            : "Drop a video or image here, click the plate name above to Browse, or connect a video to the 'images' input.";
        this.hint.hidden = !this.emptyCard.hidden;
        this.findEl.hidden = !plate || this.tab !== "pick" || mode !== "subject";
        // Each screen shows only its own items (nothing from the other two):
        //   Plate   = plate chip + the Change plate bar
        //   Subject = Find, layer chips, scrubber + In/Out/All, Clear picks
        //   Render  = Pick/Result tabs, scrubber, QC badges, Output panel, preset, Preview, Render, New subject
        const onRender = mode === "render";
        this.tabs.hidden = !(result && onRender);
        for (const t of this.tabs.children) t.classList.toggle("on", t.dataset.k === this.tab);
        this.reloadBtn.hidden = !this.info;
        this.scrub.hidden = !this.info || mode === "plate";
        this.layers.hidden = mode !== "subject";
        this.qc.hidden = !(result && onRender);  // the QC badges describe the last result: they show with it
        this.outPanel.hidden = !onRender;
        this.presetSel.hidden = this.previewBtn.hidden = this.runBtn.hidden = !onRender;
        this.newBtn.hidden = !(result && onRender);  // once a subject has rendered
        this.clearBtn.hidden = mode !== "subject" || (!subject && !this.picks.cuts.length && !this.picks.adds.length);
        this.actions.hidden = !plate || (this.clearBtn.hidden && !onRender);  // no empty row on Plate / bare Subject
        if (onRender) this.syncOutput();
        this.previewBtn.disabled = this.runBtn.disabled = !subject;
        if (this.undoBtn) this.undoBtn.disabled = !this.undoStack?.length;
    }

    // ------------------------------------------------------------ data
    async restore() {
        // The Find box is built before the workflow's values are loaded: a reopened workflow must show (and Find
        // with) the saved prompt, not the empty box that falls back to "person".
        if (this.promptBox) this.promptBox.value = this.picks.prompt || this.picks.detect?.prompt || "";
        // The node can be re-configured while alive (undo/redo, workflow reload into the same node): nothing of the
        // previous picks' overlays, per-frame sets or playback may leak into the restored ones.
        this.stopPlay();
        this.frameSubjects = {}; this.parts = {}; this.subjects = [];
        this.hoverId = null; this.hoverMarker = null; this._layersKey = "";
        this.undoStack = [];
        this.info = this.picks.view || null;
        if (!this.info) { this.img = null; this.imgMissing = false; }
        else this.loadedSrc = this.plateSrc();  // else the chip says "ok" for a path that was never loaded
        this.syncQuality();  // reopened workflow: grey native_edges for the saved plate size
        if (this.pruneKeys()) this.w.picks.value = JSON.stringify(this.picks);  // saved keyframe leftovers (no subject / no plate), no undo step
        if (!this.info) return this.render();
        this.slider.max = this.info.frames - 1;
        // The last result comes back with the workflow (Render tab, QC badges, preview): its previews are temp files
        // that load when the Result tab opens (gone after a ComfyUI restart: the hint says so).
        this.pending = null; this._pendingOut = null;
        const saved = this.savedResult(null);
        if (saved) this.setResult(saved.info, saved.previews, false); else this.result = null;
        await this.restoreDetections();
        this.seek(this.picks.target?.frame ?? this.picks.detect?.frame ?? 0);
    }

    async restoreDetections() {
        const d = this.picks.detect;
        this.subjects = [];
        if (!d) return this.restoreParts();
        // Workflows saved before the Find cap can hold 50+ detections: cap on restore too (target survives),
        // renumber, and remap target/others ids to the new numbering.
        const savedAll = d.subjects || d.people || [];
        const capped = capDetections(savedAll, this.picks.target?.box)
            .sort((a, b) => a.box[0] - b.box[0]);
        const idMap = new Map(capped.map((p, i) => [p.id, i]));
        if (this.picks.target?.box && idMap.has(this.picks.target.id)) this.picks.target.id = idMap.get(this.picks.target.id);
        for (const o of this.picks.others || []) if (o.frame === d.frame && idMap.has(o.id)) o.id = idMap.get(o.id);
        for (const saved of capped.map((p, i) => ({ ...p, id: i }))) {  // `people`: picks saved before any-subject detection
            const p = { ...saved };  // overlays stay out of the picks JSON (pixel arrays would bloat the workflow)
            try { p.overlay = tintMask(await loadImage(viewUrl(p.mask)), COLORS[p.id % COLORS.length]); }
            catch { p.overlay = null; }  // temp files are gone after a restart: fall back to boxes
            this.subjects.push(p);
        }
        this.frameSubjects = { [d.frame]: this.subjects };
        await this.restoreParts();
    }

    /** Mask overlays of a clicked target and of cuts/adds (temp files: gone after a ComfyUI restart). */
    async restoreParts() {
        const t = this.picks.target;
        if (t && !t.box && t.mask) {
            try { this.parts[t.token] = tintMask(await loadImage(viewUrl(t.mask)), TARGET); } catch { /* gone */ }
        }
        for (const [kind, color] of [["cuts", CUT], ["adds", ADD]]) {
            for (const part of this.picks[kind]) {
                if (!part.mask) continue;
                try { this.parts[part.token] = tintMask(await loadImage(viewUrl(part.mask)), color); }
                catch { /* gone */ }
            }
        }
    }

    async seek(f) {
        if (!this.info) return this.render();
        this.frame = Math.max(0, Math.min(f, this.info.frames - 1));
        this.hoverMarker = null;  // marker indices are per-frame; a stale hover must not light another frame's marker
        this.slider.value = this.frame;
        this.updateMarkers();
        this.updateFrameLabel();
        if (this.tab === "pick") {
            const want = this.frame;
            try {
                const name = `f${String(want).padStart(5, "0")}.jpg`;
                // After a restart the browser may hold the 404 for this URL: bust it only while missing,
                // so normal scrubbing keeps the cache.
                const bust = this.imgMissing ? `&r=${Date.now()}` : "";
                const im = await loadImage(api.apiURL(`/view?filename=${name}&subfolder=${encodeURIComponent(this.info.subfolder)}&type=temp${bust}`));
                if (want === this.frame) { this.img = im; this.imgMissing = false; this.autoReloadFor = null; }
            } catch (e) {
                if (want !== this.frame) return this.render();  // stale scrub step: the current frame's seek decides
                // Temp proxies are cleared on restart. Keep any previous frame instead of going black and
                // regenerate the proxies automatically (info/picks are still valid).
                this.imgMissing = true;
                this.autoReloadPlate();
            }
        }
        this.render();
    }

    /** Span (in/out): full Render covers only this range. Stored in picks so it survives reopen. */
    setSpan(which) {
        if (!this.info) return;
        if (!which) delete this.picks.span;
        else {
            const sp = { in: 0, out: this.info.frames - 1, ...(this.picks.span || {}) };
            sp[which] = this.frame;
            if (sp.in > sp.out) [sp.in, sp.out] = [sp.out, sp.in];
            this.picks.span = sp;
        }
        this.writePicks(); this.render();
    }

    /** Record a keyframe: the frame a subject was selected or Found on (survives re-selecting on another frame). */
    noteKey(frame) {
        const keys = new Set(this.picks.keys || []);
        keys.add(frame);
        this.picks.keys = [...keys].sort((a, b) => a - b);
        this.dropFound(frame);  // selected now: no longer a tentative Find-only frame
    }

    /** Model: a layer = one subject (the target); its keyframes (`keys`) = the frames the user selected it on. A Find on
     *  another frame only leaves a tentative marker (`finds`, hollow) that goes away with its detections. */
    noteFind(frame) {
        if ((this.picks.keys || []).includes(frame)) return;
        const finds = new Set(this.picks.finds || []);
        finds.add(frame);
        this.picks.finds = [...finds].sort((a, b) => a - b);
    }

    removeKey(frame) {
        if (this.picks.keys) {
            this.picks.keys = this.picks.keys.filter((f) => f !== frame);
            if (!this.picks.keys.length) delete this.picks.keys;
        }
        this.dropFound(frame);
        this.writePicks(); this.render();
    }

    dropFound(frame) {
        if (!this.picks.finds) return;
        this.picks.finds = this.picks.finds.filter((f) => f !== frame);
        if (!this.picks.finds.length) delete this.picks.finds;
    }

    /** Drop keyframe leftovers from the saved picks: with no subject (no target) there are no keyframes, and keys outside
     *  the loaded plate belong to something else. Returns true when picks changed (the caller writes them). */
    pruneKeys() {
        let changed = false;
        const last = this.info ? this.info.frames - 1 : -1;
        for (const name of ["keys", "finds"]) {
            const keys = this.picks[name];
            if (keys === undefined) continue;
            const kept = this.picks.target && Array.isArray(keys) ? keys.filter((f) => Number.isInteger(f) && f >= 0 && f <= last) : [];
            if (kept.length) { if (kept.length === keys.length) continue; this.picks[name] = kept; }
            else delete this.picks[name];
            changed = true;
        }
        return changed;
    }

    /** The keyframes the scrubber shows: selected frames (incl. the target's own) and tentative Find-only frames.
     *  No subject yet = no keyframes: a Find alone (or a saved leftover) shows nothing until a target is selected. */
    keyframeSets() {
        const t = this.picks.target;
        const keys = new Set(t ? [...(this.picks.keys || []), ...(t.frame != null ? [t.frame] : [])] : []);
        const finds = new Set(t ? (this.picks.finds || []).filter((f) => !keys.has(f)) : []);
        return { keys, finds };
    }

    /** Jump to the previous (-1) / next (+1) keyframe or Find marker from the current frame ([ and ] on the viewer). */
    jumpKey(dir) {
        if (!this.info) return;
        const { keys, finds } = this.keyframeSets();
        const all = [...keys, ...finds].filter((f) => f >= 0 && f < this.info.frames).sort((a, b) => a - b);
        const to = dir > 0 ? all.find((f) => f > this.frame) : [...all].reverse().find((f) => f < this.frame);
        if (to != null) this.seek(to);
    }

    /** Scrub markers: span range, selection/Find keyframes (green, target ringed), cut/add frames (orange), failed/warning frames (red). */
    updateMarkers() {
        if (!this.markers || !this.info) return;
        const total = Math.max(1, this.info.frames - 1), kids = [];
        const sp = this.picks.span;
        if (sp) {
            const d = el("i", "sm-span");
            d.style.left = `${(sp.in / total) * 100}%`;
            d.style.width = `${Math.max(0.5, ((sp.out - sp.in) / total) * 100)}%`;
            d.title = `Render span: frames ${this.num(sp.in)}-${this.num(sp.out)}`;
            kids.push(d);
        }
        for (const kind of ["cuts", "adds"]) (this.picks[kind] || []).forEach((c, i) => {
            const d = el("i", c.warning ? "bad pick" : "pick");
            d.style.left = `${(c.frame / total) * 100}%`;
            d.title = `${kind === "cuts" ? "Cut" : "Add"} on frame ${this.num(c.frame)}${c.warning ? `: ${c.warning}` : ""} — click to delete`;
            d.onclick = (e) => { e.stopPropagation(); this.removePart(kind, i); };
            kids.push(d);
        });
        // Keyframes: every frame a subject was selected or Found on (dots under the scrubber); the current target's
        // frame is the ringed one. Click = jump there.
        const tf = this.picks.target?.frame;
        const { keys, finds } = this.keyframeSets();
        for (const f of [...keys, ...finds].filter((k) => k >= 0 && k <= this.info.frames - 1).sort((a, b) => a - b)) {
            const isT = f === tf, isF = finds.has(f);
            const d = el("i", isT ? "key tgt" : isF ? "key found" : "key");
            d.style.left = `${(f / total) * 100}%`;
            d.title = `${isT ? "Target selected" : isF ? "Found here (not selected)" : "Keyframe"} on frame ${this.num(f)} — click to jump`;
            d.onclick = (e) => { e.stopPropagation(); this.seek(f); };
            if (!isT) {  // convenience: right-click removes a keyframe / Find marker (the target's own frame stays; Ctrl+Z undoes)
                d.title += " / right-click: remove";
                d.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); this.removeKey(f); };
            }
            kids.push(d);
        }
        for (const f of this.picks.failedFrames || []) {
            const d = el("i", "bad"); d.style.left = `${(f / total) * 100}%`;
            d.title = `failed on frame ${this.num(f)}`; kids.push(d);
        }
        this.markers.replaceChildren(...kids);
    }

    /** The detections drawn on this frame, and the frame they were detected on (`at`): this frame's own set, else
     *  the nearest stored one (boxes and ids only mean something on their own frame). {subs: null} when hidden. */
    shownSubjects() {
        if (this.maskHidden) return { subs: null, at: this.frame };
        const d = this.picks.detect;
        const own = this.frameSubjects?.[this.frame] || (d && d.frame === this.frame ? this.subjects : null);
        if (own) return { subs: own, at: this.frame };
        const keys = Object.keys(this.frameSubjects || {}).map(Number).filter((f) => this.frameSubjects[f]?.length);
        if (!keys.length) return { subs: null, at: this.frame };
        const at = keys.sort((a, b) => Math.abs(a - this.frame) - Math.abs(b - this.frame))[0];
        return { subs: this.frameSubjects[at], at };
    }

    /** Hover preview: highlight the detection under the cursor before clicking it. */
    hoverAt(e) {
        const r = this.imageRect(), b = this.canvas.getBoundingClientRect();
        const kx = b.width / (this.canvas.clientWidth || 1), ky = b.height / (this.canvas.clientHeight || 1);
        const x = ((e.clientX - b.left) / kx - r.x) / r.w, y = ((e.clientY - b.top) / ky - r.y) / r.h;
        const subs = this.shownSubjects().subs || [];  // the same set render() draws (hidden masks: nothing to hover)
        // Outside the plate there is nothing to hover (and x >= 1 would wrap into the next row of a mask's pixels).
        const inside = x >= 0 && x < 1 && y >= 0 && y < 1;
        const hit = !inside ? null : subs.find((p) => p.overlay
            ? p.overlay.hit[Math.floor(y * p.overlay.h) * p.overlay.w + Math.floor(x * p.overlay.w)] === 1
            : Math.abs(x - p.box[0]) < p.box[2] / 2 && Math.abs(y - p.box[1]) < p.box[3] / 2);
        const id = hit && !this.layerHidden.has(keyOf(hit)) ? hit.id : null;
        const mk = inside ? this.markerAt(x, y) : null;
        const mkKey = mk ? `${mk.kind}:${mk.i}` : null;
        this.canvas.style.cursor = mk ? "pointer" : "";
        if (id !== this.hoverId || mkKey !== this.hoverMarker) {
            this.hoverId = id; this.hoverMarker = mkKey; this.render();
        }
    }

    /** Space over the plate: play/pause at the node's fps (stops at either end of the play range).
     *  Seeks one frame at a time and waits for its JPEG, so scrubbing stays smooth with no request flood. */
    syncTransport() {
        for (const [dir, b] of Object.entries(this.playBtns || {}))
            if (dir === "-1" || dir === "1")
                b.classList.toggle("on", !!this.playTimer && this.playDir === Number(dir));
        const toggle = this.playBtns?.[1];
        if (toggle) {
            const playing = !!this.playTimer && this.playDir === 1;
            toggle.textContent = playing ? "\u23F8" : "\u25B6";
            toggle.title = playing ? "Pause (K / Space)" : "Play (L / Space)";
        }
    }
    stopPlay() {
        if (this.playTimer) clearTimeout(this.playTimer);
        this.playTimer = null; this.playDir = 0; this.syncTransport();
    }
    togglePlay() { this.playTimer ? this.stopPlay() : this.play(1); }
    /** Frame range playback covers: the rendered range on the Result tab (previews only exist there),
     *  the whole plate on the Pick tab. Indices into the plate, clamped to it. */
    playRange() {
        const last = this.info.frames - 1;
        if (this.tab !== "result" || !this.result?.info) return [0, last];
        const first = this.result.info.first_frame - (this.info.first_frame ?? 1);
        return [Math.max(0, first), Math.min(last, first + this.result.info.frames - 1)];
    }
    /** Play (dir=1) / reverse play (dir=-1) at the node's fps, on either tab; stops at either end of the
     *  play range. Pressing play while parked at the end (the state a finished Render leaves behind)
     *  restarts from the other end instead of doing nothing.
     *  A seek can stay in flight across a stop/restart: chains are generation-tagged so a restarted chain never
     *  runs alongside the old one (two chains doubled the frame rate). */
    play(dir) {
        this.stopPlay();
        if (!this.info) return;
        if (this.tab === "result" && !this.result?.previews?.length) return;  // nothing rendered to play yet
        const [lo, hi] = this.playRange();
        if (hi <= lo) return;
        if (dir > 0 && this.frame >= hi) this.seek(lo);
        if (dir < 0 && this.frame <= lo) this.seek(hi);
        this.playDir = dir;
        const gen = (this.playGen = (this.playGen || 0) + 1);
        const fps = Math.max(1, Number(this.w.fps?.value) || 24);
        const step = async () => {
            if (!this.playTimer || this.playGen !== gen) return;  // stopped (or restarted) while a seek was pending
            const next = this.frame + dir;
            if (next < lo || next > hi) { this.stopPlay(); return; }
            await this.seek(next);
            if (this.playTimer && this.playGen === gen) this.playTimer = setTimeout(step, 1000 / fps);
        };
        this.playTimer = setTimeout(step, 1000 / fps);
        this.syncTransport();
    }

    /** The detect prompt as typed, normalised ("dog,  person" -> "dog, person"); "person" when empty. */
    promptText() {
        const terms = this.promptBox.value.split(",").map((t) => t.trim()).filter(Boolean);
        return terms.length ? terms.join(", ") : "person";
    }

    /** SAM3 text detections on one frame, one pass per comma-separated term (masks as overlays). Does not touch picks. */
    async detectOn(frame, prompt) {
        const found = [];
        const thr = Number(this.w.sam3_threshold?.value);  // the Advanced slider steers detection too
        for (const term of prompt.split(",").map((t) => t.trim()).filter(Boolean)) {
            const token = Math.random().toString(36).slice(2, 10);
            const out = await this.helper((images) => ({
                f: { class_type: "AlphaPrime_Frame", inputs: { images, index: frame } },
                m: { class_type: "LoadSAM3Model", inputs: { precision: "auto" } },
                g: { class_type: "SAM3Grounding", inputs: { sam3_model_config: ["m", 0], image: ["f", 0],
                                                           confidence_threshold: Number.isFinite(thr) && thr >= 0 ? thr : 0.3,
                                                           text_prompt: term, max_detections: MAX_DETECTIONS } },
                r: { class_type: "AlphaPrime_DetectReport", inputs: { masks: ["g", 0], frame, token } },
            }), "r", "alphaprime_detect");
            found.push(...(out.subjects || out.people || []).map((p) => ({ ...p, label: term })));
        }
        // SAM3 often returns the same subject twice (full body + upper body): keep the bigger one, or a click
        // can lock onto a part-sized box and the matte looks far smaller than the person.
        const kept = [];
        for (const p of found.sort((a, b) => b.area - a.area)) {
            if (!kept.some((q) => boxIou(p.box, q.box) > 0.5)) kept.push(p);
        }
        // Cap the combined multi-term result too (each term alone is already capped at the SAM3 node).
        const keepBox = this.picks.target?.box && this.picks.target.frame === frame ? this.picks.target.box : null;
        const subjects = capDetections(kept, keepBox).sort((a, b) => a.box[0] - b.box[0]).map((p, i) => ({ ...p, id: i }));
        for (const p of subjects) p.overlay = tintMask(await loadImage(viewUrl(p.mask)), COLORS[p.id % COLORS.length]);
        return subjects;
    }

    /** quiet: auto-detect on a click (no alert when nothing is found). */
    async detect(quiet = false, multi = false) {
        if (this.busy) return;
        this.busy = true;
        try { return await this.detectInner(quiet, multi); } finally { this.busy = false; }
    }
    async detectInner(quiet = false, multi = false) {
        if (noSam3()) { alert(`${TITLE}: ${SAM3_MISSING}`); return; }
        this.detectBtn.disabled = true;
        this.detectBtn.label.textContent = "Finding…";
        try {
            if (!this.info) await this.loadPlate();
            if (!this.info) return;
            const prompt = this.promptText();
            // keep typed prompt as-is
            // Multi-frame detect: start / current / end, merged, so people entering later are found too.
            const total = this.info.frames || 1;
            const frames = multi ? [...new Set([0, this.frame, total - 1])] : [this.frame];
            this.frameSubjects = this.frameSubjects || {};  // keep other frames' sets: scrubbing must not blank them
            let subjects = [];
            for (const fr of frames) {
                const found = await this.detectOn(fr, prompt);
                this.frameSubjects[fr] = found;
                if (fr === this.frame) subjects = found;
            }
            if (!subjects.length) {
                this.picks.failedFrames = [...new Set([...(this.picks.failedFrames || []), this.frame])];
                this.writePicks(); this.updateMarkers();
                if (!quiet) alert(`${TITLE}: no "${prompt}" found on this frame. Try another word or frame.`);
                return;
            }
            // A re-Find must not wipe the pick: the target and the exclusions carry over, matched to the new
            // detections by box overlap (ids are renumbered on every Find).
            this.picks = { ...this.keepPicks(subjects), view: this.info, prompt,
                           detect: { frame: this.frame, prompt, subjects: subjects.map(({ overlay, ...p }) => p) } };
            // The target re-matched on this frame = a keyframe of it; any other Find is only tentative (hollow marker).
            if (this.picks.target?.frame === this.frame) this.noteKey(this.frame); else this.noteFind(this.frame);
            this.subjects = subjects;
            this.writePicks();
            this.tab = "pick";
            this.render();
        } catch (e) {
            alert(`${TITLE}: detection failed\n${e.message}`);
        } finally {
            this.detectBtn.disabled = false;
            this.detectBtn.label.textContent = "Find";
        }
    }

    /** Old target/others mapped onto the fresh detections (IoU on the boxes; ids are renumbered every Find),
     *  so a re-Find keeps the pick. Unmatched boxes stay as they are: a box track needs no detection. */
    keepPicks(subjects) {
        const old = this.picks;
        const best = (box) => {
            let m = null, mi = 0.25;
            for (const p of subjects) {
                const v = boxIou(box, p.box);
                if (v > mi) { m = p; mi = v; }
            }
            return m;
        };
        const t = old.target;
        const tm = t?.box && t.frame === this.frame ? best(t.box) : null;
        const target = tm ? { id: tm.id, frame: this.frame, box: tm.box } : (t || null);
        const others = [];
        for (const o of old.others || []) {
            if (o.box && o.frame === this.frame) {
                const m = best(o.box);
                if (m === tm) continue;  // the target itself is never an exclusion
                if (m) { others.push({ id: m.id, frame: this.frame, box: m.box }); continue; }
            }
            others.push(o);
        }
        return { cuts: old.cuts, adds: old.adds, others, target, plate: old.plate, stale: old.stale, layerNames: old.layerNames,
                 span: old.span, lastOut: old.lastOut, lastResult: old.lastResult, keys: old.keys, finds: old.finds, failedFrames: (old.failedFrames || []).filter((f) => f !== this.frame) };
    }

    /** Detections on `frame` (pick-frame prompt) plus which one is the target (nearest to the target box). */
    async subjectsOn(frame) {
        this.frameSubjects = this.frameSubjects || {};
        if (frame === this.picks.detect?.frame && this.subjects.length) this.frameSubjects[frame] = this.subjects;
        if (!this.frameSubjects[frame]) this.frameSubjects[frame] = await this.detectOn(frame, this.picks.detect?.prompt || "person");
        const subjects = this.frameSubjects[frame];
        const t = this.picks.target;
        let target = null;
        if (t && !t.box) {  // clicked target (no detection): its own mask, only on its frame
            target = frame === t.frame && this.parts[t.token] ? { overlay: this.parts[t.token] } : null;
        } else if (t) {
            if (frame === t.frame) target = subjects.find((p) => p.id === t.id) || null;
            if (!target) {
                const cost = (p) => Math.hypot(p.box[0] - t.box[0], p.box[1] - t.box[1]) + Math.abs(p.box[3] - t.box[3]);
                target = [...subjects].sort((a, b) => cost(a) - cost(b))[0] || null;
            }
        }
        return { subjects, target };
    }

    /** SAM3 point segmentation of one click on one frame (single-frame mask preview). Resolves {mask}. */
    segmentPoint(frame, x, y, neg, token) {
        if (noSam3()) return Promise.reject(new Error(SAM3_MISSING));
        const n = {
            f: { class_type: "AlphaPrime_Frame", inputs: { images: null, index: frame } },
            m: { class_type: "LoadSAM3Model", inputs: { precision: "auto" } },
            p1: { class_type: "SAM3CreatePoint", inputs: { x, y, is_foreground: true } },
            c: { class_type: "SAM3CombinePoints", inputs: { point_1: ["p1", 0] } },
            s: { class_type: "SAM3Segmentation", inputs: { sam3_model_config: ["m", 0], image: ["f", 0], positive_points: ["c", 0] } },
            r: { class_type: "AlphaPrime_PartReport", inputs: { mask: ["s", 0], token } },
        };
        if (neg.length) {
            const negInputs = {};
            neg.forEach(([nx, ny], i) => {
                n[`n${i}`] = { class_type: "SAM3CreatePoint", inputs: { x: nx, y: ny, is_foreground: false } };
                negInputs[`point_${i + 1}`] = [`n${i}`, 0];
            });
            n.cn = { class_type: "SAM3CombinePoints", inputs: negInputs };
            n.s.inputs.negative_points = ["cn", 0];
        }
        return this.helper((images) => {
            n.f.inputs.images = images;
            return n;
        }, "r", "alphaprime_part");
    }

    async addPart(kind, x, y) {
        const token = Math.random().toString(36).slice(2, 10);
        const part = { frame: this.frame, x, y, token, points: [[x, y]], neg: [] };
        this.picks[kind].push(part);
        this.writePicks();
        this.render();
        try {
            // Auto negative points so one click gives a PART, never a whole subject:
            //  add -> "not the neighbours" (centres of other detections near the click)
            //  cut -> "not the subject" (centre of the target)
            const { subjects, target } = await this.subjectsOn(part.frame);
            const near = (p) => {
                const [cx, cy, w, h] = p.box;
                return Math.abs(x - cx) < w / 2 + 0.05 && Math.abs(y - cy) < h / 2 + 0.05;
            };
            // Shift-add ON a detection means "merge that detection into the matte": never put a negative
            // point inside it, or SAM3 is told to exclude the very thing being added.
            const clicked = (p) => p.overlay
                ? p.overlay.hit[Math.floor(y * p.overlay.h) * p.overlay.w + Math.floor(x * p.overlay.w)] === 1
                : Math.abs(x - p.box[0]) < p.box[2] / 2 && Math.abs(y - p.box[1]) < p.box[3] / 2;
            const negSubjects = kind === "adds" ? subjects.filter((p) => p !== target && near(p) && !clicked(p))
                                                : (target ? [target] : []);
            part.neg = negSubjects.map((p) => interiorPoint(p.overlay, x, y)).filter(Boolean);

            const out = await this.segmentPoint(part.frame, x, y, part.neg, token);
            part.mask = out.mask;
            const ov = tintMask(await loadImage(viewUrl(out.mask)), kind === "cuts" ? CUT : ADD);
            this.parts[token] = ov;
            // An add merges what it covers into the matte; a cut must not swallow the subject.
            if (kind === "adds") {
                // A detection the add mostly covers is now part of the one matte: record it (display merges
                // it, no separate box/overlay) and drop it from the exclusions, or the render would track
                // it as an "other" and subtract/paint out the added range.
                part.mergedIds = subjects.filter((p) => p !== target && coverage(ov, p.overlay) > 0.4).map((p) => p.id);
                const merged = new Set(part.mergedIds);
                this.picks.others = (this.picks.others || []).filter((o) => !(o.frame === part.frame && merged.has(o.id)));
                part.warning = null;
            } else {
                const bad = target && coverage(ov, target.overlay) > 0.4 ? target : null;
                part.warning = bad ? "This cut grabbed the subject. Ctrl-click it to remove, then click right on the part to cut." : null;
            }
            this.writePicks();
            this.render();
        } catch (e) {
            console.warn("[AlphaPrime] part preview failed", e);
            part.warning = `Part preview failed: ${e.message}`;
            this.writePicks();
            this.render();
        }
    }

    async queue(preview) {
        if (this.everyone()) { this.picks.frame = this.frame; this.writePicks(); }  // plain LTX preview starts here
        else if (!this.picks.target) { alert(`${TITLE}: click the subject to matte (anything in the plate, or a match after Find).`); return; }
        else if (this.picks.target && this.loadedSrc != null && this.plateSrc() !== this.loadedSrc) {
            this.picks.stale = true;  // the plate path changed after the pick and was never reloaded
        }
        if (this.picks.stale && !confirm("The plate changed after you picked the subject. Run anyway?")) return;
        this.mode = "render";
        if (!preview && readNotify().sound) audioCtx();  // the Render click is the user gesture that lets the chime play later
        const r = this.w.render;
        r.value = preview ? "preview chunk" : "full shot";
        this._run = { preview: !!preview };  // lets a cached run (no report) show the matching saved result
        try {
            await app.queuePrompt(0, 1);
            // queuePrompt can return before the graph is serialized (when the frontend is still sending an earlier
            // prompt): wait until it is done, or the reset below would turn a preview into a full shot.
            for (let i = 0; i < 100 && app.processingQueue; i++) await new Promise((res) => setTimeout(res, 100));
        } finally { r.value = "full shot"; }
    }

    // ------------------------------------------------------------ interaction
    /** Physical screen pixels per widget CSS pixel: graph zoom (CSS transform) x display scaling. */
    screenScale() {
        const k = this.canvas.getBoundingClientRect().width / (this.canvas.clientWidth || 1);
        return (k || 1) * (window.devicePixelRatio || 1);
    }

    imageRect() {
        const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
        const iw = this.info?.width || 16, ih = this.info?.height || 9;
        // Never show the plate bigger than its real size on screen (1 plate pixel = at most 1 screen pixel), however
        // large the node or the graph zoom: blown-up frames invite pixel peeping on proxies. Judge edges in comp.
        const s = Math.min(cw / iw, ch / ih, this.info ? 1 / this.screenScale() : Infinity);
        const w = iw * s, h = ih * s;
        return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
    }

    onPointer(e) {
        const r = this.imageRect();
        const b = this.canvas.getBoundingClientRect();
        // The graph canvas zooms DOM widgets with a CSS transform: the on-screen rect is scaled, clientWidth/imageRect
        // are not. Convert the screen offset back to unscaled widget pixels first, or clicks land off at any zoom != 100%.
        const kx = b.width / (this.canvas.clientWidth || 1), ky = b.height / (this.canvas.clientHeight || 1);
        const x = ((e.clientX - b.left) / kx - r.x) / r.w, y = ((e.clientY - b.top) / ky - r.y) / r.h;
        if (this.tab === "result") { this.wipe = Math.max(0, Math.min(1, x)); this.render(); return; }
        if (x < 0 || x > 1 || y < 0 || y > 1 || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        if (e.ctrlKey || e.metaKey) return this.removeNearest(x, y);
        const mk = this.markerAt(x, y);  // plain click on a +/x marker deletes just that add/cut
        if (mk && !e.altKey && !e.shiftKey) return this.removePart(mk.kind, mk.i);
        if (e.altKey) return this.addPart("cuts", x, y);
        if (e.shiftKey) return this.addPart("adds", x, y);
        this.pickSubject(x, y);
    }

    async pickSubject(x, y) {
        if (!this.info) return;
        let d = this.picks.detect;
        if (!d || d.frame !== this.frame) {
            // First click on this frame: detect (box prompt, "person" by default) so the click can land on a detection
            // and everything else detected gets excluded, also when the clicked thing is not a detection.
            await this.detect(true);
            d = this.picks.detect;
            if (!d || d.frame !== this.frame) return this.pickPoint(x, y);
        }
        // The detections under the click: a pixel-accurate mask hit beats the looser box test, then the centre
        // nearest the click (front-most when two people overlap; dedupe already removed the part-sized
        // duplicate boxes that used to win by smallest area).
        const hits = this.subjects.filter((p) => {
            if (p.overlay) {
                const o = p.overlay;
                return o.hit[Math.floor(y * o.h) * o.w + Math.floor(x * o.w)] === 1;
            }
            const [cx, cy, w, h] = p.box;
            return Math.abs(x - cx) < w / 2 && Math.abs(y - cy) < h / 2;
        }).sort((a, b) => (Number(!!b.overlay) - Number(!!a.overlay))
                         || (Math.hypot(a.box[0] - x, a.box[1] - y) - Math.hypot(b.box[0] - x, b.box[1] - y)));
        if (!hits.length) return this.pickPoint(x, y);
        return this.selectSubject(hits[0], this.subjects);
    }

    /** t (a detection on this frame) becomes the target; every other detection on the frame is excluded.
     *  Not only the ones near the target: subjects move (a dog that starts far away can run alongside the
     *  target later, and then LTX would keep it as attached). Each exclusion costs a SAM3 track, so keep
     *  the nearest MAX_OTHERS. */
    selectSubject(t, subs, frame = this.frame) {
        // frame: where `subs` were detected. A chip shown from the nearest stored set must prompt SAM3 on THAT frame
        // (its boxes are only valid there); the scrubber may be elsewhere.
        this.picks.target = { id: t.id, frame, box: t.box };
        this.noteKey(frame);
        this.picks.plate = this.info?.fingerprint;
        delete this.picks.stale;
        const [tx, ty] = t.box;
        const dist = (p) => Math.hypot(p.box[0] - tx, p.box[1] - ty);
        const mergedHere = new Set((this.picks.adds || []).filter((a) => a.frame === frame).flatMap((a) => a.mergedIds || []));
        this.picks.others = subs.filter((p) => p.id !== t.id && !mergedHere.has(p.id)).sort((a, b) => dist(a) - dist(b)).slice(0, MAX_OTHERS)
            .map((p) => ({ id: p.id, frame, box: p.box }));
        this.writePicks();
        this.render();
    }

    /** Roto layer list: one chip per detection on this frame -- its name, click = matte that subject, the
     *  eye hides its mask/box without touching the pick. */
    layerName(p) {
        return this.picks.layerNames?.[keyOf(p)] || (p.label ? `${p.id + 1} ${p.label}` : `#${p.id + 1}`);
    }

    /** Delete one detection layer (the chip's ×): it leaves this frame's detection set and, on the
     *  Find frame, the saved set too, so a reopened workflow does not resurrect it. Ids of the
     *  survivors are kept (target/others/mergedIds reference them; restore renumbers + remaps).
     *  Deleting the target layer clears the pick with it -- its cuts/adds/exclusions refine that
     *  subject and mean nothing without it. Undo (Ctrl+Z) restores via writePicks. */
    deleteLayer(p, at) {
        const k = keyOf(p);
        // Is this chip the target? Decide BEFORE dropping it, with the same rule the viewer uses to light the chip. Off the
        // pick frame the chip comes from the nearest stored set, so `t.frame === at` alone missed it: the target (and every
        // keyframe marker) survived the delete of the very roto the user was looking at (root cause of the repeat bug).
        const t0 = this.picks.target;
        const shown = this.shownSubjects().subs;
        const isTarget = !!t0?.box && (shown?.some((q) => keyOf(q) === k) ? targetIdFor(t0, shown, this.frame) === p.id
                                                                         : t0.frame === at && t0.id === p.id);
        const drop = (arr) => (arr || []).filter((q) => keyOf(q) !== k);
        if (this.frameSubjects?.[at]) this.frameSubjects[at] = drop(this.frameSubjects[at]);
        const d = this.picks.detect;
        if (d && at === d.frame) {
            this.subjects = drop(this.subjects);
            if (d.subjects) d.subjects = drop(d.subjects);
            if (d.people) d.people = drop(d.people);
        }
        this.layerHidden.delete(k);
        if (this.picks.layerNames) delete this.picks.layerNames[k];
        if (this.hoverId === p.id) this.hoverId = null;
        if (isTarget) {
            delete this.picks.target;
            this.picks.cuts = []; this.picks.adds = []; this.picks.others = [];
            this.parts = {};
        } else {
            this.picks.others = (this.picks.others || []).filter((o) => !(o.frame === at && o.id === p.id));
            for (const a of this.picks.adds || [])
                if (a.frame === at && a.mergedIds) a.mergedIds = a.mergedIds.filter((id) => id !== p.id);
        }
        // Keyframe markers follow the layer: deleting the target clears the whole pick (target, cuts, adds,
        // exclusions), so every keyframe marker goes with it -- a later pick must not resurrect old markers.
        // Deleting another layer (a false detection) never touches the selected keyframes; it only drops this frame's
        // tentative Find marker once no detections are left on it.
        if (!this.picks.target) { delete this.picks.keys; delete this.picks.finds; }
        else if (!(this.frameSubjects?.[at]?.length || (d?.frame === at && this.subjects.length))) this.dropFound(at);
        this._layersKey = "";  // force the chip list to rebuild even if the key happens to match
        this.writePicks(); this.render();
    }

    /** Bulk delete: every detection on this frame except the target (the false hits after a Find). Same rules as deleteLayer
     *  for a non-target layer, done in one undo step. The selected keyframes are never touched. */
    deleteOthers(subs, tid, at) {
        const gone = new Set((subs || []).filter((p) => p.id !== tid).map(keyOf));
        if (!gone.size) return;
        const ids = new Set(subs.filter((p) => gone.has(keyOf(p))).map((p) => p.id));
        const drop = (arr) => (arr || []).filter((q) => !gone.has(keyOf(q)));
        if (this.frameSubjects?.[at]) this.frameSubjects[at] = drop(this.frameSubjects[at]);
        const d = this.picks.detect;
        if (d && at === d.frame) {
            this.subjects = drop(this.subjects);
            if (d.subjects) d.subjects = drop(d.subjects);
            if (d.people) d.people = drop(d.people);
        }
        for (const k of gone) {
            this.layerHidden.delete(k);
            if (this.picks.layerNames) delete this.picks.layerNames[k];
        }
        this.hoverId = null;
        this.picks.others = (this.picks.others || []).filter((o) => !(o.frame === at && ids.has(o.id)));
        for (const a of this.picks.adds || [])
            if (a.frame === at && a.mergedIds) a.mergedIds = a.mergedIds.filter((id) => !ids.has(id));
        if (!(this.frameSubjects?.[at]?.length || (d?.frame === at && this.subjects.length))) this.dropFound(at);
        this._layersKey = "";
        this.writePicks(); this.render();
    }

    updateLayers(subs, tid, at = this.frame) {
        const box = this.layers;
        if (!box) return;
        if (!subs || !subs.length) { box.hidden = true; box.replaceChildren(); this._layersKey = ""; return; }
        const key = `${this.frame}@${at}|${subs.map(keyOf).join(",")}|${tid}|${[...this.layerHidden].sort().join(",")}|${subs.map((p) => this.layerName(p)).join(",")}`;
        if (key === this._layersKey) return;
        this._layersKey = key;
        // syncUI owns visibility by mode; this unhide must not override it (chips leaked onto the Plate/Render screens)
        const mode = this.mode || (this.info ? "subject" : "plate");
        box.hidden = mode !== "subject";
        const shown = subs.slice(0, MAX_DETECTIONS);
        if (tid != null && !shown.some((p) => p.id === tid)) {
            const t = subs.find((p) => p.id === tid);
            if (t) shown[shown.length - 1] = t;  // the selected layer's chip is never capped away
        }
        const chips = shown.map((p) => {
            const c = el("span", `sm-layer${p.id === tid ? " on" : ""}`);
            const dot = el("span", "sm-dot");
            dot.style.background = p.id === tid ? TARGET : COLORS[p.id % COLORS.length];
            c.append(dot, el("span", null, this.layerName(p)));
            c.title = "Click: matte this subject / Double-click: rename layer / ×: delete layer";
            const k = keyOf(p);
            const off = this.layerHidden.has(k);
            const eye = el("button");
            eye.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${off ? ICON.eyeOff : ICON.eye}</svg>`;
            eye.title = off ? "Show this subject" : "Hide this subject";
            eye.onclick = (e) => {
                e.stopPropagation();
                this.layerHidden.has(k) ? this.layerHidden.delete(k) : this.layerHidden.add(k);
                this.render();
            };
            const exp = el("button", null, "⤓");
            exp.title = "Export only this layer (renders it into its own folder)";
            exp.onclick = (e) => {
                e.stopPropagation();
                this.selectSubject(p, subs, at);
                const name = this.layerName(p).replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || `layer_${p.id + 1}`;
                if (this.w.filename_prefix) {
                    this.w.filename_prefix.value = siblingPrefix(this.w.filename_prefix.value, name);
                    if (this.outBox) this.outBox.value = this.w.filename_prefix.value;
                    this.syncOutput();
                }
                this.queue(false);
            };
            const del = el("button", "sm-del", "×");
            del.type = "button";
            del.title = "Delete this layer (Ctrl+Z undoes)";
            del.setAttribute("aria-label", `Delete layer ${this.layerName(p)}`);
            del.onclick = (e) => { e.stopPropagation(); this.deleteLayer(p, at); };
            del.ondblclick = (e) => e.stopPropagation();  // a double-click on × must not open rename
            c.append(eye, exp, del);
            c.onmouseenter = () => { this.hoverId = p.id; this.render(); };
            c.onmouseleave = () => { this.hoverId = null; this.render(); };
            c.onclick = () => this.selectSubject(p, subs, at);
            c.ondblclick = (e) => {
                e.stopPropagation();
                const name = prompt("Layer name", this.layerName(p));
                if (name == null) return;
                this.picks.layerNames = { ...(this.picks.layerNames || {}), [keyOf(p)]: name.trim() };
                if (!name.trim()) delete this.picks.layerNames[keyOf(p)];
                this.writePicks(); this.render();
            };
            return c;
        });
        if (tid != null && subs.some((p) => p.id !== tid)) {  // a target is chosen: the rest on this frame can go in one click
            const clr = el("span", "sm-layer", "Remove others");
            clr.title = "Delete every other detection on this frame (false hits). The target and its keyframes stay. Ctrl+Z undoes";
            clr.onclick = () => this.deleteOthers(subs, tid, at);
            chips.push(clr);
        }
        if (subs.length > shown.length) {
            const more = el("span", "sm-layer", `+${subs.length - shown.length} more (Find capped at ${MAX_DETECTIONS})`);
            more.title = "Only the largest detections are shown; refine the Find word to narrow them";
            chips.push(more);
        }
        box.replaceChildren(...chips);
    }

    /** Click anywhere that is not a detection: SAM3 segments that point and it becomes the target. */
    async pickPoint(x, y) {
        const token = Math.random().toString(36).slice(2, 10);
        const t = { frame: this.frame, x, y, points: [[x, y]], neg: [], token };
        this.picks.target = t;
        this.noteKey(this.frame);
        this.picks.plate = this.info?.fingerprint;
        delete this.picks.stale;
        // Detections on this frame are other subjects: exclude them (nearest first), as for a detected target.
        const d = this.picks.detect;
        const dist = (p) => Math.hypot(p.box[0] - x, p.box[1] - y);
        this.picks.others = d && d.frame === this.frame
            ? this.subjects.slice().sort((a, b) => dist(a) - dist(b)).slice(0, MAX_OTHERS)
                .map((p) => ({ id: p.id, frame: d.frame, box: p.box }))
            : [];
        this.writePicks();
        this.render();
        try {
            const out = await this.segmentPoint(t.frame, x, y, [], token);
            t.mask = out.mask;
            this.parts[token] = tintMask(await loadImage(viewUrl(out.mask)), TARGET);
            // A detection the clicked object mostly covers is part of it (a person standing on the clicked rug): keep it.
            const ov = this.parts[token];
            const inside = new Set(this.subjects.filter((p) => coverage(ov, p.overlay) > 0.6).map((p) => p.id));
            this.picks.others = this.picks.others.filter((o) => !inside.has(o.id));
        } catch (e) {
            console.warn("[AlphaPrime] target preview failed", e);
            if (noSam3()) alert(`${TITLE}: ${SAM3_MISSING}`);
        }
        this.writePicks();
        this.render();
    }

    /** The add/cut marker under (x, y) on this frame, within a 11px click radius, else null. */
    markerAt(x, y) {
        const r = this.imageRect();
        let best = null;
        for (const kind of ["cuts", "adds"]) {
            (this.picks[kind] || []).forEach((p, i) => {
                if (p.frame !== this.frame) return;
                const dist = Math.hypot((p.x - x) * r.w, (p.y - y) * r.h);
                if (dist <= 11 && (!best || dist < best.dist)) best = { kind, i, dist };
            });
        }
        return best;
    }

    /** Delete one add/cut. A deleted add's merged detections go back to `others` (excluded),
     *  or LTX would keep them as attached to the target. Undo (Ctrl+Z) restores via writePicks. */
    removePart(kind, i) {
        const [gone] = (this.picks[kind] || []).splice(i, 1);
        if (!gone) return;
        if (gone.token) delete this.parts[gone.token];
        if (kind === "adds" && gone.mergedIds?.length && this.picks.target) {
            const subs = this.frameSubjects?.[gone.frame] || (this.picks.detect?.frame === gone.frame ? this.subjects : []);
            for (const id of gone.mergedIds) {
                const p = subs.find((q) => q.id === id);
                if (p && id !== this.picks.target.id && !this.picks.others.some((o) => o.id === id && o.frame === gone.frame))
                    this.picks.others.push({ id, frame: gone.frame, box: p.box });
            }
        }
        this.hoverMarker = null;
        this.writePicks(); this.render();
    }

    removeNearest(x, y) {
        const mk = this.markerAt(x, y);
        if (mk) this.removePart(mk.kind, mk.i);
    }

    // ------------------------------------------------------------ drawing
    render() {
        const c = this.canvas, dpr = window.devicePixelRatio || 1;
        // Assigning width/height reallocates the backing store even when unchanged: only on a real resize
        // (render() runs on every scrub step, hover change and playback frame).
        const cw = Math.max(1, Math.round(c.clientWidth * dpr)), ch = Math.max(1, Math.round(c.clientHeight * dpr));
        if (c.width !== cw) c.width = cw;
        if (c.height !== ch) c.height = ch;
        const g = c.getContext("2d");
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, c.clientWidth, c.clientHeight);
        this.updateStatus();
        this.updateMarkers();
        if (this.tab === "result") { this.updateLayers(null); return this.renderResult(g); }
        const r = this.imageRect();
        if (this.img) g.drawImage(this.img, r.x, r.y, r.w, r.h);

        const d = this.picks.detect;
        // This frame's detections (Shift+Find stores one set per frame), not only the pick frame's: scrubbing
        // must not blank the boxes and masks.
        const { subs, at: subsAt } = this.shownSubjects();
        // Off the pick frame ids mean nothing: the subject nearest the target's box is the target.
        const tid = targetIdFor(this.picks.target, subs, this.frame);
        // Shift-added detections are part of the target matte, not separate subjects: no own box/overlay/chip.
        const mergedIds = new Set((this.picks.adds || []).filter((a) => a.frame === this.frame)
            .flatMap((a) => a.mergedIds || []));
        if (subs) {
            for (const p of subs) {
                if (p.id === tid || mergedIds.has(p.id)) continue;  // target drawn as one unified matte below
                if (this.layerHidden.has(keyOf(p))) continue;
                const isT = p.id === tid, isH = p.id === this.hoverId;
                const color = isT ? TARGET : COLORS[p.id % COLORS.length];
                if (p.overlay) {
                    g.globalAlpha = isH ? 0.35 : 0.18;
                    g.drawImage(p.overlay.canvas, r.x, r.y, r.w, r.h);
                    g.globalAlpha = 1;
                }
                const [cx, cy, w, h] = p.box;
                const bx = r.x + (cx - w / 2) * r.w, by = r.y + (cy - h / 2) * r.h;
                g.strokeStyle = color;
                g.lineWidth = isT || isH ? 2.5 : 1;
                g.setLineDash(isT || isH ? [] : [4, 4]);
                g.strokeRect(bx, by, w * r.w, h * r.h);
                g.setLineDash([]);
                if (!isH) continue;  // tags only on hover (target tag is drawn with the unified matte)
                const tag = shortTag(this.layerName(p));
                g.font = `600 10px ${SANS}`; g.textAlign = "left"; g.textBaseline = "middle";
                const tw = g.measureText(tag).width + 8;
                g.fillStyle = color;
                g.globalAlpha = 0.75; g.beginPath(); g.roundRect(bx + 2, by + 2, tw, 15, 7); g.fill(); g.globalAlpha = 1;
                g.fillStyle = BRAND.navy;
                g.fillText(tag, bx + 5, by + 10);
            }
        }
        this.updateLayers(subs ? subs.filter((p) => !mergedIds.has(p.id)) : subs, tid, subsAt);
        this.drawUnifiedMatte(g, r, subs, tid);
        const pt = this.picks.target;
        if (pt && !pt.box && pt.frame === this.frame) {
            const px = r.x + pt.x * r.w, py = r.y + pt.y * r.h;
            g.strokeStyle = TARGET; g.lineWidth = 3;
            g.beginPath(); g.arc(px, py, 9, 0, Math.PI * 2); g.stroke();
            g.fillStyle = TARGET; g.beginPath(); g.arc(px, py, 3, 0, Math.PI * 2); g.fill();
        }
        for (const [kind, color, sym] of [["cuts", CUT, "×"], ["adds", ADD, "+"]]) {
            this.picks[kind].forEach((p, i) => {
                if (p.frame !== this.frame) return;
                const ov = kind === "cuts" ? this.parts[p.token] : null;  // adds are inside the unified matte
                if (ov) { g.globalAlpha = 0.5; g.drawImage(ov.canvas, r.x, r.y, r.w, r.h); g.globalAlpha = 1; }
                const px = r.x + p.x * r.w, py = r.y + p.y * r.h;
                const hov = this.hoverMarker === `${kind}:${i}`;
                g.globalAlpha = 0.85; g.fillStyle = color; g.beginPath(); g.arc(px, py, hov ? 8 : 6, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
                if (hov) { g.strokeStyle = "#fff"; g.lineWidth = 2; g.beginPath(); g.arc(px, py, 8, 0, Math.PI * 2); g.stroke(); }
                g.fillStyle = BRAND.navy; g.font = `600 10px ${SANS}`; g.textAlign = "center"; g.textBaseline = "middle";
                g.fillText(sym, px, py + 1);
            });
        }
        if (this.waiting) {
            this.hint.style.background = "#4a3514e6";
            this.hint.textContent = "⏳ Waiting for the running render to finish (ComfyUI runs one job at a time). "
                + "Cancel it in the queue panel to go now.";
            return;
        }
        const warn = [...this.picks.cuts, ...this.picks.adds].find((p) => p.warning);
        this.hint.style.background = warn || this.picks.stale ? "#5a1a2ae6" : "";
        this.hint.textContent = warn ? `⚠ ${warn.warning}`
            : this.picks.stale ? "⚠ The plate changed (crop/resize/new clip) after picking: Load plate, then pick again."
            : !this.info ? "Connect the plate to 'images', then click Load plate."
            : this.autoReloading ? "Reloading the plate preview… (ComfyUI restart clears it)"
            : this.imgMissing ? "Plate preview could not be reloaded automatically. Click the reload icon next to Advanced to try again."
            : !this.picks.target && !d ? "Click the subject you want to matte. Hard to click? Type it in Find (top right)."
            : !this.picks.target ? `1. Click the subject  2. Preview  3. Render`
            : !subs && this.picks.target.frame !== this.frame ? "Cuts/adds can go on any frame (place them where the part first appears)."
            : !this.picks.target ? "Click a detection, or anything else, to matte it. Other detections are excluded."
            : this.hoverMarker ? "Click this marker to delete just that add/cut. (Ctrl+Z undoes.)"
            : "Fix the pick: Alt-click cuts a part, Shift-click adds one (the glass, the table). Click a +/× marker to delete it. Then Preview.";
    }

    /** The one matte: target + Shift-adds - Alt-cuts, one checkerboard and one expanded box.
     *  Same union the render builds (build_selection), so what is shown is what is matted. */
    drawUnifiedMatte(g, r, subs, tid) {
        if (this.maskHidden) return;
        const pt = this.picks.target;
        const targetSub = subs && tid != null ? subs.find((p) => p.id === tid) : null;
        const overlays = [];
        if (targetSub?.overlay && !this.layerHidden.has(keyOf(targetSub))) overlays.push(targetSub.overlay);
        else if (pt && !pt.box && pt.frame === this.frame && this.parts[pt.token]) overlays.push(this.parts[pt.token]);
        for (const a of this.picks.adds || [])
            if (a.frame === this.frame && this.parts[a.token]) overlays.push(this.parts[a.token]);
        if (!overlays.length) return;
        const W = Math.max(1, Math.round(r.w)), H = Math.max(1, Math.round(r.h));
        const mask = document.createElement("canvas"); mask.width = W; mask.height = H;
        const mg = mask.getContext("2d");
        for (const ov of overlays) mg.drawImage(ov.canvas, 0, 0, W, H);
        mg.globalCompositeOperation = "destination-out";
        for (const c of this.picks.cuts || [])
            if (c.frame === this.frame && this.parts[c.token]) mg.drawImage(this.parts[c.token].canvas, 0, 0, W, H);
        const chk = document.createElement("canvas"); chk.width = chk.height = 16;
        const cg = chk.getContext("2d");
        cg.fillStyle = "rgba(245,245,245,0.5)"; cg.fillRect(0, 0, 16, 16);
        cg.fillStyle = "rgba(138,138,138,0.5)"; cg.fillRect(0, 0, 8, 8); cg.fillRect(8, 8, 8, 8);
        const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
        const tg = tmp.getContext("2d");
        tg.fillStyle = tg.createPattern(chk, "repeat"); tg.fillRect(0, 0, W, H);
        tg.globalCompositeOperation = "destination-in";
        tg.drawImage(mask, 0, 0);
        g.drawImage(tmp, r.x, r.y, r.w, r.h);
        // One box around the whole matte: target box expanded by every added range.
        let [x0, y0, x1, y1] = [1, 1, 0, 0];
        const grow = (b) => { if (!b) return;
            x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); };
        if (targetSub) { const [cx, cy, w, h] = targetSub.box; grow([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]); }
        for (const ov of overlays) grow(ov.bounds);
        if (x1 <= x0 || y1 <= y0) return;
        const bx = r.x + x0 * r.w, by = r.y + y0 * r.h;
        g.strokeStyle = TARGET; g.lineWidth = 2.5; g.setLineDash([]);
        g.strokeRect(bx, by, (x1 - x0) * r.w, (y1 - y0) * r.h);
        const tag = targetSub ? shortTag(this.layerName(targetSub)) : "target";
        g.font = `600 10px ${SANS}`; g.textAlign = "left"; g.textBaseline = "middle";
        const tw = g.measureText(tag).width + 8;
        g.fillStyle = TARGET;
        g.globalAlpha = 0.75; g.beginPath(); g.roundRect(bx + 2, by + 2, tw, 15, 7); g.fill(); g.globalAlpha = 1;
        g.fillStyle = BRAND.navy;
        g.fillText(tag, bx + 5, by + 10);
    }

    /** Load one result preview's plate/comp/alpha images (once; shared by renderResult and the preload
     *  in showResult, so playback never waits on a fetch mid-play). A failed load marks the preview
     *  _failed instead of retrying forever. */
    ensurePreview(it) {
        if (it._failed) return Promise.resolve();
        it._img = it._img || {};
        if (!it._loading) {
            it._loading = Promise.all(["plate", "comp", "alpha"].map((k) =>
                it._img[k] ? null : loadImage(viewUrl(it[k])).then((im) => (it._img[k] = im))))
                .then(() => this.render(),
                      () => { delete it._img; it._failed = true; this.render(); })
                .finally(() => { delete it._loading; });
        }
        return it._loading;
    }

    renderResult(g) {
        const res = this.result;
        const r = this.imageRect();
        if (this.pending) {
            this.hint.style.background = "#4a3514e6";
            this.hint.textContent = `Matte saved (${this.pending.frames} frames). Still working: building edge colour ` +
                `(${this.w.edge_colour?.value}) on the CPU, see the progress bar. The result shows here when it is done.`;
            return;
        }
        if (!res || !res.previews.length) { this.hint.textContent = "Preview or Render to see the result."; return; }
        const items = res.previews;
        const first = res.info.first_frame - (this.info?.first_frame ?? 1);
        // nearest preview to the scrubber frame (first is the processed range's index offset)
        let it = items[0];
        for (const x of items) if (Math.abs(first + x.frame - this.frame) < Math.abs(first + it.frame - this.frame)) it = x;
        const key = res.view === "alpha" ? "alpha" : "comp";
        if (it._failed) {  // temp previews are gone (ComfyUI restart / temp cleanup): say so instead of a blank viewer
            this.hint.style.background = "#5a1a2ae6";
            this.hint.textContent = "The result preview is no longer available (ComfyUI temp files were cleared)." +
                (res.info.out_dir ? ` The matte files are saved in ${res.info.out_dir}.` : "") + " Render again to see it here.";
            return;
        }
        if (!it._img?.plate || !it._img[key]) {
            this.ensurePreview(it);
            this.hint.textContent = "Loading the result preview…";
            return;
        }
        const a = it._img.plate, b = it._img[key];
        if (!a || !b) return;
        g.drawImage(a, r.x, r.y, r.w, r.h);
        const split = r.w * this.wipe;
        g.save(); g.beginPath(); g.rect(r.x + split, r.y, r.w - split, r.h); g.clip();
        g.drawImage(b, r.x, r.y, r.w, r.h); g.restore();
        g.strokeStyle = TARGET; g.lineWidth = 2;
        g.beginPath(); g.moveTo(r.x + split, r.y); g.lineTo(r.x + split, r.y + r.h); g.stroke();
        const q = res.info;
        const kind = /_preview$/.test(q.out_dir || "") ? "preview" : "full shot";
        const range = `${kind}: frames ${q.first_frame}-${q.first_frame + q.frames - 1}`;
        const inside = this.frame >= first && this.frame < first + q.frames;
        this.hint.style.background = inside ? "" : "#4a3514e6";
        this.hint.textContent = inside
            ? `${range} · ${q.mode} · drag to wipe · ${key}` + (q.out_dir ? ` · saved: ${q.out_dir}` : "")
              + (res.cached ? " · nothing changed since this render" : "")
            : `Frame ${this.num(this.frame)} is outside this render (${range}). Showing the nearest rendered frame.` +
              (kind === "preview" ? " Render to do the rest." : "");
    }

    /** Remember the last result in the picks (they ride along in the workflow): info + the preview file names, packed
     *  small. Without it a reloaded page has no result, and a Render whose inputs did not change is served from
     *  ComfyUI's cache with NO report at all, so nothing would show. One entry per kind (Preview / full Render). */
    saveResult(info, previews) {
        const kind = /_preview$/.test(info.out_dir || "") ? "preview" : "full";
        const sub = previews[0]?.plate?.subfolder;
        const flat = previews.every((p) => p?.plate && p.comp && p.alpha && p.plate.type === "temp" && p.plate.subfolder === sub);
        const pv = flat ? previews.map((p) => [p.frame, p.plate.filename, p.comp.filename, p.alpha.filename]) : [];
        this.picks.lastResult = { ...(this.picks.lastResult || {}), [kind]: { info, sub, pv }, last: kind };
        this.w.picks.value = JSON.stringify(this.picks);  // no undo step: a record of what ran, not an edit
        this.node.setDirtyCanvas?.(true, true);
    }

    /** The saved result of `kind` ("full" / "preview"; null or missing = the most recent one) as {info, previews}. */
    savedResult(kind) {
        const lr = this.picks.lastResult;
        const e = lr?.[kind && lr[kind] ? kind : lr?.last];
        if (!e?.info) return null;
        const previews = (e.pv || []).map(([frame, plate, comp, alpha]) => {
            const f = (filename) => ({ filename, subfolder: e.sub, type: "temp" });
            return { frame, plate: f(plate), comp: f(comp), alpha: f(alpha) };
        });
        return { info: e.info, previews };
    }

    /** A Render finished without a report (ComfyUI served it from its cache): show the saved result again. */
    reshowSaved(kind) {
        const r = this.savedResult(kind);
        if (!r) return;
        this.pending = null; this._pendingOut = null;
        this.setResult(r.info, r.previews, true, true);
    }

    /** `force`: edge colour did not finish (error / cancel): the matte is saved, so show it with a note. */
    showResult(output, force = false) {
        let info = output?.pro_alpha?.[0];
        if (!info) return;
        this._run = null;  // a report arrived: this Render was not a cached one
        if (info.out_dir) {  // remember where it went: shown on the Render screen even after a reload
            const last = { dir: info.out_dir, format: info.format, first: info.first_frame, frames: info.frames };
            if (JSON.stringify(this.picks.lastOut) !== JSON.stringify(last)) { this.picks.lastOut = last; this.writePicks(); }
        }
        // Final reports first, when the matte is saved. With edge colour on, EdgeColour then runs for minutes on the
        // CPU and reports again (its report has edge_colour): until then say it is still working, not a finished result.
        if (!force && info.edge_colour == null && (this.w.edge_colour?.value ?? "off") !== "off") {
            this.pending = info;
            this._pendingOut = output;
            if (this.mode !== "plate") { this.tab = "result"; this.mode = "render"; }  // the Plate screen stays on its own view
            this.render();
            return;
        }
        this.pending = null; this._pendingOut = null;
        if (force) info = { ...info, edge_colour: "failed", edge_note: "Edge colour did not finish. The matte is saved; the rgba_ files may be missing." };
        const previews = output.previews || [];
        this.saveResult(info, previews);
        this.setResult(info, previews, true);
        if (!/_preview$/.test(info.out_dir || "")) this.notifyDone(info);  // a full Render only; Preview stays quiet
    }

    /** Make `info` + `previews` the current result (QC badges, view switch). show: also go to the Render screen / Result
     *  tab and jump to its first frame (a restore after reload only fills the state: the screen stays where it is).
     *  cached: it is the saved result of an unchanged Render (the hint says so). */
    setResult(info, previews, show, cached = false) {
        this.result = { info, previews, view: this.result?.view || "alpha", cached };
        const res = this.result;
        if (show) {
            // Preload every preview (one at a time, no request flood) so Result playback runs at full rate
            // instead of stalling on each frame's fetch. Stops if a newer result replaces this one.
            (async () => { for (const it of res.previews) { if (this.result !== res) return; await this.ensurePreview(it); } })();
            // a run from ComfyUI's own Queue button must land on the Render screen too (not when the user is on Plate:
            // goMode("render") picks the Result tab by itself when they get there)
            if (this.mode !== "plate") { this.tab = "result"; this.mode = "render"; }
            this.stopPlay();
        }
        const badge = (label, value, cls) => el("span", `sm-badge ${cls}`, `${label} ${value}`);
        const kids = [];
        // Flicker and soft edge are measured against LTX alone: meaningless when LTX barely matted the subject.
        const vsLtx = info.ltx_cover == null || info.ltx_cover >= 60;
        if (!vsLtx) {
            const b = badge("flicker / soft edge", "n/a", "");
            b.title = "Measured against LTX, which did not matte this subject: mostly a ViTMatte result. Judge by eye.";
            kids.push(b);
        } else if (info.flicker_x != null) {
            const f = info.flicker_x;
            kids.push(badge("flicker", `${f.toFixed(2)}× LTX`, f <= 1.3 ? "sm-g" : f <= 2 ? "sm-a" : "sm-r"));
        }
        if (vsLtx && info.detail_pct != null) {
            const d = info.detail_pct;  // edge vs LTX alone: kids benchmark 88.7% (ViTMatte 45%, SAM3 mask 29%)
            const b = badge("detail match", `${d.toFixed(1)}%`, d >= 80 ? "sm-g" : d >= 60 ? "sm-a" : "sm-r");
            b.title = "How closely the edge matches LTX alpha-gen's hair and soft detail (100% = identical).";
            kids.push(b);
        }
        if (info.ltx_cover != null) {
            const c = info.ltx_cover;
            const b = badge("LTX cover", `${c.toFixed(0)}%`, c >= 90 ? "sm-g" : c >= 60 ? "sm-a" : "sm-r");
            b.title = "How much of the subject LTX alpha-gen matted. Low: LTX did not see it as the main subject, "
                    + "so those frames use the ViTMatte edge instead.";
            kids.push(b);
        }
        if (info.native) {  // v14: plate bigger than 1920x1088, matted on a proxy
            const b = badge("native", info.native_edges ? `${info.native} · ${info.tiles} tiles` : `${info.native} · scaled up`,
                            info.native_edges ? "sm-g" : "");
            b.title = info.native_edges
                ? "Matted on a 1080p proxy; the edges were rendered again on native-resolution tiles and merged in."
                : "Matted on a 1080p proxy and scaled up (native-resolution edges off, or no edge found to refine).";
            kids.push(b);
        }
        if (info.edge_colour) {  // v15: clean colour in the soft edges (absent = off, the raw plate)
            const b = badge("edge colour", info.edge_colour, info.edge_note ? "sm-a" : "sm-g");
            b.title = info.edge_note || (info.edge_colour === "perfect"
                ? "Background rebuilt by LTX Clean Plate and subtracted from the edges; rgba_ files saved."
                : "Edge colour rebuilt from the subject itself; rgba_ files saved.");
            kids.push(b);
        }
        this.qc.replaceChildren(...kids);
        this.updateViewTog();
        if (show) this.seek(info.first_frame - (this.info?.first_frame ?? 1)); else this.render();
    }
}

app.registerExtension({
    name: "AlphaPrime.Picker",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        // Brand colours for every node of the pack (title bar navy, body a step lighter). A colour the user picks
        // from the node's right-click menu is saved in the workflow and wins on load.
        const BRANDED = [NODE, LEGACY, "AlphaPrime_LoadPlateSequence", "SelectiveMatte_LoadPlateSequence"];
        if (BRANDED.includes(nodeData.name)) {
            const made = nodeType.prototype.onNodeCreated;
            nodeType.prototype.onNodeCreated = function () {
                const r = made?.apply(this, arguments);
                this.color = BRAND.navy;
                this.bgcolor = BRAND.navy2;
                return r;
            };
        }
        if (nodeData.name !== NODE && nodeData.name !== LEGACY) return;
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = created?.apply(this, arguments);
            this.smPicker = new Picker(this);
            return r;
        };
        const removed = nodeType.prototype.onRemoved;
        nodeType.prototype.onRemoved = function () {
            this.smPicker?.destroy();
            return removed?.apply(this, arguments);
        };
        const connections = nodeType.prototype.onConnectionsChange;
        nodeType.prototype.onConnectionsChange = function () {
            const r = connections?.apply(this, arguments);
            this.smPicker?.updateStatus();  // the empty viewer says "connect a video" until 'images' is linked; the file chip too
            return r;
        };
        const configured = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function (info) {
            const r = configured?.apply(this, arguments);
            // Restore by NAME when the workflow carries named values: positional widgets_values shift whenever a
            // widget is added/removed in a pack update, which would silently scramble saved settings.
            queueMicrotask(() => this.smPicker?.syncQuality());  // saved quality is set after the node is built
            const named = info?.widgets_values_named;
            if (named) {
                for (const w of this.widgets || []) {
                    if (w.name in named && w.name !== "pro_alpha_ui" && w.name !== "upload") w.value = named[w.name];
                }
                // Models saved from another machine (e.g. "D_drive\model.safetensors" vs "model.safetensors"):
                // select the listed file with the same name.
                for (const w of this.widgets || []) {
                    const vals = w.options?.values;
                    if (!Array.isArray(vals) || vals.includes(w.value) || typeof w.value !== "string") continue;
                    const base = w.value.split(/[\\/]/).pop();
                    const m = vals.find((v) => typeof v === "string" && v.split(/[\\/]/).pop() === base);
                    if (m) w.value = m;
                }
                // Workflows saved before "stride" became "overlap frames": the positional value of stride (40) lands in
                // the overlap slot. Convert: overlap = chunk - stride.
                const ov = this.widgets?.find((w) => w.name === "overlap");
                if (ov && !("overlap" in named)) {
                    const chunk = named.chunk ?? 49;
                    ov.value = "stride" in named ? Math.max(0, chunk - named.stride) : 9;
                }
            }
            // Preview / Render set this hidden widget only while queueing: a workflow saved at that moment must not
            // reopen as "preview chunk" with nothing to say so.
            const rw = this.widgets?.find((w) => w.name === "render");
            if (rw) rw.value = "full shot";
            if (this.smPicker) {
                this.smPicker.picks = this.smPicker.readPicks();
                this.smPicker.restore();
            }
            return r;
        };
        // The by-name restore above only works if names are saved: write them next to the positional widgets_values.
        const serialize = nodeType.prototype.onSerialize;
        nodeType.prototype.onSerialize = function (o) {
            serialize?.apply(this, arguments);
            const named = {};
            for (const w of this.widgets || []) {
                if (w.name === "pro_alpha_ui" || w.name === "render" || w.serialize === false || w.options?.serialize === false) continue;
                named[w.name] = w.value;
            }
            o.widgets_values_named = named;
        };
        // Graph zoom changes the on-screen size without resizing the widget: re-fit the plate when it changes.
        const drawFg = nodeType.prototype.onDrawForeground;
        nodeType.prototype.onDrawForeground = function () {
            drawFg?.apply(this, arguments);
            const p = this.smPicker;
            if (!p?.info) return;
            const k = p.screenScale();
            if (Math.abs(k - (p.lastScale || 0)) > 0.01) { p.lastScale = k; p.render(); }
        };
        const executed = nodeType.prototype.onExecuted;
        nodeType.prototype.onExecuted = function (output) {
            executed?.apply(this, arguments);
            this.smPicker?.showResult(output);
        };
    },
});
