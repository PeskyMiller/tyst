// Tyst's user interface: a small single-page app with Android-style screens.
//
//   Encrypt tab:  home (what) -> lock (passphrase or keys) -> working -> done
//   Decrypt tab:  home (what) -> unlock (only what the file needs) -> working -> done
//   Keys tab:     an explanation until you make a key, then your keys
//   Overlays:     About, Open-source licenses, How keys work
//
// Nothing is stored. Results made this session are listed on each tab's first screen until
// Tyst wipes them: when the phone locks, after a minute in the background, or when Tyst closes.
import * as c from "./core.js";

/* ---------- tiny helpers ---------- */
const $ = s => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
const P = {
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17v.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/>',
  key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v3M21 12v2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/>',
  image: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 16l5-5 4 4 3-3 4 4"/>',
  text: '<path d="M5 5h14v10H9l-4 4z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20L20 4"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle class="f" cx="9" cy="9" r="1.2"/><circle class="f" cx="15" cy="15" r="1.2"/><circle class="f" cx="15" cy="9" r="1.2"/><circle class="f" cx="9" cy="15" r="1.2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  save: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  more: '<circle class="f" cx="12" cy="5" r="1.8"/><circle class="f" cx="12" cy="12" r="1.8"/><circle class="f" cx="12" cy="19" r="1.8"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
  term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  paste: '<rect x="6" y="5" width="12" height="16" rx="2"/><path d="M9 5V3.5h6V5"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
};
function icon(name, small) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="i${small ? " s" : ""}" viewBox="0 0 24 24" aria-hidden="true">${P[name]}</svg>`;
  return t.content.firstChild;
}
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const timeNow = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---------- state ---------- */
const fresh = () => ({
  tab: "enc",
  overlay: null,          // null | "about" | "licenses" | "keyhelp"
  sheet: null,            // null | { kind: "newkey" | "keyopts" | "encopts" | "removekey" | "incoming", ... }
  enc: { screen: "home", src: "file", files: [], text: "", method: "pass", pass: "", show: false, generated: false, recips: [], result: null, err: "" },
  dec: { screen: "home", src: "file", file: null, text: "", info: null, pass: "", show: false, ids: "", result: null, err: "", reveal: false },
  keys: [],
  removed: [],            // { pub, name, backedUp } of keys removed this session, to catch their public keys
  hist: { enc: [], dec: [] },
  histOpen: { enc: null, dec: null },   // null = automatic: open only when nothing is ready
  work: null,             // { kind, cancel, onCancel } while encrypting or decrypting
  notice: null,           // a message shown at the top of the main screens until dismissed
});
const S = fresh();
let wipes = 0;   // goes up with every wipe, so work that finishes afterwards is dropped
let keySeq = 0;

/* ---------- native bridge (falls back to the browser for development) ---------- */
const N = window.TystNative;
const pendingSaves = new Map(); let saveSeq = 0;
window.tystSaveDone = (id, ok) => { const p = pendingSaves.get(id); if (!p) return; pendingSaves.delete(id); p(ok); };
function toBase64(bytes) {
  let s = ""; const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
}
const asBytes = d => typeof d === "string" ? new TextEncoder().encode(d) : d;
const MAX_BYTES = 100 * 1024 * 1024;   // larger files don't fit through the bridge to Android reliably
// A file this big would come out over MAX_BYTES once encrypted or decrypted, so Tyst couldn't save it.
const tooBig = size => size > MAX_BYTES - 1024 * 1024;
function saveFile(filename, data) {
  const bytes = asBytes(data);
  if (bytes.length > MAX_BYTES) return Promise.resolve(false);
  if (N) return new Promise(res => { const id = String(++saveSeq); pendingSaves.set(id, res); try { N.save(id, filename, toBase64(bytes)); } catch { pendingSaves.delete(id); res(false); } });
  const a = h("a", { href: URL.createObjectURL(new Blob([bytes])), download: filename }); a.click(); return Promise.resolve(true);
}
const canShare = !!(N && N.share);
function shareFile(filename, data) {
  const bytes = asBytes(data);
  if (bytes.length > MAX_BYTES) return "big";
  try { return !!N.share(filename, toBase64(bytes)); } catch { return false; }
}
const TOO_BIG_TO_SHARE = "Too large to share (over 100 MB). Save it instead.";
const EMPTY_CLIP = "The clipboard is empty. Copy the text first, then tap Paste.";
function shareText(text) { try { return !!N.shareText(text); } catch { return false; } }
async function copyText(text, sensitive = false) {
  if (N) { try { return !!N.copy(text, !!sensitive); } catch { return false; } }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
// Takes text off the clipboard if it's still exactly what Tyst put there.
function forgetCopied(...texts) { try { if (N && N.forgetCopied) for (const t of texts) N.forgetCopied(t); } catch {} }
// A secret key pasted from another app has been used: the app takes it off the clipboard right away.
function forgetPastedSecret() { try { if (N && N.forgetPastedSecret) N.forgetPastedSecret(); } catch {} }
// A secret key can also arrive by Android's own Paste or the keyboard's clipboard suggestions, not only
// Tyst's Paste button. The app then checks the clipboard holds that key, and clears it like one pasted
// with the button. Typing a character doesn't count; only a paste, or a long insert from the keyboard.
const SECRET_FIELDS = new Set(["ids", "addsecret"]);
document.addEventListener("input", e => {
  const t = e.target;
  if (!t || !SECRET_FIELDS.has(t.id) || !/AGE-SECRET-KEY-/i.test(t.value)) return;
  if (!/^insertFromPaste/.test(e.inputType || "") && (e.data || "").length < 20) return;
  try { if (N && N.notePastedSecret) N.notePastedSecret(t.value); } catch {}
});
async function pasteText() {
  if (N && N.paste) { try { return N.paste() || ""; } catch { return ""; } }
  try { return await navigator.clipboard.readText(); } catch { return ""; }
}

/* ---------- encryption runs in a worker, so the screen stays smooth ---------- */
// If the worker can't start at all, the same functions run on the main thread instead. If it
// crashes (usually out of memory), the work fails with a message rather than being retried here.
const Crypto = (() => {
  let w = null, url = null, seq = 0; const waiting = new Map();
  const failAll = msg => { for (const [id, p] of waiting) { waiting.delete(id); p.rej(new Error(msg)); } };
  const start = () => {
    try {
      if (url) URL.revokeObjectURL(url);   // the previous worker's; only its code, never data
      url = URL.createObjectURL(new Blob([window.TYST_WORKER || ""], { type: "text/javascript" }));
      w = new Worker(url);
      w.onmessage = ({ data }) => {
        const p = waiting.get(data.id); if (!p) return;
        if (data.progress) { if (p.onProgress) p.onProgress(...data.progress); return; }
        waiting.delete(data.id); data.ok ? p.res(data.result) : p.rej(Object.assign(new Error(data.error), { noMatch: data.noMatch }));
      };
      w.onerror = e => { e.preventDefault(); w.terminate(); failAll("Tyst ran out of memory. Try a smaller file."); start(); };
    } catch { w = null; }
  };
  start();
  const direct = { encrypt: c.encryptArmored, decrypt: c.decryptAny, newKey: c.newKey };
  const call = (op, onProgress, ...args) => {
    if (!w) return direct[op](...args, onProgress);
    return new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej, onProgress }); w.postMessage({ id, op, args }); });
  };
  // Stops whatever is running and starts a fresh worker, so nothing from this session stays in it.
  const reset = () => { if (!w) return; w.terminate(); failAll("Cancelled"); start(); };
  return { encrypt: (d, o, p) => call("encrypt", p, d, o), decrypt: (b, o, p) => call("decrypt", p, b, o), newKey: pq => call("newKey", null, pq), reset };
})();

/* ---------- status line ---------- */
// Rare now: a button shows its own result ("Saved", "Copied"), and a problem shows next to what
// caused it. What's left is a short line under the top bar, away from the main button, gone on the next screen.
let snackTimer;
function placeSnack() {
  const cur = document.querySelector("#app .screen:not(.leave)");
  const bar = cur && cur.querySelector(":scope > .bar, :scope > header");
  $("#snack").style.top = (bar ? bar.getBoundingClientRect().bottom : 0) + "px";
}
function hideSnack() { clearTimeout(snackTimer); $("#snack").classList.remove("show"); }
function snack(msg) {
  const el = $("#snack"); el.textContent = msg; el.classList.add("show"); placeSnack();
  // Long enough to read: about 70 ms a character, between 3 and 6 seconds.
  clearTimeout(snackTimer); snackTimer = setTimeout(() => el.classList.remove("show"), Math.min(6000, Math.max(3000, msg.length * 70)));
}
// A Copy button says what happened ("Copied", "Couldn't copy") for two seconds, instead of a message
// elsewhere. Kept in the app's state, so a redraw (Android's own clipboard pop-up can cause one) keeps it.
const flashes = new Map();
function copyBtn(id, action, cls = "btn") {
  const f = flashes.get(id);
  return h("button", { class: cls + (f && !f.ok ? " bad" : ""), type: "button", onclick: async () => {
    const ok = !!(await action());
    const was = flashes.get(id); if (was) clearTimeout(was.timer);
    flashes.set(id, { ok, timer: setTimeout(() => { flashes.delete(id); render(); }, 2000) });
    render();
  } }, icon(f ? (f.ok ? "check" : "close") : "copy", true), f ? (f.ok ? "Copied" : "Couldn't copy") : "Copy");
}

/* ---------- animations ---------- */
const GARBLE = "abcdefghjkmnpqrstuvwxyz23456789#$%&*";
const garble = () => GARBLE[Math.random() * GARBLE.length | 0];
// "Decode" effect: random characters settle into the final text, left to right.
function scramble(el, final, ms = 650) {
  const set = v => { if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") el.value = v; else el.textContent = v; };
  if (reduced()) { set(final); return; }
  const t0 = performance.now();
  const tick = t => {
    const p = Math.min(1, (t - t0) / ms), n = Math.floor(final.length * p);
    set(final.slice(0, n) + Array.from(final.slice(n), ch => ch === "-" ? "-" : garble()).join(""));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------- shared building blocks ---------- */
function appBar(title, { back, close, action } = {}) {
  const left = back ? h("button", { class: "ib", type: "button", "aria-label": "Back", onclick: back }, icon("back"))
    : close ? h("button", { class: "ib", type: "button", "aria-label": "Close", onclick: close }, icon("close")) : null;
  const t = typeof title === "string" ? h("div", { class: "t" }, h("div", { class: "name" }, title)) : title;
  return h("header", { class: "bar" + (left ? " sub" : "") }, left, t, action || null);
}
function brandBar(action) {
  return appBar(h("div", { class: "t" }, h("span", { class: "brand" }, "tyst")), { action });
}
function stepBar(title, step, back) {
  return appBar(h("div", { class: "t" }, h("div", { class: "name" }, title), h("div", { class: "step" }, step)), { back });
}
const aboutBtn = () => h("button", { class: "ib", type: "button", "aria-label": "About Tyst", onclick: () => { S.overlay = "about"; render(); } }, icon("info"));
function seg(label, value, options, onpick) {
  return h("div", { class: "seg", role: "group", "aria-label": label },
    options.map(([v, text]) => h("button", { type: "button", "aria-pressed": String(value === v), onclick: () => onpick(v) }, value === v ? icon("check", true) : null, text)));
}
// A text box with a clear (×) button that shows only when there's text.
function clearable(ta, onclear) {
  const x = h("button", { class: "ib clr", type: "button", "aria-label": "Clear", hidden: !ta.value || null, onclick: onclear }, icon("close"));
  ta.addEventListener("input", () => { x.hidden = !ta.value; });
  return h("div", { class: "clearable" }, ta, x);
}
// The things the next step will work on, grouped so they can't be mixed up with earlier results.
function readyBox(title, detail, ...kids) {
  return h("section", { class: "ready", "aria-label": title }, h("div", { class: "rh" }, h("span", {}, title), h("span", { class: "muted" }, detail)), kids);
}
// The note goes away as soon as you start something new, so an old one can't be mistaken for news.
function clearNotice() { if (!S.notice) return; S.notice = null; document.querySelectorAll("#app .notice").forEach(e => e.remove()); }
// What Tyst wants you to know when you come back, such as that it wiped everything.
function noticeBar() {
  if (!S.notice) return null;
  return h("div", { class: "note notice", role: "status" }, icon("info", true), h("span", { style: "flex:1" }, S.notice),
    h("button", { class: "ib", type: "button", "aria-label": "Dismiss", style: "width:36px;height:36px;margin:-8px -6px -8px 0", onclick: () => { S.notice = null; render(); } }, icon("close", true)));
}
function bottom(...kids) { return h("div", { class: "bottom" }, kids); }
function nav() {
  const tabs = [["enc", "Encrypt", "lock"], ["dec", "Decrypt", "unlock"], ["keys", "Keys", "key"]];
  return h("nav", { class: "nav", role: "tablist", "aria-label": "Main" }, tabs.map(([id, label, ic]) =>
    h("button", { type: "button", role: "tab", "aria-selected": String(S.tab === id), onclick: () => { if (S.tab !== id) { S.tab = id; render(); } } },
      h("span", { class: "pill" }, icon(ic)), label)));
}
function passField(id, value, show, oninput, ontoggle, label = "Passphrase") {
  // Shown, it wraps onto more lines, so a long passphrase can be read whole even with large text.
  // Hidden, it's an ordinary password field. Either way it holds one line: Enter adds nothing.
  const fit = el => { if (el.tagName === "TEXTAREA" && !CSS.supports("field-sizing", "content")) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } };
  const input = h(show ? "textarea" : "input", { id, ...(show ? { rows: 1 } : { type: "password" }), autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false",
    onkeydown: e => { if (e.key === "Enter") e.preventDefault(); },
    oninput: e => { const v = e.target.value.replace(/[\r\n]+/g, ""); if (v !== e.target.value) e.target.value = v; oninput(v); x.hidden = !v; fit(e.target); } });
  input.value = value;
  if (show) requestAnimationFrame(() => fit(input));
  const x = h("button", { class: "ib clr", type: "button", "aria-label": "Clear passphrase", hidden: !value || null, onclick: () => { input.value = ""; oninput(""); x.hidden = true; input.focus(); } }, icon("close"));
  return h("div", { class: "field" }, h("label", { for: id }, label), input, x,
    h("button", { class: "ib", type: "button", "aria-label": show ? "Hide passphrase" : "Show passphrase", "aria-pressed": String(show), onclick: ontoggle }, icon(show ? "eye" : "eyeOff")));
}
function fileRow(name, detail, onremove, ic = "file", attn) {
  return h("div", { class: "row" }, h("div", { class: "av" }, icon(ic)),
    h("div", { class: "rt" }, h("div", { class: "n" }, name), h("div", { class: "d" + (attn ? " attn" : "") }, detail)),
    onremove ? h("button", { class: "ib", type: "button", "aria-label": "Remove " + name, onclick: onremove }, icon("close")) : null);
}
// A hidden file input; it goes inside a <label> so the whole label opens the picker.
function filePicker(onfiles, multiple) {
  return h("input", { type: "file", class: "picker", multiple: multiple || null, onchange: e => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) onfiles(fs); } });
}
function zone(title, sub, onfiles, multiple) {
  const z = h("label", { class: "zone" }, icon("plus"), h("strong", {}, title), h("span", {}, sub), filePicker(onfiles, multiple));
  z.addEventListener("dragover", e => { e.preventDefault(); z.classList.add("over"); });
  z.addEventListener("dragleave", () => z.classList.remove("over"));
  z.addEventListener("drop", e => { e.preventDefault(); z.classList.remove("over"); onfiles([...e.dataTransfer.files]); });
  return z;
}
// Removes right-to-left and other direction controls, which can disguise a file's real extension.
// Also removes control characters, which could hide terminal escape codes in a copied age command.
const safeName = n => String(n).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "") || "file";
const asFile = f => ({ name: safeName(f.name), size: f.size, read: async () => { try { return new Uint8Array(await f.arrayBuffer()); } catch { throw new Error("Couldn't read " + f.name + ". Folders aren't supported: zip a folder first."); } } });
const asBytesFile = (name, bytes) => ({ name: safeName(name), size: bytes.length, bytes, read: async () => bytes });
function sessionList(kind, ready) {
  const items = S.hist[kind];
  if (!items.length) return null;
  const open = S.histOpen[kind] ?? !ready;
  const toggle = h("button", { class: "earlier", type: "button", "aria-expanded": String(open), onclick: () => { S.histOpen[kind] = !open; render(); } },
    icon("chev", true), h("span", {}, `Earlier this session (${items.length})`));
  if (!open) return h("section", { "aria-label": "Earlier this session" }, h("div", { class: "sect" }, toggle));
  return h("section", { "aria-label": "Earlier this session" },
    h("div", { class: "sect" }, toggle,
      h("button", { class: "btn", type: "button", style: "border:0;min-height:40px", onclick: () => { clearHistory(kind); } }, "Clear")),
    h("div", { class: "list" }, items.map(it => h("button", { class: "row", type: "button", onclick: () => openHistory(kind, it) },
      h("div", { class: "av" }, icon(kind === "enc" ? (it.isText ? "text" : "lock") : it.image ? "image" : "file")),
      h("div", { class: "rt" }, h("div", { class: "n" }, kind === "enc" && it.isText ? "Text message" : it.name),
        h("div", { class: "d" + (!it.saved && !it.copied && kind === "enc" ? " attn" : "") }, histDetail(kind, it))),
      icon("chev")))),
    h("p", { class: "muted", style: "margin-top:8px" }, (kind === "dec" ? "No previews here. " : "") + "Wiped when the phone locks or after a minute away from Tyst."));
}
function histDetail(kind, it) {
  const size = c.fmtBytes(it.bytes.length);
  if (kind === "enc") return it.isText ? (it.copied ? `Copied as text · ${it.time}` : `Not copied yet · ${it.time}`) : `${size} · ${it.saved ? "saved" : "not saved yet"} · ${it.time}`;
  return `${size} · decrypted ${it.time}${it.saved ? " · saved" : ""}`;
}
// Drops results, overwriting the bytes first. (Text and keys are JavaScript strings, which can't be
// overwritten; dropping them lets the engine reclaim them.)
function forget(items) {
  for (const it of items) { if (it.image) URL.revokeObjectURL(it.image); if (it.bytes) it.bytes.fill(0); it.bytes = new Uint8Array(0); it.text = null; it.armored = null; }
}
function clearHistory(kind) {
  forget(S.hist[kind]); S.hist[kind] = []; render();
}
function openHistory(kind, it) {
  if (kind === "enc") { S.enc.result = { items: [it], summary: it.lockedWith }; S.enc.screen = "done"; }
  else { S.dec.result = it; S.dec.reveal = false; S.dec.screen = "done"; }
  render();
}

/* ---------- Working: the button decodes while the work runs ---------- */
// The button's label scrambles for at least MIN_WORK, then the result pushes in and its text
// decodes into place. A status line with Cancel appears only if the work takes over 2 s.
const Busy = { raf: 0, timer: 0, line: null, say: null };
const MIN_WORK = () => reduced() ? 0 : 650;
const BIG = 10 * 1024 * 1024;   // from this size, the status line with progress shows at once
function busyStart(btn, plain, status, onCancel, now) {
  if (btn) {
    btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.setAttribute("aria-label", plain);
    if (reduced()) btn.textContent = plain;
    else {
      let last = 0;
      const tick = t => {
        if (t - last > 55) { last = t; btn.textContent = Array.from({ length: 19 }, (_, i) => i % 5 === 4 ? "-" : garble()).join(""); }
        Busy.raf = requestAnimationFrame(tick);
      };
      Busy.raf = requestAnimationFrame(tick);
    }
  }
  // Work that can't be cancelled (making or adding a key, under a second) gets no status line: even
  // empty, it would add a gap and make a sheet jump.
  if (!onCancel) return;
  const say = h("span", {}, status);
  const line = h("div", { class: "busyline", role: "status" }, say, h("button", { class: "btn", type: "button", onclick: onCancel }, "Cancel"));
  if (btn) btn.after(line);
  Busy.line = line; Busy.say = say;
  Busy.timer = setTimeout(() => line.classList.add("show"), now ? 0 : 2000);
}
function busySay(text) { if (Busy.say) Busy.say.textContent = text; }
function busyStop() {
  cancelAnimationFrame(Busy.raf); clearTimeout(Busy.timer);
  if (Busy.line) Busy.line.remove();
  Busy.line = null; Busy.say = null;
}
function beginWork(kind) {
  const work = { kind, cancel: false };
  work.onCancel = () => { if (work.cancel) return; work.cancel = true; S.work = null; busyStop(); render(); };
  S.work = work; syncBack();
  return work;
}
const liveButton = () => document.querySelector("#app .screen:not(.leave) .bottom .btn.fill");
// Decode the result's text into place once, when it first appears.
function decodeIn(els) { if (reduced()) return; requestAnimationFrame(() => els.forEach(([el, text], i) => scramble(el, text, 550 + i * 120))); }

/* ---------- Encrypt ---------- */
function encHome() {
  const E = S.enc;
  const big = E.src === "file" ? E.files.filter(f => tooBig(f.size)) : [];
  const canGo = (E.src === "file" ? E.files.length > 0 : E.text.length > 0) && !big.length;
  const goLabel = !canGo ? "Continue" : E.src === "file" ? "Continue with " + plural(E.files.length, "file", "files") : "Continue with text";
  const go = h("button", { class: "btn fill", type: "button", disabled: !canGo || null, onclick: () => { E.err = ""; E.screen = "lock"; render(); } }, goLabel);
  const addFiles = fs => { E.files.push(...fs.map(asFile)); S.histOpen.enc = null; S.notice = null; render(); };
  const content = E.src === "file"
    ? (E.files.length
      ? [readyBox("Ready to encrypt", `${plural(E.files.length, "file", "files")} · ${c.fmtBytes(E.files.reduce((a, f) => a + f.size, 0))}`,
          h("div", { class: "list" }, E.files.map((f, i) => fileRow(f.name, c.fmtBytes(f.size) + (tooBig(f.size) ? " · too large" : ""), () => { E.files.splice(i, 1); render(); }, /\.(jpe?g|png|gif|webp|heic)$/i.test(f.name) ? "image" : "file", tooBig(f.size)))),
          h("label", { class: "addmore" }, icon("plus", true), "Add more", filePicker(addFiles, true))),
         big.length ? h("p", { class: "err", role: "alert" }, `Tyst can save files up to 100 MB, so it can't encrypt ${big.length === 1 ? big[0].name : "the files marked too large"}. Remove ${big.length === 1 ? "it" : "them"} to go on, or use age on a computer.`) : null]
      : [zone("Choose files", N ? "Opens Android's file picker" : "Or drop them here", addFiles, true),
         N ? h("p", { class: "muted" }, "You can also share files to Tyst from other apps.") : null])
    : [clearable(h("textarea", { id: "enctext", "aria-label": "Text to encrypt", placeholder: "Type or paste the text to encrypt", value: E.text, autocapitalize: "sentences", autocomplete: "off", autocorrect: "off", spellcheck: "false",
        oninput: e => { clearNotice(); E.text = e.target.value; go.disabled = !E.text; go.textContent = E.text ? "Continue with text" : "Continue"; } }), () => { E.text = ""; render(); $("#enctext").focus(); })];
  return h("div", { class: "screen" }, brandBar(aboutBtn()),
    h("main", { class: "body" }, noticeBar(), h("h1", { class: "h" }, "What do you want to encrypt?"),
      seg("What to encrypt", E.src, [["file", "Files"], ["text", "Text"]], v => { E.src = v; render(); }),
      content, sessionList("enc", canGo)),
    bottom(go), nav());
}

