import * as c from "./core.js";

const $ = s => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, ""); else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : String(k));
  return el;
}

const S = { tab: "enc", encSrc: "file", encMethod: "pass", decSrc: "file", encFiles: [], decFiles: [], encOut: [], decOut: [], keys: [] };
let dl = null, dlState = "pending";

/* ---------- tabs and toggles ---------- */
function setTab(t) {
  if (S.tab !== t) window.scrollTo(0, 0);
  S.tab = t;
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", b.dataset.tab === t);
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== t;
}
for (const b of document.querySelectorAll("[data-tab]")) b.addEventListener("click", () => setTab(b.dataset.tab));

function bindSeg(name, onchange) {
  for (const b of document.querySelectorAll(`[data-seg="${name}"] button`)) b.addEventListener("click", () => {
    for (const o of b.parentElement.children) o.setAttribute("aria-pressed", o === b);
    onchange(b.dataset.v);
  });
}
function setSeg(name, v) { for (const o of document.querySelectorAll(`[data-seg="${name}"] button`)) o.setAttribute("aria-pressed", o.dataset.v === v); }
function showWhen() {
  $("#encFileBox").hidden = S.encSrc !== "file"; $("#encTextBox").hidden = S.encSrc !== "text";
  $("#encPassBox").hidden = S.encMethod !== "pass"; $("#encKeyBox").hidden = S.encMethod !== "keys";
  $("#decFileBox").hidden = S.decSrc !== "file"; $("#decTextBox").hidden = S.decSrc !== "text";
  cliHints();
}
bindSeg("encSrc", v => { S.encSrc = v; showWhen(); });
bindSeg("encMethod", v => { S.encMethod = v; showWhen(); checkEnc(); });
bindSeg("decSrc", v => { S.decSrc = v; showWhen(); });

/* ---------- file pickers ---------- */
for (const ev of ["dragover", "drop"]) window.addEventListener(ev, e => { if (!e.target.closest || !e.target.closest(".zone")) e.preventDefault(); });
function dropzone(zoneSel, inputSel, list, render) {
  const z = $(zoneSel), inp = $(inputSel);
  inp.addEventListener("change", () => { list.push(...inp.files); inp.value = ""; render(); });
  z.addEventListener("dragover", e => { e.preventDefault(); z.classList.add("over"); });
  z.addEventListener("dragleave", () => z.classList.remove("over"));
  z.addEventListener("drop", e => { e.preventDefault(); z.classList.remove("over"); list.push(...e.dataTransfer.files); render(); });
}
function fileList(sel, list, render) {
  const ul = $(sel); ul.replaceChildren(...list.map((f, i) => h("li", {},
    h("span", { class: "fn" }, f.name), h("span", { class: "sz" }, c.fmtBytes(f.size)),
    h("button", { class: "x", type: "button", "aria-label": "Remove " + f.name, onclick: () => { list.splice(i, 1); render(); } }, "×"))));
  ul.hidden = !list.length;
}
const renderEncFiles = () => { fileList("#encList", S.encFiles, renderEncFiles); cliHints(); };
const renderDecFiles = () => { fileList("#decList", S.decFiles, renderDecFiles); cliHints(); };
dropzone("#encZone", "#encInput", S.encFiles, renderEncFiles);
dropzone("#decZone", "#decInput", S.decFiles, renderDecFiles);

