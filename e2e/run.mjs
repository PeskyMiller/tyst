// Tyst's device tests: what the test sheet asks a person to check on a phone, run on an emulator.
// Each check names the sheet rows it covers. Results go to e2e-out/ (log, results.json, screenshots).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import * as age from "../web/node_modules/age-encryption/dist/index.js";
import {
  connect, start, attach, pg, sh, sleep, L, home, lock, unlock, openFromIcon, clock, hm, shot, log, check, expect,
  text, note, click, tab, textResult, hasResult, tapUi, uiHas, ui, pickFile, mediaFile, shareIn, openWith, results, OUT, PKG,
} from "./lib.mjs";

const only = process.env.E2E_ONLY ? new RegExp(process.env.E2E_ONLY) : null;
const run = (id, rows, title, fn) => (!only || only.test(id)) ? check(id, rows, title, fn) : null;
const PASS = "correct horse battery staple 42";
const AGEGO = process.env.AGEGO || new URL("./agego/agego", import.meta.url).pathname;
const agego = (...a) => execFileSync(AGEGO, a, { encoding: "utf8" });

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
  const notice = await text(L + ".notice");   // a problem stays on screen until dismissed
  const rows = await pg().locator(L + ".list .row").count();
  await shot("F8");
  expect(/too large|over 100 MB/.test(notice || ""), `message: ${notice}`);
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
await run("P5", [], "After saving an encrypted file, a note says the original is still on the phone", async () => {
  await start();
  await shareIn([U["note.txt"]], "text/plain"); await attach();
  await pg().waitForSelector(L + ".list .row", { timeout: 10_000 });
  await click(L + ".bottom .btn.fill");
  await pg().locator("#pass").fill("correct horse battery staple 42");
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".done", { timeout: 30_000 }); await sleep(800);
  const before = await text(L + "main .note");
  await click(L + ".card .btn:has-text('Save')");
  await sleep(3000);
  await tapUi(/^(SAVE|Save)$/); await sleep(3000);
  await openFromIcon(); await sleep(1500);
  const after = await text(L + "main .note");
  expect(!before && /The original file is still on your phone/.test(after || ""), `before saving: ${before}; after: ${after}`);
  return after;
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
  const msg = await text(L + ".err"), rows = await pg().locator(L + ".list .row").count();
  expect(rows === 0, `a key was added (${msg})`);
  return msg;
});

await run("K12", [], "Make a key: the sheet keeps its height while the key is made", async () => {
  await start(); await tab("Keys");
  await click(L + ".bottom .btn.fill"); await sleep(600);
  const heights = await pg().evaluate(async () => {
    const s = () => document.querySelector(".sheet"), seen = new Set([Math.round(s().getBoundingClientRect().height)]);
    let on = true; const t = () => { if (on && s()) { seen.add(Math.round(s().getBoundingClientRect().height)); requestAnimationFrame(t); } };
    requestAnimationFrame(t);
    s().querySelector(".btn.fill").click();
    await new Promise(r => setTimeout(r, 500)); on = false;
    return [...seen];
  });
  expect(heights.length === 1, `sheet heights while making the key: ${heights.join(", ")} px`);
  return heights.join(", ") + " px";
});

await run("T1", [], "Messages: Copy says Copied on the button; the status line goes when you change screens", async () => {
  await start(); await tab("Keys");
  await click(L + ".bottom .btn.fill"); await click(".sheet .btn.fill");
  await pg().waitForSelector(L + ".card", { timeout: 30_000 }); await sleep(800);
  await click(L + ".card .kh");
  const copy = pg().locator(L + ".card.open .btn:has-text('Copy'):not(:has-text('password'))").first();
  await copy.click(); await sleep(300);
  // Read the button right away: "Copied" no longer matches the Copy locator, which would wait for it to come back.
  const label = await text(L + ".card.open .btn:has-text('Copied')");
  await click(L + ".card.open .ib[aria-label^='More options']");
  await click(".sheet .menu button:has-text('Remove key')");
  await click(".sheet .btn.fill.danger"); await sleep(600);
  const shown = await text("#snack.show");
  await tab("Encrypt"); await sleep(600);
  const after = await text("#snack.show");
  expect(label === "Copied" && /Key removed/.test(shown || "") && !after, `button: ${label}; status line: ${shown}; after changing tab: ${after}`);
  return shown;
});