function encLock() {
  const E = S.enc;
  const what = E.src === "file" ? plural(E.files.length, "file", "files") : "text";
  const err = h("p", { class: "err", role: "alert" }, E.err);
  let hint;
  // How strong the passphrase is. Empty field: nothing to say (the warning below covers forgetting it).
  const updateHint = () => { const x = E.pass ? c.passHint(E.pass, E.generated) : { text: "", level: "none" }; hint.textContent = x.text; hint.className = "support " + x.level; hint.hidden = !x.text; };
  let body;
  if (E.method === "pass") {
    hint = h("div", { class: "support" });
    const copyPass = copyBtn("pass", () => copyText(E.pass, true)); copyPass.disabled = !E.pass;
    const field = passField("pass", E.pass, E.show, v => { E.pass = v; E.generated = false; copyPass.disabled = !v; updateHint(); }, () => { E.show = !E.show; render(); $("#pass").focus(); });
    body = [field, hint,
      h("div", { class: "btns" },
        h("button", { class: "btn tonal", type: "button", onclick: () => {
          E.pass = c.suggestPassphrase(); E.generated = true; E.show = true; render(); scramble($("#pass"), E.pass);
        } }, icon("dice", true), "Generate"), copyPass),
      h("p", { class: "support warn" }, "Save it in your password manager. A forgotten passphrase can't be recovered.")];
    updateHint();
  } else {
    const has = key => E.recips.some(r => r.key === key);
    const short = r => r.key.slice(0, r.key.lastIndexOf("1") + 6) + "…" + r.key.slice(-4);   // the last "1" ends the key type
    const addKey = (key, label) => {
      const r = c.checkRecipient(key);
      if (r.error) { E.err = r.error; render(); return; }
      if (has(r.key)) return;
      // The public key of a key removed this session: its secret key may be gone for good.
      const gone = S.removed.find(x => x.pub === r.key);
      if (gone && !gone.backedUp) { E.err = `This is the public key of ${gone.name}, which you removed. Its secret key wasn't backed up, so nobody could open the file.`; render(); return; }
      if (E.recips.length && E.recips[0].pq !== r.pq) { E.err = "Post-quantum and classic keys can't be mixed in one file."; render(); return; }
      E.recips.push({ ...r, label }); E.err = ""; render();
    };
    body = [h("p", { class: "lead" }, "Add the public key of whoever should open it. Only their secret key will."),
      E.recips.length
        ? h("div", { class: "list" }, E.recips.map((r, i) => fileRow(r.label || "Pasted key", r.hw ? (r.pq ? "Hardware key · post-quantum" : "Hardware key · classic") : (r.pq ? "Post-quantum · " : "Classic · ") + short(r), () => { E.recips.splice(i, 1); E.err = ""; render(); }, "key")))
        : h("p", { class: "muted" }, "No keys added yet."),
      h("div", { class: "chips" },
        h("button", { class: "chip", type: "button", onclick: async () => {
          const t = (await pasteText()).trim(); if (!t) { E.err = "The clipboard is empty. Copy a public key first, then tap Paste."; render(); return; }
          const lines = t.split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith("#"));
          for (const line of lines) addKey(line, null);
        } }, icon("paste", true), "Paste a key"),
        S.keys.map(k => h("button", { class: "chip" + (has(k.pub) ? " on" : ""), type: "button", "aria-pressed": String(has(k.pub)),
          onclick: () => { if (has(k.pub)) { E.recips = E.recips.filter(r => r.key !== k.pub); E.err = ""; render(); } else addKey(k.pub, k.name); } },
          icon(has(k.pub) ? "check" : "key", true), k.name))),
      err,
      E.recips.some(r => !r.pq) ? h("p", { class: "support warn", role: "status" }, "Classic keys may not keep files safe in the long term." + (E.recips.some(r => !r.pq && !r.hw) ? " If you can, ask for a post-quantum key (it starts with age1pq1)." : "")) : null,
      // Keys removed this session (backed up, or they'd have been refused): a reminder that stays as
      // long as the key is chosen, not a message that's gone before it's read.
      ...E.recips.map(r => S.removed.find(x => x.pub === r.key)).filter(Boolean).map(g =>
        h("p", { class: "support warn", role: "status" }, `You removed ${g.name} from Tyst. You'll need its backed-up secret key to open the file.`)),
      h("p", { class: "muted" }, "Post-quantum and classic keys can't be mixed in one file.")];
  }
  return h("div", { class: "screen" }, stepBar("Lock it", "Step 2 of 2 · " + what, () => { E.screen = "home"; render(); }),
    h("main", { class: "body" }, h("h1", { class: "h" }, "How should it be locked?"),
      seg("Lock with", E.method, [["pass", "Passphrase"], ["keys", "Public key"]], v => { E.method = v; E.err = ""; render(); }),
      body, E.method === "pass" ? err : null),
    bottom(h("button", { class: "btn fill", type: "button", onclick: runEncrypt }, E.src === "file" ? "Encrypt " + what : "Encrypt text")));
}