/* ---------- show / hide secrets ---------- */
for (const b of document.querySelectorAll("[data-reveal]")) b.addEventListener("click", () => {
  const ids = b.dataset.reveal.split(","); const show = b.getAttribute("aria-pressed") !== "true";
  for (const id of ids) document.getElementById(id).type = show ? "text" : "password";
  b.setAttribute("aria-pressed", show); b.textContent = show ? "Hide" : "Show";
});
$("#copyPass").addEventListener("click", async () => {
  const inp = $("#pass1"), btn = $("#copyPass"), v = inp.value;
  if (!v) { $("#encHint").textContent = "Nothing to copy yet. Type a passphrase or tap Suggest."; $("#encHint").className = "hint warn"; return; }
  if (await copyText(v, true)) { btn.textContent = "Copied"; setTimeout(() => (btn.textContent = "Copy"), 2000); }
  else {
    inp.type = "text"; inp.focus(); inp.select();
    $("#encHint").textContent = "Copying is blocked in this view. The passphrase is selected: long-press it to copy."; $("#encHint").className = "hint warn";
  }
});
$("#suggest").addEventListener("click", () => {
  const p = c.suggestPassphrase(); $("#pass1").value = p; $("#pass2").value = p;
  $("#pass1").type = "text"; $("#pass2").type = "text";
  const r = document.querySelector('[data-reveal="pass1,pass2"]'); r.setAttribute("aria-pressed", "true"); r.textContent = "Hide";
  checkEnc();
});

/* ---------- validation hints ---------- */
function checkEnc() {
  const msg = $("#encHint"); msg.textContent = ""; msg.className = "hint";
  if (S.encMethod === "pass") {
    const a = $("#pass1").value, b = $("#pass2").value;
    if (a && b && a !== b) { msg.textContent = "The two passphrases don't match."; msg.className = "hint bad"; }
    else if (a && a.length < 12) { msg.textContent = "Short passphrases can be guessed offline. Try Suggest for a strong one."; msg.className = "hint warn"; }
  } else {
    const r = c.parseRecipients($("#recips").value);
    const pq = r.filter(x => x.startsWith("age1pq1")).length;
    if (pq && pq < r.length) { msg.textContent = "Post-quantum and classic keys can't be mixed in one file."; msg.className = "hint bad"; }
  }
}
for (const id of ["pass1", "pass2", "recips"]) $("#" + id).addEventListener("input", () => { checkEnc(); cliHints(); });

/* ---------- equivalent age commands ---------- */
function cliHints() {
  const f = S.encSrc === "file" ? (S.encFiles[0] ? S.encFiles[0].name : "notes.txt") : "message.txt";
  const q = s => /^[\w.\-\/]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, "\\$1")}"`;
  const r = c.parseRecipients($("#recips").value)[0];
  $("#encCli").textContent = S.encMethod === "pass"
    ? `age -p -a -o ${q(f + ".age.txt")} ${q(f)}`
    : `age -a -r ${r ? (r.length > 30 ? r.slice(0, 18) + "…" : r) : "age1…"} -o ${q(f + ".age.txt")} ${q(f)}`;
  const g = S.decSrc === "file" && S.decFiles[0] ? S.decFiles[0].name : "notes.txt.age.txt";
  const hasKey = c.parseIdentities($("#ids").value).length;
  $("#decCli").textContent = `age -d ${hasKey ? "-i key.txt " : ""}-o ${q(c.decryptedName(g))} ${q(g)}`;
}
$("#ids").addEventListener("input", cliHints);

/* ---------- saving ---------- */
function saveBtn(filename, data, note) {
  const b = h("button", { class: "btn ghost", type: "button" }, "Save");
  const status = h("span", { class: "st", role: "status" });
  if (dlState === "none") { b.disabled = true; b.title = "Saving files isn't available in this view"; }
  b.addEventListener("click", async () => {
    if (!dl) { status.textContent = dlState === "pending" ? "Still connecting, try again in a second." : "Saving isn't available here. Use Copy, or open this page on claude.ai in a browser."; return; }
    try { await dl.save({ filename, data }); status.textContent = note || "Saved."; }
    catch (e) {
      const code = e && e.code;
      status.textContent = code === "declined" ? "Not saved." : code === "rate_limited" ? "A save prompt is already open." :
        code === "host_unavailable" ? "This app can't save files. Open the page in a browser." : "Couldn't save (" + (code || "error") + ").";
    }
  });
  return [b, status];
}
/* ---------- native bridge (Tyst Android app) ---------- */
// The app exposes window.TystNative with save(id, filename, base64), copy(text, sensitive) and version().
// Saving opens Android's "Save to" screen; the app calls window.tystSaveDone(id, ok) when it finishes.
const pendingSaves = new Map();
let saveSeq = 0;
window.tystSaveDone = (id, ok) => {
  const p = pendingSaves.get(id); if (!p) return; pendingSaves.delete(id);
  ok ? p.res({ status: "saved" }) : p.rej({ code: "declined", message: "Not saved" });
};
function toBase64(bytes) {
  let s = ""; const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
}
const nativeDownloads = {
  save({ filename, data }) {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    if (bytes.length > 256 * 1024 * 1024) return Promise.reject({ code: "too_large", message: "Files over 256 MB aren't supported yet" });
    return new Promise((res, rej) => {
      const id = String(++saveSeq); pendingSaves.set(id, { res, rej });
      try { window.TystNative.save(id, filename, toBase64(bytes)); } catch (e) { pendingSaves.delete(id); rej({ code: "unavailable", message: String(e) }); }
    });
  }
};

