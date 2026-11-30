// Tyst's device tests: what the test sheet asks a person to check on a phone, run on an emulator.
// Each check names the sheet rows it covers. Results go to e2e-out/ (log, results.json, screenshots).
import fs from "node:fs";
import * as age from "../web/node_modules/age-encryption/dist/index.js";
import {
  connect, start, attach, pg, sh, sleep, L, home, lock, unlock, openFromIcon, clock, hm, shot, log, check, expect,
  text, note, click, tab, textResult, hasResult, tapUi, uiHas, mediaFile, shareIn, openWith, results, OUT, PKG,
} from "./lib.mjs";

const only = process.env.E2E_ONLY ? new RegExp(process.env.E2E_ONLY) : null;
const run = (id, rows, title, fn) => (!only || only.test(id)) ? check(id, rows, title, fn) : null;
const PASS = "correct horse battery staple 42";

const device = await connect();
log("device:", await sh("getprop ro.product.model"), "Android", await sh("getprop ro.build.version.release"), "| Tyst", await sh(`dumpsys package ${PKG} | grep versionName`));
await sh("settings put system screen_off_timeout 1800000");   // the emulator shouldn't lock by itself
await sh("locksettings set-disabled true").catch(() => {});

// Files to share and open, the way other apps hand them over.
const enc = async (bytes) => { const e = new age.Encrypter(); e.setPassphrase(PASS); return e.encrypt(bytes); };
fs.writeFileSync("/tmp/note.txt", "hello from a shared file\n");
fs.writeFileSync("/tmp/note.txt.age", await enc(new TextEncoder().encode("hello from an age file\n")));
fs.writeFileSync("/tmp/other.txt.age", await enc(new TextEncoder().encode("another age file\n")));
fs.writeFileSync("/tmp/note.rtf.age", await enc(new TextEncoder().encode("{\\rtf1\\ansi Hello world}")));
for (const f of ["note.txt", "note.txt.age", "other.txt.age", "note.rtf.age"]) await device.push(fs.readFileSync(`/tmp/${f}`), `/data/local/tmp/${f}.src`);
const U = {};
for (const f of ["note.txt", "note.txt.age", "other.txt.age", "note.rtf.age"]) U[f] = await mediaFile(f, `cat /data/local/tmp/${f}.src`, f.endsWith(".txt") ? "text/plain" : "application/octet-stream");
U.big = await mediaFile("video-80mb.mp4", "head -c 83886080 /dev/urandom", "video/mp4");
U.huge = await mediaFile("huge-101mb.bin", "head -c 105906176 /dev/urandom", "application/octet-stream");
await sh("cp /data/local/tmp/note.txt.src /sdcard/Download/pick-me.txt");
await sh("am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/pick-me.txt").catch(() => {});

await start();
await shot("00-start");

// ---------- the wipe ----------
await run("W1", [3], "Tyst starts and says its version", async () => {
  const v = await pg().evaluate(() => window.TystNative.version());
  expect(/^\d+\.\d+\.\d+$/.test(v), `version: ${v}`);
  return `v${v}`;
});

await run("W2", [10], "Home and back within 30 seconds keeps the result", async () => {
  await textResult();
  await home(); await sleep(20_000); await openFromIcon();
  expect(await hasResult(), "the result is gone");
  expect(!(await note()), `unexpected note: ${await note()}`);
});

await run("W3", [12, 28], "A minute in the background wipes, with the right time", async () => {
  if (!(await hasResult())) await textResult();
  const t = await clock(); await home(); await sleep(75_000); await openFromIcon(); await sleep(1500);
  await shot("W3-after");
  const n = await note();
  expect(!(await hasResult()), "the result is still there");
  expect(n && n.includes("after a minute in the background"), `note: ${n}`);
  const want = await hm(t + 60_000), want2 = await hm(t + 61_000);
  expect(n.includes(want) || n.includes(want2), `note time: ${n} (expected ${want})`);
  return n;
});