async function runEncrypt() {
  const E = S.enc;
  let opts, hw = 0;
  if (E.method === "pass") {
    if (!E.pass) { E.err = "Enter a passphrase, or tap Generate."; render(); return; }
    opts = { passphrase: E.pass };
  } else {
    opts = { recipients: E.recips.map(r => r.key) };
    hw = E.recips.filter(r => r.hw).length;
    if (!opts.recipients.length) { E.err = "Add the public key of whoever should open it."; render(); return; }
  }
  const sources = E.src === "file" ? E.files.slice() : [{ name: "message.txt", size: E.text.length, text: E.text }];
  const summary = opts.passphrase != null ? "Locked with a passphrase"
    : hw === 1 && opts.recipients.length === 1 ? "Locked to a hardware key"
    : `Locked to ${plural(opts.recipients.length, "key", "keys")}` + (hw ? " · includes a hardware key" : "");
  const label = src => src.text != null ? "Encrypting the text…" : sources.length > 1 ? `Encrypting ${src.name} · ${sources.indexOf(src) + 1} of ${sources.length}…` : `Encrypting ${src.name}…`;
  const work = beginWork("enc");
  const big = sources.reduce((a, s) => a + (s.size || 0), 0) >= BIG;
  busyStart(liveButton(), "Encrypting…", label(sources[0]), work.onCancel, big);
  const t0 = performance.now(); const items = [], read = [];
  try {
    for (const src of sources) {
      if (work.cancel) return;
      busySay(label(src));
      const data = src.text != null ? src.text : await src.read();
      if (data instanceof Uint8Array) read.push(data);
      let armored;
      const counted = (done, total) => busySay(label(src).replace(/…$/, "") + ` · ${c.fmtBytes(done)} of ${c.fmtBytes(total)}`);
      try { armored = await Crypto.encrypt(data, opts, counted); } catch (e) { throw new Error((sources.length > 1 ? src.name + ": " : "") + (e.message || e)); }
      if (work.cancel) return;
      items.push({ name: src.name + ".age", isText: src.text != null, armored, bytes: c.dearmor(armored), lockedWith: summary, saved: false, copied: false, time: timeNow() });
    }
    const rest = MIN_WORK() - (performance.now() - t0); if (rest > 0) await sleep(rest);
  } catch (e) {
    if (work.cancel) return;
    busyStop(); S.work = null; E.err = e.message || String(e); render(); return;
  }
  if (work.cancel) return;
  busyStop();
  for (const b of read) b.fill(0);   // the plaintext isn't needed any more
  S.hist.enc.unshift(...items.slice().reverse());
  E.result = { items, summary, fresh: true };
  // Start the next file afresh: no passphrase, and no keys, so nothing is locked to someone by accident.
  E.files = []; E.text = ""; E.pass = ""; E.show = false; E.generated = false; E.recips = []; E.err = "";
  S.work = null; S.notice = null; E.screen = "done"; render();
}