// Clipboard API first; some views (e.g. in-app browsers) block it, so fall back to a selected textarea + execCommand.
// In the app, copy goes through Android, which can mark secrets as sensitive so they stay hidden in clipboard previews.
async function copyText(text, sensitive = false) {
  if (c.NATIVE) { try { return !!window.TystNative.copy(text, !!sensitive); } catch { return false; } }
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.append(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand("copy"); } catch {}
  ta.remove(); return ok;
}
function copyBtn(text, label = "Copy", sensitive = false) {
  const b = h("button", { class: "btn ghost", type: "button" }, label);
  b.addEventListener("click", async () => {
    b.textContent = (await copyText(text, sensitive)) ? "Copied" : "Copy blocked, select and copy by hand";
    setTimeout(() => (b.textContent = label), 2500);
  });
  return b;
}

/* ---------- encrypt ---------- */
$("#encGo").addEventListener("click", async () => {
  const err = $("#encErr"); err.textContent = "";
  let opts;
  if (S.encMethod === "pass") {
    const a = $("#pass1").value, b = $("#pass2").value;
    if (!a) return (err.textContent = "Enter a passphrase, or use Suggest.");
    if (a !== b) return (err.textContent = "The two passphrases don't match.");
    opts = { passphrase: a };
  } else opts = { recipients: c.parseRecipients($("#recips").value) };
  const items = S.encSrc === "file" ? S.encFiles.slice() : [{ name: "message.txt", str: $("#encText").value }];
  if (S.encSrc === "file" && !items.length) return (err.textContent = "Choose or drop at least one file.");
  if (S.encSrc === "text" && !items[0].str) return (err.textContent = "Type or paste some text first.");
  const go = $("#encGo"); go.disabled = true; go.textContent = "Encrypting…";
  try {
    for (const it of items) {
      let data;
      if (it.str != null) data = it.str;
      else { try { data = new Uint8Array(await it.arrayBuffer()); } catch { throw new Error("Couldn't read " + it.name + ". Folders aren't supported: zip a folder first."); } }
      if (it.str == null && data.length !== it.size) throw new Error("Couldn't read " + it.name + ". Try choosing it again.");
      let armored;
      try { armored = await c.encryptArmored(data, opts); } catch (e) { throw new Error((items.length > 1 ? it.name + ": " : "") + (e.message || e)); }
      S.encOut.unshift({ name: it.name, armored, bin: c.NATIVE ? c.dearmor(armored) : null, isText: it.str != null, method: S.encMethod, n: opts.recipients ? opts.recipients.length : 0 });
    }
    if (S.encSrc === "file") { S.encFiles.length = 0; renderEncFiles(); }
    renderEncOut();
    reveal("#encOut .res");
  } catch (e) { err.textContent = e.message || String(e); }
  go.disabled = false; go.textContent = "Encrypt";
});
function panelTools(list, render) {
  const clear = h("button", { class: "btn ghost", type: "button" }, "Clear all");
  clear.addEventListener("click", () => { list.length = 0; render(); });
  return h("div", { class: "tools" }, dlState === "none" ? h("p", { class: "note" }, "Saving files isn't available in this view. Use Copy, or open the page on claude.ai in a browser.") : null, clear);
}
function renderEncOut() {
  const box = $("#encOut");
  if (!S.encOut.length) return box.replaceChildren(h("p", { class: "empty" }, c.NATIVE ? "Encrypted results appear here. Save gives you a standard .age file; Copy as text gives the armored version for messages." : "Encrypted results appear here. Files are saved as armored text (.age.txt), which the age command reads directly."));
  box.replaceChildren(panelTools(S.encOut, renderEncOut), ...S.encOut.map(o => {
    const fname = o.name + (c.NATIVE ? ".age" : ".age.txt");
    return h("article", { class: "res" },
      h("div", { class: "rh" }, h("span", { class: "lock", "aria-hidden": "true" }), h("strong", { class: "fn" }, fname),
        h("span", { class: "sz" }, c.fmtBytes(o.bin ? o.bin.length : o.armored.length))),
      h("p", { class: "meta" }, o.method === "pass" ? "Locked with a passphrase" : `Locked to ${o.n} key${o.n === 1 ? "" : "s"}`),
      h("pre", { class: "armor", tabindex: "0" }, o.armored.length > 1400 ? o.armored.slice(0, 1400) + "\n…" : o.armored),
      h("div", { class: "acts" }, copyBtn(o.armored, "Copy as text"), ...saveBtn(fname, o.bin || o.armored)));
  }));
}