await run("W4", [13, 29], "Locking wipes, with the time it locked, even when opened much later", async () => {
  await textResult();
  const t = await clock(); await lock(); await sleep(70_000); await unlock(); await openFromIcon(); await sleep(1500);
  await shot("W4-after");
  const n = await note();
  expect(!(await hasResult()), "the result is still there");
  expect(n && n.includes("when the phone locked"), `note: ${n}`);
  expect(n.includes(await hm(t)) || n.includes(await hm(t + 2000)), `note time: ${n} (locked at ${await hm(t)})`);
  return n;
});

await run("W5", [47], "Locking an empty Tyst shows no note", async () => {
  if (await note()) await click(L + ".notice .ib");
  await lock(); await sleep(3000); await unlock(); await openFromIcon(); await sleep(1500);
  expect(!(await note()), `note: ${await note()}`);
});

await run("W6", [48], "Typed text is wiped on lock, with a note", async () => {
  await tab("Encrypt");
  await click(L + ".seg button:has-text('Text')");
  await pg().locator(L + "textarea").fill("half-written secret");
  await lock(); await sleep(3000); await unlock(); await openFromIcon(); await sleep(1500);
  const n = await note();
  expect(n && n.includes("when the phone locked"), `note: ${n}`);
  expect(!(await pg().locator(L + "textarea").count()) || !(await pg().locator(L + "textarea").inputValue()), "the text is still there");
  await click(L + ".notice .ib");
});

await run("W7", [30], "Bigger text and dark/light changes keep the result, with no restart note", async () => {
  await textResult();
  await sh("settings put system font_scale 1.3"); await sleep(3000);
  await sh("cmd uimode night yes"); await sleep(3000);
  await sh("settings put system font_scale 1.0"); await sh("cmd uimode night no"); await sleep(3000);
  await attach();
  expect(await hasResult(), "the result is gone");
  expect(!(await note()), `note: ${await note()}`);
});

await run("W8", [], "If Android closes Tyst in the background, it says so on return", async () => {
  await textResult();
  await home(); await sleep(1000);
  await sh(`am kill ${PKG}`); await sleep(2000);
  const alive = await sh(`pidof ${PKG}`);
  await openFromIcon(); await sleep(2000); await attach(); await sleep(1000);
  const n = await note();
  expect(!(await hasResult()), "a result survived the restart");
  expect(n && n.includes("Android closed Tyst"), `note: ${n} (process after kill: '${alive}')`);
  await click(L + ".notice .ib");
  return n;
});

// ---------- files from other apps ----------
await run("F1", [17], "A shared .txt arrives in Encrypt", async () => {
  await start();
  await shareIn([U["note.txt"]], "text/plain"); await attach();
  await pg().waitForSelector(L + ".list .row", { timeout: 10_000 }).catch(() => {});
  await shot("F1");
  const rows = await pg().locator(L + ".list .row").allInnerTexts();
  expect(rows.some(r => r.includes("note.txt")), `Encrypt list: ${JSON.stringify(rows)}`);
});

await run("F2", [31], "Sharing another file while one waits asks first; Don't add keeps the list", async () => {
  await shareIn([U["note.txt"]], "text/plain");   // not an .age file, so it's for Encrypt too
  await sleep(1000);
  const ask = await text(".sheet h2");
  expect(ask && /Add 1 file\?/.test(ask), `sheet: ${ask}`);
  await click(".sheet .btn:has-text(\"Don't add\")");
  const rows = await pg().locator(L + ".list .row").count();
  expect(rows === 1, `rows: ${rows}`);
});

await run("F3", [16], "Opening a .age file with Tyst goes to Decrypt and says how it's locked", async () => {
  await start();
  await openWith(U["note.txt.age"], "application/octet-stream"); await attach(); await sleep(1000);
  await shot("F3");
  const body = await text(L + "main");
  expect(/passphrase/i.test(body), `Decrypt: ${body.slice(0, 200)}`);
});