function encDone() {
  const R = S.enc.result, many = R.items.length > 1;
  const close = () => { S.enc.screen = "home"; render(); };
  const card = it => {
    const saveBtn = h("button", { class: "btn " + (it.saved ? "tonal" : "fill"), type: "button", onclick: async () => {
      if (await saveFile(it.name, it.bytes)) { it.saved = true; it.err = ""; render(); }
    } }, icon(it.saved ? "check" : "save", true), it.saved ? "Saved" : "Save");
    const copyArmor = h("button", { class: "btn " + (it.copied ? "tonal" : "fill"), type: "button", onclick: async () => {
      if (await copyText(it.armored)) { it.copied = true; it.err = ""; render(); } else { it.err = "Copying is blocked here."; render(); }
    } }, icon(it.copied ? "check" : "copy", true), it.copied ? "Copied" : "Copy as text");
    return h("div", { class: "card" }, h("div", { class: "pad" },
      h("div", { class: "row", style: "min-height:0;padding:0" }, h("div", { class: "av" }, icon(it.isText ? "text" : "lock")),
        h("div", { class: "rt" }, h("div", { class: "n" }, it.isText ? "Text message" : it.name), h("div", { class: "d" }, it.isText ? "Ready to paste into a message" + (it.saved ? " · saved as file" : "") : c.fmtBytes(it.bytes.length) + (it.saved ? " · saved" : "") + (it.copied ? " · copied as text" : "")))),
      h("div", { class: "btns" },
        it.isText ? copyArmor : saveBtn,
        canShare ? h("button", { class: "btn", type: "button", onclick: () => { if ((it.isText ? shareText(it.armored) : shareFile(it.name, it.bytes)) === "big") { it.err = TOO_BIG_TO_SHARE; render(); } } }, icon("share", true), "Share") : null,
        h("span", { style: "flex:1" }),
        h("button", { class: "ib", type: "button", "aria-label": "More options for " + it.name, onclick: () => { S.sheet = { kind: "encopts", it }; render(); } }, icon("more"))),
      it.err ? h("p", { class: "err", role: "alert", style: "margin:0" }, it.err) : null));
  };
  const title = R.items.length === 1 && R.items[0].isText ? "Text encrypted" : plural(R.items.length, "file", "files") + " encrypted";
  const heading = h("h1", { class: "h" }, title);
  const cards = R.items.map(card);
  // Tyst never changes or deletes the file it encrypted. A typed message has no original to mention.
  const files = R.items.filter(it => !it.isText);
  const original = files.some(it => it.saved)
    ? h("div", { class: "note", role: "status" }, icon("info", true), h("span", {}, files.length > 1
      ? "The original files are still on your phone. Delete them if you don't need them."
      : "The original file is still on your phone. Delete it if you don't need it."))
    : null;
  if (R.fresh) { R.fresh = false; decodeIn([[heading, title], ...cards.map((cd, i) => [cd.querySelector(".n"), R.items[i].isText ? "Text message" : R.items[i].name])]); }
  return h("div", { class: "screen" }, appBar(many ? "Encrypted" : "Encrypted file", { close }),
    h("main", { class: "body" },
      h("div", { class: "done" }, h("div", { class: "ok" }, icon("check")),
        h("div", {}, heading, h("p", { class: "muted" }, R.summary))),
      cards, original),
    bottom(h("button", { class: "btn", type: "button", onclick: close }, "Done")));
}