// ---------- more keys, with the real clipboard ----------
const clip = () => pg().evaluate(() => window.TystNative.paste());
const setClip = t => pg().evaluate(t => window.TystNative.copy(t, false), t);
// Tyst only makes post-quantum keys; a classic key is made by age and added as "a key you have".
async function newKey({ classic = false } = {}) {
  await tab("Keys");
  const before = await pg().locator(L + ".card").count();
  if (classic) {
    await setClip(agego("keygen-classic").split("\n")[0]);
    await click(L + ".btn:has-text('I already have a key')");
    await click(".sheet .chip:has-text('Paste')");
    await click(".sheet .btn.fill:has-text('Add key')");
  } else {
    await click(L + ".bottom .btn.fill");
    await click(".sheet .btn.fill");
  }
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
  await newKey(); await newKey();
  await toLockStep();
  await click(L + ".chips .chip:not(:has-text('Paste')) >> nth=0");
  const on = await pg().locator(L + ".chip.on").count(), rows = await keyRows();
  await click(L + ".chip.on");
  const on2 = await pg().locator(L + ".chip.on").count(), rows2 = await keyRows();
  expect(on === 1 && rows === 1 && on2 === 0 && rows2 === 0, `chosen: ${on}/${rows}, after: ${on2}/${rows2}`);
});
await run("K11", [], "Classic keys: only post-quantum keys are made; a classic key you add, or encrypt to, comes with a warning", async () => {
  await start(); await tab("Keys");
  await click(L + ".bottom .btn.fill");
  const sheet = await text(".sheet");
  await click(".sheet .btn:has-text('Cancel')");
  expect(!/Most compatible|Classic/.test(sheet) && /post-quantum/.test(sheet), `New key sheet: ${sheet}`);
  await newKey({ classic: true });
  await openCard(0);
  const cardWarn = await text(`${card(0)} >> .support.warn`);
  await toLockStep();
  await click(L + ".chips .chip:not(:has-text('Paste')) >> nth=0");
  const encWarn = await text(L + ".support.warn");
  // A classic hardware key goes with a classic key, and says what it is.
  await setClip(agego("keygen-tag", "classic", "tyst e2e classic").trim());
  await click(L + ".chip:has-text('Paste a key')");
  const rows = (await pg().locator(L + ".list .row").allInnerTexts()).join(" | ");
  expect(/Classic key: may not keep files safe in the long term/.test(cardWarn || "") && /Classic keys may not keep files safe in the long term/.test(encWarn || "") && /Hardware key · classic/.test(rows), `card: ${cardWarn}; encrypt: ${encWarn}; rows: ${rows}`);
});
await run("K3", [5], "Pasting random text as a key shows an error under the chips", async () => {
  await start(); await newKey(); await toLockStep();
  await setClip("just some words");
  await click(L + ".chip:has-text('Paste a key')");
  const err = await text(L + ".err");
  expect(err && (await keyRows()) === 0, `error: ${err}`);
  return err;
});
await run("K4", [6], "Remove key asks first: Cancel keeps it, Remove deletes it", async () => {
  await start(); await newKey();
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
await run("K10", [], "A secret key pasted into Tyst is taken off the clipboard as soon as it's added", async () => {
  await start(); await newKey();
  await openCard(0);
  await click(`${card(0)} >> .btn:has-text('Copy to password manager')`);
  const secret = await clip();
  await setClip(secret);   // as if copied from a password manager: an ordinary clipboard entry
  await removeKey(0);
  await setClip(secret);
  await tab("Keys");
  await click(L + ".btn:has-text('I already have a key')");
  await click(".sheet .chip:has-text('Paste')");
  await click(".sheet .btn.fill:has-text('Add key')");
  await pg().waitForSelector(L + ".card", { timeout: 30_000 }); await sleep(500);
  const after = await clip();
  expect(after === "", `clipboard after Add key: ${after ? after.slice(0, 16) + "…" : "empty"}`);
});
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
// A generated passphrase can be read whole, even with the largest text: shown, its field wraps.
async function passFit(scale) {
  await sh(`settings put system font_scale ${scale}`); await sleep(4000); await attach();
  await tab("Encrypt");
  await click(L + ".seg button:has-text('Text')");
  await pg().locator(L + "textarea").fill("x");
  await click(L + ".bottom .btn.fill");
  await click(L + "button:has-text('Generate')");
  await sleep(1200);
  await shot(`G1-font-${scale}`);
  return pg().evaluate(() => { const i = document.querySelector("#pass"); return [i.scrollWidth, i.clientWidth, i.scrollHeight, i.clientHeight]; });
}
await run("G1", [14], "Larger text (130% and 200%): a generated passphrase can be read whole", async () => {
  try {
    const out = [];
    for (const scale of [1.3, 2.0]) {
      await start();
      const [sw, cw, sh2, ch] = await passFit(scale);
      expect(sw <= cw + 2 && sh2 <= ch + 2, `at ${scale * 100}%: ${sw}×${sh2} px of text in a ${cw}×${ch} px field`);
      out.push(`${scale * 100}%: ${cw}×${ch} px`);
    }
    return out.join("; ");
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

await run("W10", [], "Locking while Tyst is frozen in the background still wipes before anything shows", async () => {
  log("  freezer: " + await sh("settings get global cached_apps_freezer"));
  await start(); await textResult();
  await home(); await sleep(20_000);            // long enough for Android to freeze Tyst
  await lock(); await sleep(10_000); await unlock();
  await openFromIcon(); await sleep(1500);      // back within the minute
  const n = await note();
  expect(!(await hasResult()), "the result is still there");
  expect(n && /phone locked/.test(n), `note: ${n}`);
  return n;
});
await run("W11", [], "A decrypted file shared to another app, still held open there, reads as zeros after Tyst wipes", async () => {
  const RX = "io.github.peskymiller.tyst.testreceiver";
  const readNow = async () => {
    await sh("logcat -c"); await sh(`am broadcast -n ${RX}/.ReadNow`); await sleep(1500);
    return sh("logcat -d -s TystTestReceiver:I");
  };
  await sh(`am force-stop ${RX}`); await sh("logcat -c");
  await start();
  await openWith(U["note.txt.age"], "application/octet-stream"); await attach(); await sleep(1000);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().locator("#dpass").fill(PASS);
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 30_000 }); await sleep(800);
  await click(L + ".btns .btn:has-text('Share')"); await sleep(2500);
  // Android's share sheet may show only its first row of apps: expand it if the receiver isn't there.
  const [w, h] = (/(\d+)x(\d+)/.exec(await sh("wm size")) || [0, 1080, 2400]).slice(1).map(Number);
  let found = false;
  for (let i = 0; i < 4 && !found; i++) {
    try { await tapUi(/Tyst test/, { tries: 2 }); found = true; }
    catch { await sh(`input swipe ${w >> 1} ${Math.round(h * 0.85)} ${w >> 1} ${Math.round(h * 0.2)} 400`); await sleep(1500); }
  }
  if (!found) {
    const seen = [...(await ui()).matchAll(/ (?:text|content-desc)="([^"]+)"/g)].map(m => m[1]);
    const installed = await sh(`pm list packages ${RX}`);
    throw new Error(`receiver installed: ${installed || "no"}; the share sheet shows: ` + [...new Set(seen)].slice(0, 40).join(" | "));
  }
  await sleep(2000);
  const opened = await sh("logcat -d -s TystTestReceiver:I");
  const before = await readNow();   // the other app can read it while Tyst hasn't wiped
  await lock(); await sleep(3000); await unlock();
  const after = await readNow();
  const okBefore = /READ \d+ bytes, [1-9]\d* not zero, starts \[hello from an age file/.test(before);
  const okAfter = /READ (\d+) bytes, 0 not zero/.test(after) && !/hello/.test(after);
  expect(/OPENED [1-9]/.test(opened) && okBefore && okAfter,
    `opened: ${opened.split("\n").pop()} | before wipe: ${before.split("\n").pop()} | after wipe: ${after.split("\n").pop()}`);
  await sh(`am force-stop ${RX}`);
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

// ---------- what used to need a person: looks, sharing, the Files app, age on a computer ----------

await run("A1", [3], "About shows the version", async () => {
  await start(); await tab("Encrypt");
  await click(L + "[aria-label='About Tyst']"); await sleep(800);
  const v = await pg().evaluate(() => window.TystNative.version());
  const label = await pg().locator(".logo").getAttribute("aria-label");
  expect((label || "").includes(`version ${v}`), `About's header: ${label} (app says ${v})`);
  return `v${v}`;
});
await run("A2", [27, 21], "Keys intro: no pictures above a left-aligned heading, small number squares; two buttons at the bottom", async () => {
  await start(); await tab("Keys");
  const r = await pg().evaluate(sel => {
    const main = document.querySelector(sel + "main"), h = main.querySelector("h1, .h");
    const before = []; for (let n = main.firstElementChild; n && n !== h && !n.contains(h); n = n.nextElementSibling) before.push(n.tagName + "." + n.className);
    const nums = [...main.querySelectorAll(".ol .num")].map(n => { const b = n.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; });
    const btns = [...document.querySelectorAll(sel + ".bottom .btn")].map(b => b.textContent.trim());
    return { before, align: getComputedStyle(h).textAlign, nums, btns, svgAbove: before.some(t => /svg|icon|art/i.test(t)) };
  }, L);
  expect(!r.svgAbove && /left|start/.test(r.align), `above the heading: ${JSON.stringify(r.before)}; heading aligned ${r.align}`);
  expect(r.nums.length === 3 && r.nums.every(([w, h]) => w <= 40 && h <= 40 && Math.abs(w - h) <= 4), `number boxes: ${JSON.stringify(r.nums)}`);
  expect(JSON.stringify(r.btns) === JSON.stringify(["Make my key", "I already have a key"]), `buttons: ${JSON.stringify(r.btns)}`);
});
await run("B2", [41], "Share under Public key hands over only the public key", async () => {
  await start(); await newKey();
  const pub = await copyPub(0);
  await click(`${card(0)} >> .btn:has-text('Share')`); await sleep(2500);
  const xml = await ui();
  await shot("B2-share");
  await sh("input keyevent KEYCODE_BACK"); await sleep(1000);
  expect(xml.includes(pub.slice(0, 20)) && !xml.includes("AGE-SECRET-KEY"), `share sheet preview doesn't show only the public key`);
});

await run("C1", [22], "Tyst's passphrase file opens with age (the official Go library)", async () => {
  await start();
  await textResult("from Tyst to age");
  await sh("rm -f /sdcard/Download/message.txt.age");
  await click(L + ".ib[aria-label^='More options']");
  await click(".sheet .menu button:has-text('Save as .age file')");
  await sleep(2500); await tapUi(/^(SAVE|Save)$/); await sleep(3000);
  execFileSync("adb", ["pull", "/sdcard/Download/message.txt.age", "/tmp/c1.age"]);
  agego("dec-pass", PASS, "/tmp/c1.age", "/tmp/c1.txt");
  const out = fs.readFileSync("/tmp/c1.txt", "utf8");
  expect(out === "from Tyst to age", `age decrypted: ${JSON.stringify(out)}`);
});
await run("C2", [23, 51], "A file encrypted by age with a passphrase opens in Tyst", async () => {
  fs.writeFileSync("/tmp/c2.txt", "Hello world from age\n");
  agego("enc-pass", PASS, "/tmp/c2.txt", "/tmp/c2.txt.age");
  await device.push(fs.readFileSync("/tmp/c2.txt.age"), "/data/local/tmp/c2.txt.age.src");
  const uri = await mediaFile("c2.txt.age", "cat /data/local/tmp/c2.txt.age.src");
  await start();
  await openWith(uri, "application/octet-stream"); await attach(); await sleep(1000);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().locator("#dpass").fill(PASS);
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 60_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  const body = await text(L + "main");
  expect(body.includes("Hello world from age"), `Tyst shows: ${body.slice(0, 200)}`);
});
async function keyRoundTrip(classic) {
  await start(); await newKey({ classic });
  const pub = await copyPub(0);
  await click(`${card(0)} >> .btn:has-text('Copy to password manager')`);
  const secret = await clip();
  // age → Tyst: age encrypts to Tyst's public key; Tyst picks its key by itself.
  fs.writeFileSync("/tmp/k.txt", "to your key, from age\n");
  agego("enc-key", pub, "/tmp/k.txt", "/tmp/k.txt.age");
  await device.push(fs.readFileSync("/tmp/k.txt.age"), "/data/local/tmp/k.txt.age.src");
  const uri = await mediaFile(`k-${classic ? "classic" : "pq"}.txt.age`, "cat /data/local/tmp/k.txt.age.src");
  await openWith(uri, "application/octet-stream"); await sleep(1500);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Decrypt')").count()) await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 60_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  const body = await text(L + "main");
  expect(body.includes("to your key, from age"), `Tyst shows: ${body.slice(0, 200)}`);
  // Tyst → age: Tyst encrypts to its key; age decrypts with the backed-up secret key.
  await toLockStep();
  await pg().locator(L + "textarea").count();
  await click(L + ".chips .chip:not(:has-text('Paste')) >> nth=0");
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".done", { timeout: 30_000 }); await sleep(600);
  await click(L + ".btn:has-text('Copy as text')").catch(async () => { await click(L + ".ib[aria-label^='More options']"); await click(".sheet .menu button:has-text('Copy as text')"); });
  fs.writeFileSync("/tmp/t.age", await clip());
  agego("dec-key", secret, "/tmp/t.age", "/tmp/t.txt");
  const out = fs.readFileSync("/tmp/t.txt", "utf8");
  expect(out === "for the key tests", `age decrypted: ${JSON.stringify(out)}`);
  return pub.slice(0, 12) + "…";
}
await run("C3", [25], "Post-quantum key: age encrypts to Tyst's key and Tyst opens it; Tyst encrypts and age opens it", () => keyRoundTrip(false));
await run("C4", [], "Classic key: the same round trip both ways", () => keyRoundTrip(true));
await run("C5", [], "A post-quantum key made by age can be added to Tyst and opens age's files", async () => {
  const [id, rcpt] = agego("keygen-pq").trim().split("\n");
  fs.writeFileSync("/tmp/k5.txt", "made with an age key\n");
  agego("enc-key", rcpt, "/tmp/k5.txt", "/tmp/k5.txt.age");
  await device.push(fs.readFileSync("/tmp/k5.txt.age"), "/data/local/tmp/k5.txt.age.src");
  const uri = await mediaFile("k5.txt.age", "cat /data/local/tmp/k5.txt.age.src");
  await start(); await setClip(id);
  await tab("Keys");
  await click(L + ".btn:has-text('I already have a key')");
  await click(".sheet .chip:has-text('Paste')");
  await click(".sheet .btn.fill:has-text('Add key')");
  await pg().waitForSelector(L + ".card", { timeout: 30_000 }); await sleep(800);
  const pub = await copyPub(0);
  expect(pub === rcpt, `Tyst worked out ${pub.slice(0, 20)}…, age says ${rcpt.slice(0, 20)}…`);
  await openWith(uri, "application/octet-stream"); await sleep(1500);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Decrypt')").count()) await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".preview", { timeout: 60_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  expect((await text(L + "main")).includes("made with an age key"), "Tyst didn't open it");
});
await run("D6", [], "Wrong secret key: a one-key message, the key stays, × clears it; the right key then opens the file", async () => {
  const [id, rcpt] = agego("keygen-pq").trim().split("\n");
  const [wrong] = agego("keygen-pq").trim().split("\n");
  fs.writeFileSync("/tmp/d6.txt", "opened after a wrong key\n");
  agego("enc-key", rcpt, "/tmp/d6.txt", "/tmp/d6.txt.age");
  await device.push(fs.readFileSync("/tmp/d6.txt.age"), "/data/local/tmp/d6.txt.age.src");
  const uri = await mediaFile("d6.txt.age", "cat /data/local/tmp/d6.txt.age.src");
  await start(); await setClip(wrong);
  await openWith(uri, "application/octet-stream"); await sleep(1500);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().waitForSelector("#ids", { timeout: 30_000 });
  const noX = await pg().locator(L + ".clearable .clr").isHidden();
  await click(L + ".chips .chip:has-text('Paste')");
  await click(L + ".bottom .btn.fill:has-text('Decrypt')");
  await pg().waitForFunction(() => /That secret key doesn't open this file\./.test(document.body.innerText), null, { timeout: 60_000 });
  const kept = (await pg().locator("#ids").inputValue()) === wrong;
  await click(L + ".clearable .clr");
  const v = await pg().locator("#ids").inputValue(), errAfter = (await text(L + "main .err")) || "";
  expect(noX && kept && v === "" && errAfter === "", `× hidden when empty: ${noX}; wrong key kept: ${kept}; after ×: '${v.slice(0, 16)}' err '${errAfter}'`);
  await setClip(id);
  await click(L + ".chips .chip:has-text('Paste')");
  await click(L + ".bottom .btn.fill:has-text('Decrypt')");
  await pg().waitForSelector(L + ".preview", { timeout: 60_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  expect((await text(L + "main")).includes("opened after a wrong key"), "the right key didn't open it");
});
await run("D7", [], "A secret key pasted with Android's own Paste (not Tyst's button) is taken off the clipboard once the file opens", async () => {
  const [id, rcpt] = agego("keygen-pq").trim().split("\n");
  fs.writeFileSync("/tmp/d7.txt", "opened with a key from Android's Paste\n");
  agego("enc-key", rcpt, "/tmp/d7.txt", "/tmp/d7.txt.age");
  await device.push(fs.readFileSync("/tmp/d7.txt.age"), "/data/local/tmp/d7.txt.age.src");
  const uri = await mediaFile("d7.txt.age", "cat /data/local/tmp/d7.txt.age.src");
  await start(); await setClip(id);
  await openWith(uri, "application/octet-stream"); await sleep(1500);
  if (await pg().locator(L + ".bottom .btn.fill:has-text('Continue')").count()) await click(L + ".bottom .btn.fill");
  await pg().waitForSelector("#ids", { timeout: 30_000 });
  await pg().locator("#ids").focus(); await sleep(500);
  await sh("input keycombination KEYCODE_CTRL_LEFT KEYCODE_V"); await sleep(1500);   // Android's paste, not Tyst's button
  const pasted = (await pg().locator("#ids").inputValue()).trim() === id;
  await click(L + ".bottom .btn.fill:has-text('Decrypt')");
  await pg().waitForSelector(L + ".preview", { timeout: 60_000 }); await sleep(800);
  if (await pg().locator(L + ".preview.veil").count()) await click(L + ".preview.veil");
  const opened = (await text(L + "main")).includes("opened with a key from Android's Paste");
  const after = await clip();
  expect(pasted && opened && after === "", `pasted by Android: ${pasted}; opened: ${opened}; clipboard after: ${after ? after.slice(0, 16) + "…" : "empty"}`);
});
await run("C6", [], "Hardware key: Tyst locks to a test hardware key and Go age 1.4 opens it; Decrypt says Tyst can't open such a file", async () => {
  const seed = "tyst e2e pq", rcpt = agego("keygen-tag", "pq", seed).trim();
  await start(); await toLockStep();
  await setClip(rcpt);
  await click(L + ".chip:has-text('Paste a key')");
  const row = await text(L + ".list .row");
  await click(L + ".bottom .btn.fill");
  await pg().waitForSelector(L + ".done", { timeout: 30_000 }); await sleep(600);
  const summary = await text(L + ".done .muted");
  await click(L + ".btn:has-text('Copy as text')");
  const armored = await clip();
  fs.writeFileSync("/tmp/hw.age", armored);
  agego("dec-tag-pq", seed, "/tmp/hw.age", "/tmp/hw.txt");
  const out = fs.readFileSync("/tmp/hw.txt", "utf8");
  expect(/Hardware key · post-quantum/.test(row || "") && summary === "Locked to a hardware key" && out === "for the key tests", `row: ${row}; summary: ${summary}; age opened: ${JSON.stringify(out)}`);
  // The same file, opened in Tyst: it says it can't, and Continue stays off.
  await device.push(Buffer.from(armored), "/data/local/tmp/hw.age.src");
  const uri = await mediaFile("hw.txt.age", "cat /data/local/tmp/hw.age.src");
  await openWith(uri, "application/octet-stream"); await sleep(1500);
  const box = await text(L + ".ready");
  const off = await pg().locator(L + ".bottom .btn.fill").isDisabled();
  expect(/can't decrypt here/i.test(box || "") && /locked to a hardware key/i.test(box || "") && /Tyst can't open it/.test(box || "") && off, `box: ${box}; Continue disabled: ${off}`);
  return summary;
});

await run("D3", [38], "A second share while a big one is arriving is turned away; the first arrives", async () => {
  await start();
  const send = uri => sh(`am start -a android.intent.action.SEND -d ${uri} -t application/octet-stream --eu android.intent.extra.STREAM ${uri} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  await send(U.big); await sleep(300); await send(U["note.txt"]);
  let msg = "";
  for (let i = 0; i < 20 && !/Still receiving/.test(msg); i++) { msg = (await text("#snack.show")) || msg; await sleep(150); }
  await pg().waitForSelector(L + ".list .row", { timeout: 90_000 });
  const rows = await pg().locator(L + ".list .row").allInnerTexts();
  expect(/Still receiving/.test(msg) && rows.length === 1 && rows[0].includes("video-80mb"), `message: ${msg}; rows: ${JSON.stringify(rows)}`);
});
async function pickHuge(tabName, zoneSel, name) {
  await start(); await tab(tabName);
  await click(zoneSel); await sleep(3000);
  const how = await pickFile(name);
  await sleep(3000);
  const top = await sh("dumpsys activity activities | grep -m1 topResumedActivity");
  log(`  tapped ${how}; on top now: ${top}`);
  if (!top.includes(PKG)) { await shot(`pick-${name}`); fs.writeFileSync(`${OUT}/pick-${name}.xml`, await ui()); await tapUi(/^(Select|SELECT|Open|OPEN)$/).catch(() => {}); await sleep(3000); }
  await attach(); await sleep(1500);
}
await run("D4", [36], "Choose files: a file over 100 MB is marked too large and Continue is off", async () => {
  await pickHuge("Encrypt", L + "label.zone:has-text('Choose files')", "huge-101mb.bin");
  const row = await text(L + ".list .row"), off = await pg().locator(L + ".bottom .btn.fill").isDisabled().catch(() => null);
  expect(/too large/.test(row || "") && off === true, `row: ${row}; Continue disabled: ${off}`);
});
await run("D5", [37], "Decrypt: an .age file over 100 MB is refused before decrypting", async () => {
  U.hugeAge = U.hugeAge || await mediaFile("huge-101mb.age", "head -c 105906176 /dev/urandom", "application/octet-stream");
  await pickHuge("Decrypt", L + "label.zone", "huge-101mb.age");
  const body = await text(L + "main"), off = await pg().locator(L + ".bottom .btn.fill").isDisabled().catch(() => null);
  expect(/too large/.test(body) && off !== false, `screen: ${body.slice(0, 200)}; Continue disabled: ${off}`);
});

fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter(r => !r.ok);
log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
for (const r of results) log(`${r.ok ? "PASS" : "FAIL"}  ${r.id}  rows ${r.rows.join(",") || "-"}  ${r.title}${r.ok ? "" : "  → " + r.detail}`);
process.exit(failed.length ? 1 : 0);