await run("F4", [32], "Opening another .age file while one waits asks to replace it", async () => {
  await openWith(U["other.txt.age"], "application/octet-stream"); await sleep(1000);
  const ask = await text(".sheet h2");
  expect(ask && /Replace the file you're decrypting\?/.test(ask), `sheet: ${ask}`);
  await click(".sheet .btn:has-text('Keep mine')");
});

await run("F5", [23], "A shared .age file decrypts with the passphrase and shows its text", async () => {
  await start();
  await openWith(U["note.txt.age"], "application/octet-stream"); await attach(); await sleep(1000);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().locator("#dpass").fill(PASS);
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 30_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  const body = await text(L + "main");
  expect(body.includes("hello from an age file"), `result: ${body.slice(0, 300)}`);
});

await run("F6", [51], "An .rtf isn't shown as raw codes", async () => {
  await start();
  await openWith(U["note.rtf.age"], "application/octet-stream"); await attach(); await sleep(1000);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().locator("#dpass").fill(PASS);
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 30_000 }); await sleep(800);
  const body = await text(L + "main");
  expect(body.includes("No preview for this kind of file") && !body.includes("rtf1"), `result: ${body.slice(0, 300)}`);
});

await run("F7", [33, 15], "An 80 MB shared video arrives and encrypts, with a counting status line", async () => {
  await start();
  await shareIn([U.big], "video/mp4"); await attach();
  await pg().waitForSelector(L + ".list .row", { timeout: 60_000 });
  await click(L + ".bottom .btn.fill");
  await pg().locator("#pass").fill(PASS);
  await click(L + ".bottom .btn.fill");
  let status = "";
  for (let i = 0; i < 20 && !/of \d+/.test(status); i++) { await sleep(500); status = (await text(L + ".busyline")) || (await text(".busyline")) || ""; }
  await shot("F7-busy");
  await pg().waitForSelector(L + ".done", { timeout: 180_000 });
  expect(/MB of/.test(status), `status line: ${status}`);
  return status;
});

await run("F8", [35], "A shared file over 100 MB is refused with a message", async () => {
  await start();
  await shareIn([U.huge], "application/octet-stream"); await attach(); await sleep(1500);
  const snack = await text("#snack");
  const rows = await pg().locator(L + ".list .row").count();
  await shot("F8");
  expect(/too large|over 100 MB/.test(snack || ""), `message: ${snack}`);
  expect(rows === 0, `rows: ${rows}`);
});

// ---------- Android's Choose files and Save screens ----------
await run("P1", [53], "Choose files: picking after 2 minutes still adds the file", async () => {
  await start();
  await tab("Encrypt");
  await click(L + "label.zone:has-text('Choose files')");
  await sleep(3000); await shot("P1-picker");
  await sleep(120_000);
  await tapUi(/pick-me\.txt/).catch(async () => { await tapUi(/^(Show roots|Downloads)$/); await tapUi(/Downloads/); await tapUi(/pick-me\.txt/); });
  await sleep(3000); await attach();
  const rows = await pg().locator(L + ".list .row").allInnerTexts();
  expect(rows.some(r => r.includes("pick-me.txt")), `rows: ${JSON.stringify(rows)}; note: ${await note()}`);
});

async function saveFlow(wait, { lockIt = false } = {}) {
  await textResult();
  const name = "message.txt.age";
  await sh(`rm -f '/sdcard/Download/${name}' '/sdcard/Download/message.txt (1).age'`);
  await click(L + ".ib[aria-label^='More options']");
  await click(".sheet .menu button:has-text('Save as .age file')");
  await sleep(3000); await shot(`save-${wait}`);
  if (lockIt) { await lock(); await sleep(3000); await unlock(); }
  await sleep(wait);
  await tapUi(/^(SAVE|Save)$/);
  await sleep(4000);
  const files = await sh("ls -la /sdcard/Download/ | grep -i message || true");
  await openFromIcon(); await sleep(1500);
  return { files, n: await note(), snack: await text("#snack") };
}
await run("P2", [52], "Save: saving after 2 minutes in the Save screen works", async () => {
  await start();
  const r = await saveFlow(120_000);
  expect(/message\.txt\.age/.test(r.files) && !/ 0 /.test(r.files.split("\n")[0]), `files: ${r.files}; note: ${r.n}`);
  expect(!r.n, `note: ${r.n}`);
  return r.files;
});
await run("P3", [54], "Save: after more than 5 minutes it wipes, saves nothing and leaves no empty file", async () => {
  await start();
  const r = await saveFlow(320_000);
  expect(!/message/.test(r.files), `files: ${r.files}`);
  expect(r.n && r.n.includes("after 5 minutes in the Save or Choose files screen"), `note: ${r.n}`);
  return r.n;
});
await run("P4", [55], "Save: locking in the Save screen wipes at once, and leaves no empty file", async () => {
  await start();
  const r = await saveFlow(5_000, { lockIt: true });
  expect(!/message/.test(r.files), `files: ${r.files}`);
  expect(r.n && r.n.includes("when the phone locked"), `note: ${r.n}`);
});