/* ---------- Decrypt ---------- */
const LOCK_TEXT = { pass: "Locked with a passphrase", key: "Locked to a key", pq: "Locked to a post-quantum key", mixed: "Locked to keys · includes a classic key", hw: "Locked to a hardware key" };
const HW_TEXT = "Tyst can't open it. Use the computer with the hardware key.";
const keysFor = lock => S.keys.filter(k => lock === "mixed" || k.pq === (lock === "pq"));
async function chooseDecFile(f) {
  const D = S.dec, w = wipes; D.err = "";
  if (tooBig(f.size)) { D.file = { name: f.name, size: f.size, raw: null }; D.info = null; render(); return; }   // don't even read it
  try {
    const bytes = await f.read();
    if (w !== wipes) return;
    const { lock, raw } = c.detectLock(bytes);
    D.file = { name: f.name, size: f.size, raw }; D.info = lock; S.notice = null;
  } catch (e) { D.file = { name: f.name, size: f.size, raw: null }; D.info = null; D.err = e.message || String(e); }
  render();
}
function decHome() {
  const D = S.dec;
  const big = D.src === "file" && D.file && tooBig(D.file.size);
  const hw = D.src === "file" && D.info === "hw";
  const ready = D.src === "file" ? !!(D.file && D.info) && !big && !hw : !!D.text.trim();
  const go = h("button", { class: "btn fill", type: "button", disabled: !ready || null, onclick: decContinue }, "Continue");
  let content;
  if (D.src === "file") {
    content = D.file
      ? readyBox(hw ? "Can't decrypt here" : "Ready to decrypt", "1 file", h("div", { class: "pad" },
          fileRow(D.file.name, c.fmtBytes(D.file.size), () => { D.file = null; D.info = null; D.err = ""; render(); }, D.info && !hw ? "lock" : "warn"),
          hw ? h("span", { class: "tag warn" }, icon("key", true), LOCK_TEXT.hw) : D.info ? h("span", { class: "tag" }, icon("check", true), LOCK_TEXT[D.info]) : null,
          hw ? h("p", { style: "margin:0" }, HW_TEXT) : null,
          h("p", { class: "err", role: "alert" }, big ? "This file is over 100 MB, so its decrypted version would be too large for Tyst to save. Decrypt it with age on a computer." : D.err)))
      : zone("Choose an .age file", N ? "Opens Android's file picker" : "Or drop it here", fs => chooseDecFile(asFile(fs[0])));
  } else {
    content = [clearable(h("textarea", { id: "dectext", "aria-label": "Encrypted text", placeholder: "-----BEGIN AGE ENCRYPTED FILE-----", value: D.text, spellcheck: "false", autocapitalize: "off", autocorrect: "off",
      oninput: e => { clearNotice(); D.text = e.target.value; go.disabled = !D.text.trim(); } }), () => { D.text = ""; D.err = ""; render(); }),
      h("div", { class: "chips" }, h("button", { class: "chip", type: "button", onclick: async () => { const t = await pasteText(); if (t) { D.text = t; D.err = ""; } else D.err = EMPTY_CLIP; render(); } }, icon("paste", true), "Paste")),
      h("p", { class: "err", role: "alert" }, D.err)];
  }
  return h("div", { class: "screen" }, brandBar(aboutBtn()),
    h("main", { class: "body" }, noticeBar(), h("h1", { class: "h" }, "What do you want to decrypt?"),
      seg("What to decrypt", D.src, [["file", "File"], ["text", "Pasted text"]], v => { D.src = v; D.err = ""; render(); }),
      content,
      h("p", { class: "muted" }, "Tyst reads the file's header to see how it's locked, so the next step asks only for what's needed."),
      sessionList("dec", ready)),
    bottom(go), nav());
}
async function decContinue() {
  const D = S.dec; D.err = ""; D.pass = ""; D.ids = ""; D.show = false;
  if (D.src === "text") {
    try { const { lock, raw } = c.detectLock(new TextEncoder().encode(D.text.trim())); D.file = { name: "", size: raw.length, raw, fromText: true }; D.info = lock; }
    catch (e) { D.err = e.message || String(e); render(); return; }
    if (D.info === "hw") { D.file = null; D.info = null; D.err = LOCK_TEXT.hw + ". " + HW_TEXT; render(); return; }
  }
  // Locked to a key? Try the keys made this session first: Tyst picks the key for you.
  if (D.info !== "pass") {
    const mine = keysFor(D.info).map(k => k.id);
    if (mine.length) { await runDecrypt({ identities: mine }, true); return; }
  }
  D.screen = "unlock"; render();
}
function decUnlock() {
  const D = S.dec;
  const name = D.file.fromText ? "pasted text" : D.file.name;
  let body;
  if (D.info === "pass") {
    body = [h("h1", { class: "h" }, "Enter the passphrase"), h("p", { class: "lead" }, "This file is locked with a passphrase, not a key."),
      passField("dpass", D.pass, D.show, v => { D.pass = v; }, () => { D.show = !D.show; render(); $("#dpass").focus(); }),
      h("div", { class: "support" }, "Paste it from your password manager.")];
  } else {
    const kind = keysFor(D.info);
    body = [h("h1", { class: "h" }, "Enter your secret key"),
      h("p", { class: "lead" }, D.info === "pq" ? "This file is locked to a post-quantum key. Its secret key starts with AGE-SECRET-KEY-PQ-1."
        : D.info === "mixed" ? "This file is locked to several keys, at least one of them classic, so it's only as strong as a classic key. Your secret key starts with AGE-SECRET-KEY-."
        : "This file is locked to a key. Its secret key starts with AGE-SECRET-KEY-1."),
      clearable(h("textarea", { id: "ids", "aria-label": "Secret key", placeholder: D.info === "pq" ? "AGE-SECRET-KEY-PQ-1…" : "AGE-SECRET-KEY-1…", value: D.ids, spellcheck: "false", autocapitalize: "off", autocorrect: "off", oninput: e => { D.ids = e.target.value; } }),
        () => { D.ids = ""; D.err = ""; render(); }),
      h("div", { class: "chips" },
        h("button", { class: "chip", type: "button", onclick: async () => { const t = await pasteText(); if (t) { D.ids = t; D.err = ""; } else D.err = EMPTY_CLIP; render(); } }, icon("paste", true), "Paste"),
        kind.map(k => h("button", { class: "chip", type: "button", onclick: () => { D.ids = k.id; render(); } }, icon("key", true), k.name))),
      h("p", { class: "muted" }, "You can paste a whole key file too.")];
  }
  return h("div", { class: "screen" }, stepBar("Unlock", "Step 2 of 2 · " + name, () => { D.screen = "home"; D.err = ""; render(); }),
    h("main", { class: "body" }, body, h("p", { class: "err", role: "alert" }, D.err)),
    bottom(h("button", { class: "btn fill", type: "button", onclick: () => runDecrypt(D.info === "pass" ? { passphrase: D.pass } : { identities: c.parseIdentities(D.ids) }) }, "Decrypt")));
}
async function runDecrypt(opts, quiet) {
  const D = S.dec;
  if (!quiet) {
    if (opts.passphrase != null && !opts.passphrase) { D.err = "Enter the passphrase."; render(); return false; }
    if (opts.identities && !opts.identities.length) {
      D.err = /AGE-PLUGIN-/i.test(D.ids) ? "Plugin keys (AGE-PLUGIN-…) aren't supported. Use the age command with your plugin." : "Paste a secret key. It starts with AGE-SECRET-KEY-.";
      render(); return false;
    }
  }
  const work = beginWork("dec");
  const what = "Decrypting " + (D.file.fromText ? "the pasted text" : D.file.name);
  busyStart(liveButton(), "Decrypting…", what + "…", work.onCancel, D.file.raw.length >= BIG);
  const t0 = performance.now(); let out;
  try {
    out = await Crypto.decrypt(D.file.raw, opts, (done, total) => busySay(`${what} · ${c.fmtBytes(done)} of ${c.fmtBytes(total)}`));
    if (work.cancel) return false;
    const rest = MIN_WORK() - (performance.now() - t0); if (rest > 0) await sleep(rest);
  } catch (e) {
    if (work.cancel) return false;
    busyStop(); S.work = null;
    if (quiet && e.noMatch) D.screen = "unlock";   // none of this session's keys fit: ask for one
    else D.err = e.message || String(e);
    const wrongPass = !quiet && e.noMatch && opts.passphrase != null;
    if (wrongPass) D.pass = "";                    // ready for the next try
    render();
    if (wrongPass) $("#dpass").focus();
    return false;
  }
  if (work.cancel) return false;
  busyStop();
  const name = D.file.fromText ? "decrypted.txt" : c.decryptedName(D.file.name);
  const img = c.imageType(out); const text = img || !c.isPlainTextName(name) ? null : c.asText(out);
  const item = { classic: D.info === "key" || D.info === "mixed", name, bytes: out, text, image: img ? URL.createObjectURL(new Blob([out], { type: img })) : null, saved: false, time: timeNow(), fresh: true };
  S.hist.dec.unshift(item);
  if (opts.identities) forgetPastedSecret();   // a key pasted to open this file isn't needed on the clipboard now
  S.notice = null;
  D.result = item; D.reveal = false; D.file = null; D.info = null; D.text = ""; D.pass = ""; D.ids = ""; D.show = false; D.err = "";
  S.work = null; D.screen = "done"; render(); return true;
}
function decDone() {
  const it = S.dec.result;
  const close = () => { S.dec.screen = "home"; S.dec.reveal = false; render(); };
  const viewable = !!it.image || it.text != null;
  const hidden = viewable && !S.dec.reveal;
  const preview = hidden
    ? h("button", { class: "preview veil", type: "button", onclick: () => { S.dec.reveal = true; render(); } },
        h("span", { class: "vc" }, icon("eye"), h("strong", {}, "Tap to view"), h("span", { class: "muted" }, it.image ? "The photo stays hidden until you tap." : "The text stays hidden until you tap.")))
    : it.image ? h("div", { class: "preview" }, h("img", { src: it.image, alt: "Preview of " + it.name }))
    : it.text != null ? h("div", { class: "preview" }, h("pre", { tabindex: "0" }, it.text.length > 20000 ? it.text.slice(0, 20000) + "\n…" : it.text))
    : h("div", { class: "preview", style: "min-height:140px;color:var(--mute)" }, h("div", { style: "display:grid;justify-items:center;gap:8px" }, icon("file"), "No preview for this kind of file"));
  const nameEl = h("div", { class: "n", style: "font-size:17px;color:var(--hi)" }, it.name);
  if (it.fresh) { it.fresh = false; decodeIn([[nameEl, it.name]]); }
  return h("div", { class: "screen" }, appBar("Decrypted", { close }),
    h("main", { class: "body" }, preview,
      it.classic ? h("p", { class: "support warn", style: "margin:0" }, "This file was locked to a classic key, which may not keep it safe in the long term. Encrypt it again with a post-quantum key, and delete the old file.") : null,
      h("div", { class: "rt" }, nameEl, h("div", { class: "d" }, c.fmtBytes(it.bytes.length) + (it.saved ? " · saved" : ""))),
      h("div", { class: "btns" },
        h("button", { class: "btn " + (it.saved ? "tonal" : "fill"), type: "button", onclick: async () => {
          if (await saveFile(it.name, it.bytes)) { it.saved = true; it.err = ""; render(); }
        } }, icon(it.saved ? "check" : "save", true), it.saved ? "Saved" : "Save"),
        canShare ? h("button", { class: "btn", type: "button", onclick: () => { if (shareFile(it.name, it.bytes) === "big") { it.err = TOO_BIG_TO_SHARE; render(); } } }, icon("share", true), "Share") : null,
        it.text != null ? copyBtn("decrypted", () => copyText(it.text, true)) : null,
        viewable && !hidden ? h("button", { class: "btn", type: "button", onclick: () => { S.dec.reveal = false; render(); } }, icon("eyeOff", true), "Hide") : null),
      it.err ? h("p", { class: "err", role: "alert", style: "margin:0" }, it.err) : null,
      h("p", { class: "muted", style: "margin:0" }, "Wiped when the phone locks or you leave Tyst.")),
    bottom(h("button", { class: "btn", type: "button", onclick: close }, "Done")));
}