/* ---------- decrypt ---------- */
$("#decGo").addEventListener("click", async () => {
  const err = $("#decErr"); err.textContent = "";
  const opts = { passphrase: $("#dpass").value, identities: c.parseIdentities($("#ids").value) };
  let items;
  if (S.decSrc === "file") {
    if (!S.decFiles.length) return (err.textContent = "Choose or drop an encrypted file.");
    try { items = await Promise.all(S.decFiles.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))); }
    catch { return (err.textContent = "Couldn't read one of the files. Folders aren't supported."); }
  } else {
    const t = $("#decText").value.trim();
    if (!t) return (err.textContent = "Paste the text that starts with -----BEGIN AGE ENCRYPTED FILE-----");
    items = [{ name: "", bytes: new TextEncoder().encode(t) }];
  }
  const go = $("#decGo"); go.disabled = true; go.textContent = "Decrypting…";
  try {
    for (const it of items) {
      let out;
      try { out = await c.decryptAny(it.bytes, opts); } catch (e) { throw new Error((items.length > 1 ? it.name + ": " : "") + (e.message || e)); }
      S.decOut.unshift({ name: c.decryptedName(it.name), bytes: out, text: c.asText(out) });
    }
    if (S.decSrc === "file") { S.decFiles.length = 0; renderDecFiles(); }
    renderDecOut();
    reveal("#decOut .res");
  } catch (e) { err.textContent = e.message || String(e); }
  go.disabled = false; go.textContent = "Decrypt";
});
function renderDecOut() {
  const box = $("#decOut");
  if (!S.decOut.length) return box.replaceChildren(h("p", { class: "empty" }, "Decrypted results appear here. Reload the page to clear everything."));
  box.replaceChildren(panelTools(S.decOut, renderDecOut), ...S.decOut.map(o => {
    const plan = c.savePlan(o.name, o.bytes);
    return h("article", { class: "res" },
      h("div", { class: "rh" }, h("span", { class: "open", "aria-hidden": "true" }), h("strong", { class: "fn" }, o.name), h("span", { class: "sz" }, c.fmtBytes(o.bytes.length))),
      o.text != null ? h("pre", { class: "plain", tabindex: "0" }, o.text.length > 4000 ? o.text.slice(0, 4000) + "\n…" : o.text) : h("p", { class: "meta" }, "Binary file, ready to save."),
      plan.zipped ? h("p", { class: "meta" }, `This file type can't be saved directly here, so it's wrapped in ${plan.filename}. Unzip it to get ${o.name}.`) : null,
      h("div", { class: "acts" }, o.text != null ? copyBtn(o.text, "Copy", true) : null, ...saveBtn(plan.filename, plan.data)));
  }));
}