// ---------- keys and the real clipboard ----------
await run("K1", [18], "Removing a key clears its public key from the clipboard", async () => {
  await start();
  await tab("Keys");
  await click(L + ".bottom .btn.fill"); await click(".sheet .btn.fill");
  await pg().waitForSelector(L + ".card", { timeout: 30_000 }); await sleep(800);
  await click(L + ".card .kh");
  await click(L + ".card.open .btn:has-text('Copy'):not(:has-text('password'))");
  await click(L + ".card.open .ib[aria-label^='More options']");
  await click(".sheet .menu button:has-text('Remove key')");
  await click(".sheet .btn.fill.danger");
  await tab("Encrypt");
  await click(L + ".seg button:has-text('Text')");
  await pg().locator(L + "textarea").fill("x");
  await click(L + ".bottom .btn.fill");
  await click(L + ".seg button:has-text('Public key')");
  await click(L + ".chip:has-text('Paste a key')");
  const snack = await text("#snack"), rows = await pg().locator(L + ".list .row").count();
  expect(rows === 0, `a key was added (${snack})`);
  return snack;
});

// ---------- more keys, with the real clipboard ----------
const clip = () => pg().evaluate(() => window.TystNative.paste());
const setClip = t => pg().evaluate(t => window.TystNative.copy(t, false), t);
async function newKey({ classic = false } = {}) {
  await tab("Keys");
  const before = await pg().locator(L + ".card").count();
  await click(L + ".bottom .btn.fill");
  if (classic) await click(".sheet label.opt:has-text('Most compatible')");
  await click(".sheet .btn.fill");
  await pg().waitForFunction(n => document.querySelectorAll(".screen:not(.leave) .card").length > n, before, { timeout: 30_000 });
  await sleep(900);
}
const card = i => `${L}.card >> nth=${i}`;
async function openCard(i = 0) { if (!(await pg().locator(card(i)).getAttribute("class")).includes("open")) { await click(`${card(i)} >> .kh`); await sleep(300); } }
async function copyPub(i = 0) { await openCard(i); await click(`${card(i)} >> .btn:has-text('Copy'):not(:has-text('password'))`); return clip(); }
async function removeKey(i = 0) { await openCard(i); await click(`${card(i)} >> .ib[aria-label^='More options']`); await click(".sheet .menu button:has-text('Remove key')"); await click(".sheet .btn.fill.danger"); }
async function toLockStep() {
  await tab("Encrypt");
  if (await hasResult()) await click(L + ".bottom .btn");
  await click(L + ".seg button:has-text('Text')");
  await pg().locator(L + "textarea").fill("for the key tests");
  await click(L + ".bottom .btn.fill");
  await click(L + ".seg button:has-text('Public key')");
}
const keyRows = () => pg().locator(L + ".list .row").count();