/* ---------- Keys ---------- */
const haveKeyBtn = () => h("button", { class: "btn", type: "button", style: "border:0;margin-top:4px;min-height:44px", onclick: () => { S.sheet = { kind: "addkey" }; render(); } }, "I already have a key");
function keyIntro(asHelp) {
  return h("div", { class: "screen" },
    asHelp ? appBar("How keys work", { back: () => { S.overlay = null; render(); } }) : appBar("Your keys", { action: aboutBtn() }),
    h("main", { class: "body" }, asHelp ? null : noticeBar(),
      h("h1", { class: "h" }, "Let people send you encrypted files"),
      h("ol", { class: "ol" },
        h("li", {}, h("span", { class: "num" }, "1"), h("span", {}, h("b", {}, "Make your key"), h("span", {}, "A public half to share, a secret half to keep."))),
        h("li", {}, h("span", { class: "num" }, "2"), h("span", {}, h("b", {}, "Share the public key"), h("span", {}, "It can only lock files for you, so it's safe to send."))),
        h("li", {}, h("span", { class: "num" }, "3"), h("span", {}, h("b", {}, "Open what they send"), h("span", {}, "Open their .age file in Decrypt. Tyst picks your key.")))),
      h("p", { class: "muted" }, "Only locking your own files? Use a passphrase instead.")),
    asHelp ? null : bottom(h("button", { class: "btn fill", type: "button", onclick: () => { S.sheet = { kind: "newkey" }; render(); } }, "Make my key"),
      haveKeyBtn()),
    asHelp ? null : nav());
}
function keyCard(k) {
  const pubShort = k.pub.slice(0, k.pq ? 16 : 14) + "…" + k.pub.slice(-10);
  const pubEl = h("div", { class: "mono" }, pubShort);
  const fresh = k.fresh; k.fresh = false;
  const backup = async how => {
    const ok = how === "copy" ? await copyText(k.id, true) : await saveFile((k.name || "key").replace(/[^\w.-]+/g, "-").toLowerCase() + ".txt", c.keyFile(k, k.created));
    if (ok) { k.backedUp = true; k.backupNote = how === "copy" ? "Copied. Paste it into your password manager." : "Saved. Keep the file out of folders that sync to the cloud."; render(); }
    else if (how === "copy") { k.backupNote = "Copying is blocked here."; render(); }
  };
  const card = h("div", { class: "card" + (k.open ? " open" : "") });
  const toggle = () => { k.open = !k.open; card.classList.toggle("open", k.open); head.setAttribute("aria-expanded", String(k.open)); };
  const nameEl = h("div", { class: "n", style: "font-size:17px;color:var(--hi);font-weight:600" }, k.name);
  if (fresh) { card.classList.add("arrive"); decodeIn([[nameEl, k.name]]); }
  const head = h("button", { class: "kh", type: "button", "aria-expanded": String(!!k.open), onclick: toggle },
    h("div", { class: "rt" }, nameEl,
      h("div", { class: "d" }, (k.pq ? "Post-quantum" : "Classic") + (k.added ? " · added " : " · made ") + k.time),
      k.backedUp ? h("span", { class: "tag" }, icon("check", true), "Backed up") : h("span", { class: "tag warn" }, icon("warn", true), "Not backed up")),
    h("span", { class: "chev" }, icon("chev")));
  card.append(head, h("div", { class: "acc" }, h("div", {},
    h("div", { class: "pad", style: "padding-top:4px" },
      k.pq ? null : h("p", { class: "support warn", style: "margin:0 0 8px" }, "Classic key: may not keep files safe in the long term. Make a new key, and re-encrypt files locked to this one with it."),
      h("div", { class: "btns" }, icon("unlock"), h("b", { style: "color:var(--hi)" }, "Public key"), h("span", { class: "muted" }, "· share freely")),
      pubEl,
      h("div", { class: "btns" },
        canShare ? h("button", { class: "btn fill", type: "button", onclick: () => shareText(k.pub) }, icon("share", true), "Share") : null,
        copyBtn("pub:" + k.pub, () => copyText(k.pub), "btn" + (canShare ? "" : " fill")))),
    // The secret half gets a box of its own, in red, so it never looks like the half you hand out.
    h("section", { class: "secret", "aria-label": "Secret key" },
      h("div", { class: "btns" }, icon("lock"), h("b", {}, "Secret key"), h("span", {}, "· keep private")),
      h("p", { style: "margin:0" }, "Anyone who has it can open your files. Keep it only in your password manager."),
      k.showSecret ? h("div", { class: "mono sec" }, k.id) : null,
      k.backedUp ? h("span", { class: "tag" }, icon("check", true), "Backed up")
        : h("div", { class: "btns" }, h("span", { class: "tag warn" }, icon("warn", true), "Not backed up yet"), h("span", { class: "support warn" }, "Tyst forgets it when the phone locks.")),
      k.backupNote ? h("p", { class: /blocked/.test(k.backupNote) ? "err" : "support", role: "status", style: "margin:0" }, k.backupNote) : null,
      h("div", { class: "btns" },
        h("button", { class: "btn", type: "button", onclick: () => backup("copy") }, "Copy to password manager"),
        h("button", { class: "btn", type: "button", onclick: () => backup("file") }, "Save as file"),
        h("span", { style: "flex:1" }),
        h("button", { class: "ib", type: "button", "aria-label": "More options for " + k.name, onclick: () => { S.sheet = { kind: "keyopts", k }; render(); } }, icon("more")))))));
  return card;
}
function keysScreen() {
  if (!S.keys.length) return keyIntro(false);
  const help = h("button", { class: "ib", type: "button", "aria-label": "How keys work", onclick: () => { S.overlay = "keyhelp"; render(); } }, icon("help"));
  return h("div", { class: "screen" }, appBar("Your keys", { action: help }),
    h("main", { class: "body" }, noticeBar(), S.keys.map(keyCard),
      S.keys.length > 1 ? h("p", { class: "muted" }, "Tap a key to open or close it.") : null),
    bottom(h("button", { class: "btn fill", type: "button", onclick: () => { S.sheet = { kind: "newkey" }; render(); } }, "New key"), haveKeyBtn()),
    nav());
}
// A new key goes in at the top, closed; its card shows whether it still needs backing up.
function placeKey(k, name, extra) {
  Object.assign(k, { n: ++keySeq, created: new Date(), time: timeNow(), showSecret: false, fresh: true, open: false }, extra);
  k.name = name || (keySeq === 1 ? "My key" : "Key " + keySeq);
  S.keys.unshift(k); S.sheet = null; S.notice = null; S.tab = "keys"; render();
}
// The button decodes while the work runs, as Encrypt and Decrypt do, for at least MIN_WORK.
async function whileWorking(btn, plain, work) {
  const label = btn.textContent;
  busyStart(btn, plain, plain, null);
  const t0 = performance.now();
  try { return await work(); }
  finally {
    const rest = MIN_WORK() - (performance.now() - t0); if (rest > 0) await sleep(rest);
    busyStop();
    // If the screen stays (say, a mistyped key), the button goes back to normal.
    btn.textContent = label; btn.disabled = false; btn.removeAttribute("aria-busy"); btn.removeAttribute("aria-label");
  }
}
async function makeKey(name, pq, btn) {
  const w = wipes;
  const k = await whileWorking(btn, "Making key…", () => Crypto.newKey(pq));
  if (w !== wipes) return;
  placeKey(k, name, { pq, backedUp: false });
}