/* ---------- keys ---------- */
async function makeKey(pq) {
  const k = await c.newKey(pq); k.pq = pq; k.created = new Date(); k.shown = false; S.keys.unshift(k); renderKeys(); reveal("#keyOut .res");
}
$("#kClassic").addEventListener("click", () => makeKey(false));
$("#kPq").addEventListener("click", () => makeKey(true));
function renderKeys() {
  const box = $("#keyOut");
  if (!S.keys.length) return box.replaceChildren(h("p", { class: "empty" }, "New keys appear here. They exist only in this page until you copy or save them."));
  box.replaceChildren(panelTools(S.keys, renderKeys), ...S.keys.map(k => {
    const sec = h("code", { class: "secret" + (k.shown ? "" : " masked") }, k.shown ? k.id : k.id.slice(0, k.pq ? 18 : 15) + "••••••••••••••••");
    const show = h("button", { class: "btn ghost", type: "button", "aria-pressed": String(k.shown) }, k.shown ? "Hide" : "Show");
    show.addEventListener("click", () => { k.shown = !k.shown; renderKeys(); });
    const use = h("button", { class: "btn ghost", type: "button" }, c.NATIVE ? "Use in Tyst" : "Use in this page");
    use.addEventListener("click", () => {
      const r = $("#recips"); if (!r.value.includes(k.pub)) r.value = (r.value.trim() ? r.value.trim() + "\n" : "") + k.pub;
      const i = $("#ids"); if (!i.value.includes(k.id)) i.value = (i.value.trim() ? i.value.trim() + "\n" : "") + k.id;
      S.encMethod = "keys"; setSeg("encMethod", "keys"); showWhen(); checkEnc();
      use.textContent = "Added to Encrypt and Decrypt";
    });
    return h("article", { class: "res key" },
      h("div", { class: "rh" }, h("strong", {}, k.pq ? "Post-quantum key" : "Classic key"),
        h("span", { class: "sz" }, k.created.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))),
      h("p", { class: "lbl" }, "Public key, safe to share"),
      h("code", { class: "pub" + (k.pq ? " long" : "") }, k.pub),
      h("div", { class: "acts" }, copyBtn(k.pub, "Copy public key")),
      h("p", { class: "lbl sec" }, "Secret key, keep private"),
      sec,
      h("div", { class: "acts" }, show, copyBtn(k.id, "Copy secret key", true), ...saveBtn(k.pq ? "age-pq-key.txt" : "age-key.txt", c.keyFile(k, k.created), "Saved. Store it somewhere safe, like 1Password."), use));
  }));
}

/* scroll a fresh result into view on phones, where it sits below the form */
function reveal(sel) { if (matchMedia("(max-width: 860px)").matches) { const el = $(sel); if (el) el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); } }

/* hide the bottom tab bar while the keyboard is up (a text field has focus) */
const isField = el => el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && el.type !== "file"));
document.addEventListener("focusin", e => { if (isField(e.target)) document.body.classList.add("typing"); });
document.addEventListener("focusout", () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove("typing"); }, 0));

/* ---------- boot ---------- */
showWhen(); renderEncOut(); renderDecOut(); renderKeys(); checkEnc();
$("#ver").textContent = c.LIB_VERSION;
if (c.NATIVE) { try { $("#appver").textContent = "Tyst " + window.TystNative.version(); } catch {} }
function connect(tries) {
  if (c.NATIVE) { dl = nativeDownloads; dlState = "ok"; renderEncOut(); renderDecOut(); renderKeys(); return; }
  const cl = window.claude;
  if (cl && cl.use) cl.use("downloads").then(x => { dl = x; dlState = x ? "ok" : "none"; renderEncOut(); renderDecOut(); renderKeys(); }, () => { dlState = "none"; });
  else if (tries > 0) setTimeout(() => connect(tries - 1), 700);
  else dlState = "none";
}
connect(4);