await run("K2", [4], "Key chips: tap to choose (solid, listed), tap again to un-choose", async () => {
  await start();
  await newKey(); await newKey({ classic: true });
  await toLockStep();
  await click(L + ".chips .chip:not(:has-text('Paste')) >> nth=0");
  const on = await pg().locator(L + ".chip.on").count(), rows = await keyRows();
  await click(L + ".chip.on");
  const on2 = await pg().locator(L + ".chip.on").count(), rows2 = await keyRows();
  expect(on === 1 && rows === 1 && on2 === 0 && rows2 === 0, `chosen: ${on}/${rows}, after: ${on2}/${rows2}`);
});
await run("K3", [5], "Pasting random text as a key shows an error under the chips", async () => {
  await setClip("just some words");
  await click(L + ".chip:has-text('Paste a key')");
  const err = await text(L + ".err");
  expect(err && (await keyRows()) === 0, `error: ${err}`);
  return err;
});
await run("K4", [6], "Remove key asks first: Cancel keeps it, Remove deletes it", async () => {
  await tab("Keys");
  const n = await pg().locator(L + ".card").count();
  await openCard(0); await click(`${card(0)} >> .ib[aria-label^='More options']`); await click(".sheet .menu button:has-text('Remove key')");
  const ask = await text(".sheet h2");
  await click(".sheet .btn:has-text('Cancel')");
  const kept = await pg().locator(L + ".card").count();
  await removeKey(0);
  const left = await pg().locator(L + ".card").count();
  expect(/^Remove .+\?$/.test(ask || "") && kept === n && left === n - 1, `ask: ${ask}; ${n} → ${kept} → ${left}`);
});
await run("K5", [19], "The public key of a removed key that wasn't backed up is refused", async () => {
  await start(); await newKey();
  const pub = await copyPub(0);
  await removeKey(0);
  await setClip(pub);
  await toLockStep();
  await click(L + ".chip:has-text('Paste a key')");
  const err = await text(L + ".err");
  expect(/wasn't backed up/.test(err || "") && (await keyRows()) === 0, `error: ${err}`);
});
await run("K6", [20, 50], "A removed but backed-up key is added, with a reminder that stays", async () => {
  await start(); await newKey();
  const pub = await copyPub(0);
  await click(`${card(0)} >> .btn:has-text('Copy to password manager')`);
  await removeKey(0);
  await setClip(pub);
  await toLockStep();
  await click(L + ".chip:has-text('Paste a key')");
  await sleep(9000);
  const warn = await text(L + ".support.warn");
  expect((await keyRows()) === 1 && /You removed .+ backed-up secret key/.test(warn || ""), `rows: ${await keyRows()}, reminder after 9 s: ${warn}`);
});
await run("K7", [40, 41, 42, 43], "I already have a key: add it back from the clipboard; secret keys are refused where public keys go", async () => {
  await start(); await newKey();
  const pub = await copyPub(0);
  await click(`${card(0)} >> .btn:has-text('Copy to password manager')`);
  const secret = await clip();
  expect(secret.startsWith("AGE-SECRET-KEY-"), "Copy to password manager didn't copy the secret key");
  await lock(); await sleep(3000); await unlock(); await openFromIcon(); await sleep(1500);
  expect((await pg().locator(L + ".card").count()) === 0, "keys survived the lock");
  await setClip(secret);   // as if copied from 1Password
  await tab("Keys");
  await click(L + ".btn:has-text('I already have a key')");
  await click(".sheet .chip:has-text('Paste')");
  const type = await pg().locator("#addsecret").getAttribute("type");
  await click(".sheet .btn.fill:has-text('Add key')");
  await pg().waitForSelector(L + ".card", { timeout: 30_000 }); await sleep(900);
  const closed = !(await pg().locator(card(0)).getAttribute("class")).includes("open");
  const head = await text(`${card(0)} >> .kh`);
  const pub2 = await copyPub(0);
  expect(type === "password", `secret field type: ${type}`);
  expect(closed && /added/.test(head), `card: ${head} (closed: ${closed})`);
  expect(pub2 === pub, "the public key differs from the original");
  // Row 42: Copy under Public key copies the public key, never the secret.
  expect(pub2.startsWith("age1"), `copied: ${pub2.slice(0, 20)}`);
  // Row 43: a secret key pasted where a public key goes.
  await click(`${card(0)} >> .btn:has-text('Copy to password manager')`);
  await toLockStep();
  await click(L + ".chip:has-text('Paste a key')");
  const err = await text(L + ".err");
  expect(/secret key/i.test(err || "") && (await keyRows()) === 0, `error: ${err}`);
  // Row 44: the same secret key again.
  await tab("Keys");
  await click(L + ".btn:has-text('I already have a key')");
  await click(".sheet .chip:has-text('Paste')");
  await click(".sheet .btn.fill:has-text('Add key')");
  await sleep(1500);
  const dup = await text(".sheet .err");
  expect(/already in Tyst/.test(dup || ""), `second add: ${dup}`);
  await click(".sheet .btn:has-text('Cancel')");
});
await run("K8", [44, 45, 46], "A new key arrives closed at the top; an open key stays open; no note", async () => {
  await start(); await newKey();
  await openCard(0);
  await click(L + ".bottom .btn.fill");
  const btn = pg().locator(".sheet .btn.fill");
  await btn.click();
  let scrambled = "";
  for (let i = 0; i < 10 && !scrambled; i++) { const t = await btn.textContent().catch(() => ""); if (t && t !== "Make key") scrambled = t; await sleep(60); }
  await pg().waitForFunction(() => document.querySelectorAll(".screen:not(.leave) .card").length === 2, null, { timeout: 30_000 });
  await sleep(900);
  const c0 = await pg().locator(card(0)).getAttribute("class"), c1 = await pg().locator(card(1)).getAttribute("class");
  const snack = await text("#snack.show");
  const tag = await text(`${card(0)} >> .tag`);
  expect(scrambled, "the button didn't change while the key was made");
  expect(!c0.includes("open") && c1.includes("open"), `new: ${c0}; old: ${c1}`);
  expect(!snack, `note: ${snack}`);
  expect(/Not backed up/.test(tag || ""), `tag: ${tag}`);
  return `button while working: "${scrambled}"`;
});
await run("K9", [49], "The key's ⋮ menu has no copy actions", async () => {
  await openCard(0);
  await click(`${card(0)} >> .ib[aria-label^='More options']`);
  const items = await pg().locator(".sheet .menu button").allInnerTexts();
  await click(".scrim").catch(() => {});
  expect(JSON.stringify(items.map(s => s.trim())) === JSON.stringify(["Show secret key", "Remove key"]), `menu: ${JSON.stringify(items)}`);
});

// ---------- encrypt and decrypt details ----------
await run("D1", [7, 8], "Wrong passphrase: message, empty field with the cursor in it; × clears the field", async () => {
  await start();
  await openWith(U["note.txt.age"], "application/octet-stream"); await attach(); await sleep(1000);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().locator("#dpass").fill("not the passphrase");
  await click(L + ".bottom .btn.fill");
  await pg().waitForFunction(() => /Wrong passphrase/.test(document.body.innerText), null, { timeout: 60_000 });
  const v = await pg().locator("#dpass").inputValue(), focused = await pg().evaluate(() => document.activeElement && document.activeElement.id);
  await pg().locator("#dpass").fill("something");
  await click(L + ".field .clr");
  const v2 = await pg().locator("#dpass").inputValue();
  expect(v === "" && focused === "dpass" && v2 === "", `after wrong: '${v}' focus ${focused}; after ×: '${v2}'`);
});
await run("E1", [9], "After encrypting to a key, the next file starts with no key chosen", async () => {
  await start(); await newKey();
  await toLockStep();
  await click(L + ".chips .chip:not(:has-text('Paste')) >> nth=0");
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".done", { timeout: 30_000 }); await sleep(600);
  await click(L + ".bottom .btn");
  await click(L + ".seg button:has-text('Text')");
  await pg().locator(L + "textarea").fill("next one");
  await click(L + ".bottom .btn.fill");
  const method = await text(L + ".seg button[aria-pressed='true'], " + L + ".seg button.on");
  const on = await pg().locator(L + ".chip.on").count(), body = await text(L + "main");
  expect(on === 0 && /No keys added yet/.test(body), `chosen chips: ${on}; method: ${method}`);
  expect(/Public key/.test(method || ""), `method: ${method}`);
});
await run("G1", [14], "Largest font: a generated passphrase fits its field", async () => {
  await start();
  await sh("settings put system font_scale 2.0"); await sleep(4000); await attach();
  try {
    await tab("Encrypt");
    await click(L + ".seg button:has-text('Text')");
    await pg().locator(L + "textarea").fill("x");
    await click(L + ".bottom .btn.fill");
    await click(L + "button:has-text('Generate')");
    await shot("G1-font");
    const fit = await pg().evaluate(() => { const i = document.querySelector("#pass"); return [i.scrollWidth, i.clientWidth, i.value.length]; });
    expect(fit[0] <= fit[1] + 2, `passphrase field: ${fit[0]}px of text in ${fit[1]}px (${fit[2]} characters)`);
    return `${fit[0]} ≤ ${fit[1]} px`;
  } finally { await sh("settings put system font_scale 1.0"); await sleep(3000); }
});
await run("G2", [26], "No $ sign on any main button", async () => {
  await attach();
  const seen = [];
  for (const t of ["Encrypt", "Decrypt", "Keys"]) { await tab(t); seen.push(...(await pg().locator(L + ".btn, .nav button").allInnerTexts())); }
  const bad = seen.filter(s => s.includes("$"));
  expect(!bad.length, `buttons with $: ${JSON.stringify(bad)}`);
  return `${seen.length} buttons`;
});