/* ---------- sheets ---------- */
function sheet() {
  const s = S.sheet; if (!s) return null;
  const close = () => { S.sheet = null; render(); };
  let content;
  if (s.kind === "newkey") {
    const name = h("input", { id: "keyname", type: "text", value: S.keys.length ? "Key " + (keySeq + 1) : "My key", autocapitalize: "words" });
    // Post-quantum only: age itself no longer considers classic (X25519) keys safe for the long term,
    // and NIST deprecated elliptic curves under 384 bits (incl. P-256, Ed25519) on 30 Dec 2026.
    content = [h("h2", { class: "h" }, "Make a key"),
      h("div", {}, h("div", { class: "field" }, h("label", { for: "keyname" }, "Name"), name), h("div", { class: "support" }, "Only shown in Tyst, to tell your keys apart.")),
      h("p", { class: "muted", style: "margin:0" }, "A post-quantum key, made to keep files safe in the long term. Senders need Tyst or age 1.3 or newer."),
      h("button", { class: "btn fill", type: "button", style: "min-height:54px", onclick: e => makeKey(name.value.trim(), true, e.currentTarget) }, "Make key"),
      h("button", { class: "btn", type: "button", style: "border:0", onclick: close }, "Cancel")];
  } else if (s.kind === "addkey") {
    const name = h("input", { id: "addname", type: "text", value: S.keys.length ? "Key " + (keySeq + 1) : "My key", autocapitalize: "words" });
    let secret = "", show = false;
    const err = h("p", { class: "err", role: "alert" });
    const field = () => passField("addsecret", secret, show, v => { secret = v; err.textContent = ""; }, () => { show = !show; const f = field(); $("#addsecret").closest(".field").replaceWith(f); $("#addsecret").focus(); }, "Secret key");
    content = [h("h2", { class: "h" }, "Add a key you have"),
      h("p", { class: "lead", style: "margin:0" }, "Paste the secret key from your password manager. Tyst works out its public key, and forgets both when it wipes, like any key."),
      field(),
      h("div", { class: "chips" }, h("button", { class: "chip", type: "button", onclick: async () => {
        const t = await pasteText(); if (!t) { err.textContent = EMPTY_CLIP; return; }
        secret = t; err.textContent = ""; const f = field(); $("#addsecret").closest(".field").replaceWith(f);
      } }, icon("paste", true), "Paste")),
      h("div", {}, h("div", { class: "field" }, h("label", { for: "addname" }, "Name"), name), h("div", { class: "support" }, "Only shown in Tyst, to tell your keys apart.")),
      err,
      h("button", { class: "btn fill", type: "button", style: "min-height:54px", onclick: async e => {
        const w = wipes;
        const r = await whileWorking(e.currentTarget, "Adding key…", () => c.keyFromSecret(secret));
        if (w !== wipes) return;
        if (r.error) { err.textContent = r.error; return; }
        if (S.keys.some(k => k.id === r.id)) { err.textContent = "That key is already in Tyst."; return; }
        S.removed = S.removed.filter(x => x.pub !== r.pub);
        forgetPastedSecret();
        placeKey(r, name.value.trim(), { added: true, backedUp: true });
      } }, "Add key"),
      h("button", { class: "btn", type: "button", style: "border:0", onclick: close }, "Cancel")];
  } else if (s.kind === "keyopts") {
    // No copying here: each half of the key is copied only from its own labelled part of the card,
    // so the secret key can't be picked by mistake for the public one.
    const k = s.k;
    content = [h("h2", { class: "h" }, k.name), h("div", { class: "menu" },
      h("button", { type: "button", onclick: () => { k.showSecret = !k.showSecret; close(); } }, icon(k.showSecret ? "eyeOff" : "eye"), k.showSecret ? "Hide secret key" : "Show secret key"),
      h("button", { type: "button", class: "danger", onclick: () => { S.sheet = { kind: "removekey", k }; render(); } }, icon("trash"), "Remove key"))];
  } else if (s.kind === "removekey") {
    const k = s.k;
    content = [h("h2", { class: "h" }, `Remove ${k.name}?`),
      h("p", { class: "lead", style: "margin:0" }, k.backedUp
        ? "You've backed up its secret key, so you can add it back by pasting it when you decrypt."
        : "Its secret key isn't backed up. Files locked to this key can't be opened once it's removed."),
      h("button", { class: "btn fill danger", type: "button", style: "min-height:54px", onclick: () => {
        S.keys = S.keys.filter(x => x !== k); S.enc.recips = S.enc.recips.filter(r => r.key !== k.pub);
        S.removed.push({ pub: k.pub, name: k.name, backedUp: k.backedUp });
        forgetCopied(k.id, k.pub);
        close(); snack("Key removed");
      } }, "Remove"),
      h("button", { class: "btn", type: "button", style: "border:0", onclick: close }, "Cancel")];
  } else if (s.kind === "incoming") {
    content = [h("h2", { class: "h" }, s.title),
      h("p", { class: "lead", style: "margin:0" }, s.lead),
      h("button", { class: "btn fill", type: "button", style: "min-height:54px", onclick: () => { S.sheet = null; s.apply(); render(); } }, s.yes),
      h("button", { class: "btn", type: "button", style: "border:0", onclick: () => { if (s.discard) s.discard(); close(); } }, s.no)];
  } else if (s.kind === "encopts") {
    const it = s.it;
    content = [h("h2", { class: "h" }, it.isText ? "Text message" : it.name), h("div", { class: "menu" },
      !it.isText ? h("button", { type: "button", onclick: async () => { S.sheet = null; if (await copyText(it.armored)) { it.copied = true; it.err = ""; } else it.err = "Copying is blocked here."; render(); } }, icon("copy"), "Copy as text") : null,
      it.isText ? h("button", { type: "button", onclick: async () => { S.sheet = null; if (await saveFile("message.txt.age", it.bytes)) it.saved = true; render(); } }, icon("save"), "Save as .age file") : null)];
  }
  return h("div", { class: "scrim", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("section", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": ({ newkey: "Make a key", addkey: "Add a key you have", removekey: "Remove key", incoming: s.title })[s.kind] || "Options" }, h("div", { class: "grab", "aria-hidden": "true" }), content));
}

/* ---------- About and licenses ---------- */
const REPO = "https://github.com/PeskyMiller/tyst";
// Amiga-style line-art header (FIGlet "Larry 3D" letters).
const LOGO = [" ______  __    __  ____    ______", "/\\__  _\\/\\ \\  /\\ \\/\\  _`\\ /\\__  _\\", "\\/_/\\ \\/\\ `\\`\\\\/'/\\ \\,\\L\\_\\/_/\\ \\/", "   \\ \\ \\ `\\ `\\ /'  \\/_\\__ \\  \\ \\ \\", "    \\ \\ \\  `\\ \\ \\    /\\ \\L\\ \\ \\ \\ \\", "     \\ \\_\\   \\ \\_\\   \\ `\\____\\ \\ \\_\\", "      \\/_/    \\/_/    \\/_____/  \\/_/"];
function about() {
  const version = N && N.version ? N.version() : "web";
  const row = (ic, title, desc, extra) => h("div", { class: "row", style: "align-items:flex-start" }, h("div", { class: "av" }, icon(ic)), h("div", { class: "rt" }, h("div", { class: "n", style: "color:var(--hi)" }, title), h("div", { class: "d", style: "color:var(--ink)" }, desc), extra || null));
  return h("div", { class: "screen" }, appBar("About", { back: () => { S.overlay = null; render(); } }),
    h("main", { class: "body" },
      h("div", { class: "logo", role: "img", "aria-label": `Tyst, version ${version}, GPL-3.0 or later` },
        h("pre", { "aria-hidden": "true" }, h("span", { class: "art" }, LOGO.join("\n")),
          h("span", { class: "cred" }, "\n " + "-".repeat(35) + "\n" + `  -[ v${version.replace(/^v/, "")} ]-   -[ gPL-3.0+ ]-`))),
      h("p", { style: "margin:0" }, "Quiet file encryption with the age format. Everything happens on this phone: Tyst has no internet permission, and it wipes everything when the phone locks or after a minute away."),
      h("div", { class: "list" },
        row("phone", "Stays on your phone", "No internet permission, so Android itself stops Tyst from going online. Nothing is backed up or saved unless you save it."),
        row("term", "Works with the age command", "Files open with age -d on any computer, and files from age open here. Post-quantum keys need age 1.3 or newer."),
        row("code", "Open source", "Free software under the GPL-3.0. Read the code, report problems or suggest changes.", h("a", { class: "lnk", href: REPO, onclick: e => { if (N && N.openRepo) { e.preventDefault(); N.openRepo(); } } }, "github.com/PeskyMiller/tyst")),
        h("button", { class: "row", type: "button", onclick: () => { S.overlay = "licenses"; render(); } }, h("div", { class: "av" }, icon("file")),
          h("div", { class: "rt" }, h("div", { class: "n", style: "color:var(--hi)" }, "Open-source licenses"), h("div", { class: "d" }, "age-encryption, noble, scure, JetBrains Mono, VT323")), icon("chev"))),
      h("p", { class: "muted", style: "text-align:center;margin-top:8px" }, "Uses the age file format. Not affiliated with the age project.")));
}
function licenses() {
  const L = window.TYST_LICENSES || [];
  return h("div", { class: "screen" }, appBar("Open-source licenses", { back: () => { S.overlay = "about"; render(); } }),
    h("main", { class: "body" }, h("p", { class: "muted" }, "Tyst is built with these projects. Thank you to their authors."),
      L.map(l => h("details", { class: "lic" }, h("summary", {}, l.name, h("span", {}, l.license + (l.version ? " · " + l.version : ""))), h("pre", {}, l.text)))));
}

/* ---------- render ---------- */
function screen() {
  if (S.overlay === "about") return about();
  if (S.overlay === "licenses") return licenses();
  if (S.overlay === "keyhelp") return keyIntro(true);
  if (S.tab === "enc") return ({ home: encHome, lock: encLock, done: encDone })[S.enc.screen]();
  if (S.tab === "dec") return ({ home: decHome, unlock: decUnlock, done: decDone })[S.dec.screen]();
  return keysScreen();
}
// Where a screen sits, so moving deeper pushes in from the right and going back slides out to the right.
const DEPTH = { home: 0, lock: 1, unlock: 1, done: 2 };
function view() {
  if (S.overlay) return { ctx: "overlay", depth: S.overlay === "licenses" ? 2 : 1, key: "o/" + S.overlay };
  const scr = S.tab === "keys" ? "home" : S[S.tab].screen;
  return { ctx: S.tab, depth: DEPTH[scr], key: S.tab + "/" + scr };
}
let lastView = null, lastSheet = null;
function direction(v, was) {
  if (!was || v.key === was.key || reduced()) return null;
  if (v.ctx === "overlay" || was.ctx === "overlay") {
    if (v.ctx === "overlay" && was.ctx !== "overlay") return "fwd";
    if (v.ctx !== "overlay") return "back";
    return v.depth > was.depth ? "fwd" : "back";
  }
  if (v.ctx !== was.ctx) return null;   // switching tabs is instant
  return v.depth > was.depth ? "fwd" : "back";
}
function render(opts = {}) {
  const app = $("#app"), v = view(), dir = opts.instant ? null : direction(v, lastView);
  app.querySelectorAll(".screen.leave").forEach(e => e.remove());      // finish any transition still running
  const cur = app.querySelector(".screen"), next = screen();
  if (cur && dir) {
    cur.classList.add("leave", "out-" + dir); next.classList.add("in-" + dir);
    cur.after(next);
    setTimeout(() => cur.remove(), 460);
    next.addEventListener("animationend", () => next.classList.remove("in-" + dir), { once: true });
  } else {
    const keep = cur && lastView && v.key === lastView.key ? (cur.querySelector(".body") || {}).scrollTop || 0 : 0;
    if (cur) cur.replaceWith(next); else app.prepend(next);
    const nb = next.querySelector(".body"); if (nb && keep) nb.scrollTop = keep;
  }
  // bottom sheet: animate in when it opens, out when it closes, and leave it alone otherwise
  if (S.sheet !== lastSheet) {
    const old = app.querySelector(".scrim:not(.closing)");
    if (old) { old.classList.add("closing"); setTimeout(() => old.remove(), reduced() ? 0 : 380); }
    const sh = sheet(); if (sh) app.append(sh);
    lastSheet = S.sheet;
  }
  if (!lastView || v.key !== lastView.key) hideSnack();   // a message belongs to the screen it was about
  lastView = v; placeSnack(); syncBack();
}
function syncBack() { try { N && N.setCanGoBack && N.setCanGoBack(canGoBack()); } catch {} }
function canGoBack() {
  if (S.work || S.sheet || S.overlay) return true;
  if (S.tab === "enc") return S.enc.screen !== "home";
  if (S.tab === "dec") return S.dec.screen !== "home";
  return false;
}
// Android's back gesture (called by the app). Returns true if it went back inside Tyst.
window.tystBack = () => {
  if (S.work) { S.work.onCancel(); return true; }        // back while working cancels
  if (S.sheet) { S.sheet = null; render(); return true; }
  if (S.overlay === "licenses") { S.overlay = "about"; render(); return true; }
  if (S.overlay) { S.overlay = null; render(); return true; }
  const T = S.tab === "enc" ? S.enc : S.tab === "dec" ? S.dec : null;
  if (!T || T.screen === "home") return false;
  T.screen = "home"; T.err = ""; render(); return true;
};

/* ---------- files shared to Tyst from other apps ---------- */
// Something that would replace or add to work already in Tyst asks first.
const ask = (title, lead, yes, no, apply, discard) => { S.sheet = { kind: "incoming", title, lead, yes, no, apply, discard }; };
let receiving = null;   // the AbortController of a share being received, so a wipe can stop it
window.tystIncoming = list => {
  if (S.work) { snack("Finish what you're doing, then share again"); return; }
  if (receiving) { snack("Still receiving the last share. Try again in a moment."); return; }
  const w = wipes, abort = new AbortController();
  receiving = abort;
  const files = [], failed = [], noSize = []; let text = null, textTooBig = false;
  S.overlay = null; S.sheet = null;
  (async () => {
    const big = (list || []).some(x => x.size >= BIG);
    if (big) snack("Receiving the shared file…");
    for (const x of list || []) {
      if (w !== wipes) break;
      if (x.text != null) { text = x.text; continue; }
      if (x.error === "no size") { noSize.push(x.name); continue; }
      if (x.error === "text too large") { textTooBig = true; continue; }
      if (!x.url) { failed.push(x.name); continue; }
      try {
        // The app hands the file over at a one-time private address, as raw bytes. It fails the transfer
        // if the file isn't exactly the size it said, so a file cut short never gets this far.
        const r = await fetch(x.url, { signal: abort.signal });
        if (!r.ok) throw new Error();
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes.length !== x.size) { bytes.fill(0); throw new Error(); }   // checked here too
        files.push(asBytesFile(x.name, bytes));
      } catch { failed.push(x.name); }
    }
    receiving = null;
    const discardAll = () => { for (const f of files) f.bytes.fill(0); };
    if (w !== wipes) { discardAll(); return; }
    // Something started while the file was arriving: don't drop it into the middle of that.
    if (S.work) { discardAll(); snack("Finish what you're doing, then share again"); return; }
    const checked = await Promise.all(files.map(async f => { const b = await f.read(); try { c.detectLock(b); return true; } catch { return false; } }));
    const discard = discardAll;
    if (files.length && checked.every(Boolean)) {
      S.tab = "dec"; S.dec.screen = "home"; S.dec.src = "file";
      const open = async () => {
        await chooseDecFile(files[0]);
        if (files.length > 1) { S.notice = "Opened the first of " + files.length + " files. Share the others one at a time."; render(); }
      };
      if (S.dec.file) { ask("Replace the file you're decrypting?", `${files[0].name} was opened in Tyst, but ${S.dec.file.name || "another file"} is already waiting to be decrypted.`, "Replace it", "Keep mine", open, discard); render(); }
      else await open();
    } else if (files.length) {
      S.tab = "enc"; S.enc.screen = "home"; S.enc.src = "file";
      const add = () => { S.enc.files.push(...files); };
      if (S.enc.files.length) ask(`Add ${plural(files.length, "file", "files")}?`, `${plural(S.enc.files.length, "file is", "files are")} already waiting to be encrypted. Add ${files.length === 1 ? files[0].name : "these"} to them?`, "Add", "Don't add", add, discard);
      else add();
      render();
    } else if (text != null) {
      if (/-----BEGIN AGE ENCRYPTED FILE-----/.test(text)) {
        S.tab = "dec"; S.dec.screen = "home"; S.dec.src = "text";
        const put = () => { S.dec.text = text.trim(); };
        if (S.dec.text && S.dec.text.trim() !== text.trim()) ask("Replace the pasted text?", "Another app shared encrypted text to Tyst, but there's already encrypted text waiting to be decrypted.", "Replace it", "Keep mine", put);
        else put();
      } else {
        S.tab = "enc"; S.enc.screen = "home"; S.enc.src = "text";
        const put = () => { S.enc.text = text; };
        if (S.enc.text && S.enc.text !== text) ask("Replace your text?", "Another app shared text to Tyst, but there's already text waiting to be encrypted.", "Replace it", "Keep my text", put);
        else put();
      }
      render();
    }
    const problem = noSize.length ? `Tyst couldn't check ${noSize.length === 1 ? noSize[0] : plural(noSize.length, "file", "files")} arrived complete. Save it first, then open it from Files.`
      : textTooBig ? "The shared text is over 1 MB. Share it as a file instead."
      : failed.length ? `Couldn't open ${plural(failed.length, "file", "files")}: too large (over 100 MB) or unreadable.` : null;
    if (problem) { S.notice = problem; render(); }
  })();
};

/* ---------- wipe: called by the app when the phone locks, after a minute in the background, and on close ---------- */
const WIPED = { locked: "when the phone locked.", away: "after a minute in the background.", picker: "after 5 minutes in the Save or Choose files screen." };
// The time the reason happened (the phone locked, the minute ran out), which can be long before Tyst
// is opened again and this runs.
const timeOf = at => {
  const d = Number.isFinite(at) && at <= Date.now() ? new Date(at) : new Date();
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + t;
};
// Whether a wipe would take away anything the user could see or was in the middle of.
function hasAnything() {
  const E = S.enc, D = S.dec;
  return !!(S.keys.length || S.hist.enc.length || S.hist.dec.length || S.work || receiving ||
    E.files.length || E.text || E.pass || E.recips.length || E.result ||
    D.file || D.text || D.pass || D.ids || D.result ||
    [...document.querySelectorAll("textarea, input[type=password], input[type=text]:not(#keyname):not(#addname)")].some(el => el.value));
}
// [secretCopied]: Tyst also cleared a secret it had copied to the clipboard.
window.tystWipe = (reason, at, secretCopied) => {
  const had = hasAnything() || secretCopied === true || !!(S.sheet && S.sheet.discard), before = S.notice;
  wipes++;
  // Shared files waiting on an "Add?" or "Replace?" question: zero their bytes too.
  if (S.sheet && typeof S.sheet.discard === "function") { try { S.sheet.discard(); } catch {} }
  if (receiving) { receiving.abort(); receiving = null; }
  if (S.work) { S.work.cancel = true; busyStop(); }
  Crypto.reset();
  forget(S.hist.enc); forget(S.hist.dec);
  if (S.dec.result) forget([S.dec.result]);
  if (S.enc.result) forget(S.enc.result.items);
  if (S.dec.file && S.dec.file.raw) S.dec.file.raw.fill(0);
  for (const f of S.enc.files) if (f.bytes) f.bytes.fill(0);
  Object.assign(S, fresh(), { tab: S.tab });
  keySeq = 0;
  // Only say so when something went: a note after every unlock would soon be ignored. An earlier
  // note that's still showing stays.
  // "slept": the phone locked while Tyst was away, at a time Tyst can't know, so no time is given.
  S.notice = !had ? before : reason === "slept" ? "Tyst wiped everything because the phone locked while Tyst was in the background."
    : `Tyst wiped everything at ${timeOf(at)}, ` + (WIPED[reason] || "as it closed.");
  for (const el of document.querySelectorAll("input,textarea")) el.value = "";
  render({ instant: true });
};
// Android closed Tyst in the background and it started again: say so, so missing results aren't a mystery.
const RESTARTED = {
  background: "Android closed Tyst in the background, so everything from before is gone.",
  crashed: "Tyst ran out of memory and started again, so everything from before is gone. Try a smaller file.",
};
// No time here: Tyst can't tell when Android closed it, only that it did.
window.tystNotice = kind => { if (RESTARTED[kind]) { S.notice = RESTARTED[kind]; render({ instant: true }); } };

/* ---------- keyboard: hide the navigation bar while typing ---------- */
const isField = el => el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["file", "radio"].includes(el.type)));
document.addEventListener("focusin", e => { if (isField(e.target)) document.body.classList.add("typing"); });
document.addEventListener("focusout", () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove("typing"); }, 0));
// Stray drops outside a drop zone must not open the file in place of the app.
for (const ev of ["dragover", "drop"]) window.addEventListener(ev, e => { if (!e.target.closest || !e.target.closest(".zone")) e.preventDefault(); });

render();