// ---------- more files ----------
U.hugeAge = await mediaFile("huge-101mb.age", "head -c 105906176 /dev/urandom", "application/octet-stream");
await run("F9", [36], "Choose files: a file over 100 MB is marked too large and Continue is off", async () => {
  await start(); await tab("Encrypt");
  await click(L + "label.zone:has-text('Choose files')"); await sleep(3000);
  await tapUi(/huge-101mb\.bin/).catch(async () => { await tapUi(/^(Show roots|Downloads)$/); await tapUi(/Downloads/); await tapUi(/huge-101mb\.bin/); });
  await sleep(4000); await attach();
  const row = await text(L + ".list .row"), off = await pg().locator(L + ".bottom .btn.fill").isDisabled();
  expect(/too large/.test(row || "") && off, `row: ${row}; Continue disabled: ${off}`);
});
await run("F10", [37], "Decrypt: an .age file over 100 MB is refused before decrypting", async () => {
  await start(); await tab("Decrypt");
  await click(L + "label.zone");
  await sleep(3000);
  await tapUi(/huge-101mb\.age/).catch(async () => { await tapUi(/^(Show roots|Downloads)$/); await tapUi(/Downloads/); await tapUi(/huge-101mb\.age/); });
  await sleep(4000); await attach();
  const body = await text(L + "main"), off = await pg().locator(L + ".bottom .btn.fill").isDisabled().catch(() => true);
  expect(/too large/.test(body) && off, `screen: ${body.slice(0, 200)}; Continue disabled: ${off}`);
});
await run("F11", [38], "A second share while a big one is arriving is turned away; the first arrives", async () => {
  await start();
  await shareIn([U.big], "video/mp4");
  await sh(`am start -a android.intent.action.SEND -d ${U["note.txt"]} -t text/plain --eu android.intent.extra.STREAM ${U["note.txt"]} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  await sleep(800); await attach();
  const msg = await text("#snack");
  await pg().waitForSelector(L + ".list .row", { timeout: 90_000 });
  const rows = await pg().locator(L + ".list .row").allInnerTexts();
  expect(/Still receiving/.test(msg || "") && rows.length === 1 && rows[0].includes("video-80mb"), `message: ${msg}; rows: ${JSON.stringify(rows)}`);
});
await run("W9", [11], "Home and back through Recents keeps the result", async () => {
  await start(); await textResult();
  await home(); await sleep(3000);
  await sh("input keyevent KEYCODE_APP_SWITCH"); await sleep(2500);
  await shot("W9-recents");
  const w = (await sh("wm size")).match(/(\d+)x(\d+)/);
  await sh(`input tap ${(+w[1]) >> 1} ${(+w[2]) >> 1}`); await sleep(2500);
  const top = await sh("dumpsys activity activities | grep -m1 topResumedActivity");
  expect(top.includes(PKG), `on top: ${top}`);
  await attach();
  expect(await hasResult(), "the result is gone");
});

fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter(r => !r.ok);
log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
for (const r of results) log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  rows ${r.rows.join(",") || "-"}  ${r.title}${r.ok ? "" : "  → " + r.detail}`);
process.exit(failed.length ? 1 : 0);
