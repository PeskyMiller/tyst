// Helpers for driving Tyst on an Android emulator: the app's page through Chrome DevTools (debug
// builds allow it; release builds don't), and the rest of the phone through adb.
import { _android as android } from "playwright-core";
import fs from "node:fs";

export const PKG = "io.github.peskymiller.tyst";
export const OUT = process.env.E2E_OUT || "e2e-out";
fs.mkdirSync(OUT, { recursive: true });

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const L = ".screen:not(.leave) ";

let device, page;
export const results = [];

export async function connect() {
  [device] = await android.devices({ omitDriverInstall: true });
  if (!device) throw new Error("No emulator found");
  device.setDefaultTimeout(60_000);
  return device;
}
export const sh = async cmd => (await device.shell(cmd)).toString().trim();

// The page inside Tyst. Found again after Tyst restarts (a new process means a new page).
export async function attach() {
  const wv = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  page = await wv.page();
  page.setDefaultTimeout(30_000);
  await page.waitForSelector(L + "main", { timeout: 30_000 });
  return page;
}
export const pg = () => page;

export async function start({ clean = true } = {}) {
  if (clean) await sh(`am force-stop ${PKG}`);
  await sh(`am start -W -n ${PKG}/.MainActivity`);
  await sleep(1500);
  return attach();
}
// Like tapping the app icon: brings Tyst's task back if it's there.
export const openFromIcon = async () => { await sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1`); await sleep(2500); };
export const home = async () => { await sh("input keyevent KEYCODE_HOME"); await sleep(800); };
export const lock = async () => { await sh("input keyevent KEYCODE_SLEEP"); await sleep(1500); };
export async function unlock() {
  await sh("input keyevent KEYCODE_WAKEUP"); await sleep(800);
  await sh("wm dismiss-keyguard"); await sleep(1500);
}
// The phone's clock, and a time formatted the way the page shows it ("08:42 AM" or "08:42").
export const clock = async () => Number(await sh("date +%s")) * 1000;
export const hm = ms => page.evaluate(t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), ms);

export async function shot(name) {
  try { await device.screenshot({ path: `${OUT}/${name}.png` }); } catch (e) { log(`screenshot ${name} failed: ${e.message}`); }
}
export function log(...a) { const s = a.join(" "); console.log(s); fs.appendFileSync(`${OUT}/log.txt`, s + "\n"); }

// Runs one check. `rows` are the test-sheet rows it covers.
export async function check(id, rows, title, fn) {
  const t0 = Date.now();
  log(`\n=== ${id} ${title} (rows ${rows.join(", ")})`);
  let ok = false, detail = "";
  try { detail = (await fn()) || ""; ok = true; }
  catch (e) {
    detail = e.message.split("\n")[0]; await shot(`fail-${id}`);
    try {
      const q = async sel => (await page.locator(sel).count()) ? (await page.locator(sel).first().innerText()).replace(/\s+/g, " ").slice(0, 400) : "-";
      log(`  on screen: tab=${await q(".nav [aria-current], .nav .on")} | main: ${await q(L + "main")} | sheet: ${await q(".sheet")} | message: ${await q("#snack.show")}`);
    } catch (e2) { log(`  (couldn't read the page: ${e2.message.split("\n")[0]})`); }
    try { log("  android: " + (await sh(`logcat -d -t 40 --pid=$(pidof ${PKG}) 2>/dev/null | tail -15`)).replace(/\n/g, "\n    ")); } catch {}
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  log(`${ok ? "PASS" : "FAIL"} ${id} (${secs}s) ${detail}`);
  results.push({ id, rows, title, ok, detail, secs });
}
export function expect(cond, msg) { if (!cond) throw new Error(msg); }

// ---------- the page ----------
export const text = async sel => (await page.locator(sel).count()) ? (await page.locator(sel).first().innerText()).trim() : null;
export const note = () => text(L + ".notice");
// Tyst hides its bottom bar while the keyboard is up, as on a phone, so put the keyboard away first.
export async function click(sel) {
  const typing = await page.evaluate(() => { const a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) { a.blur(); return true; } return false; });
  if (typing) await sleep(900);
  await page.locator(sel).first().click(); await sleep(450);
}
// Step and result screens have no tab bar: go back (like Android's back button) until it's there.
export async function tab(name) {
  for (let i = 0; i < 4 && !(await page.locator(`.nav button:has-text('${name}')`).isVisible().catch(() => false)); i++) {
    await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.tystBack && window.tystBack(); });
    await sleep(700);
  }
  await click(`.nav button:has-text('${name}')`); await sleep(300);
}

// Encrypts a short text with a passphrase and leaves the result on screen.
export async function textResult(words = "hello from the emulator") {
  await tab("Encrypt");
  if (await page.locator(L + ".done").count()) await click(L + ".bottom .btn");
  await click(L + ".seg button:has-text('Text')");
  await page.locator(L + "textarea").fill(words);
  await click(L + ".bottom .btn.fill");
  await page.locator("#pass").fill("correct horse battery staple 42");
  await click(L + ".bottom .btn.fill");
  await page.waitForSelector(L + ".done", { timeout: 30_000 });
  await sleep(800);
}
export const hasResult = async () => (await page.locator(L + ".done").count()) > 0;

// ---------- Android's own screens, found through UI Automator ----------
export async function ui() {
  await sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1");
  return sh("cat /sdcard/ui.xml");
}
// Finds a node on screen by its text or content description and taps its middle.
export async function tapUi(re, { tries = 10, idRe = null } = {}) {
  for (let i = 0; i < tries; i++) {
    const xml = await ui();
    const nodes = [...xml.matchAll(/<node [^>]*>/g)].map(m => m[0]);
    const attr = (n, k) => (new RegExp(` ${k}="([^"]*)"`).exec(n) || [])[1] || "";
    // Visible text first; then descriptions, but never a file's small "Preview the file" button.
    const ok = n => !idRe || idRe.test(attr(n, "resource-id"));
    const hit = nodes.find(n => re.test(attr(n, "text")) && ok(n)) || nodes.find(n => re.test(attr(n, "content-desc")) && !/^Preview/.test(attr(n, "content-desc")) && ok(n));
    for (const n of hit ? [hit] : []) {
      const t = attr(n, "text"), d = attr(n, "content-desc");
      {
        const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n);
        if (!b) continue;
        const x = (+b[1] + +b[3]) >> 1, y = (+b[2] + +b[4]) >> 1;
        await sh(`input tap ${x} ${y}`); await sleep(1200);
        return `${t || d} @${x},${y}`;
      }
    }
    await sleep(1000);
  }
  fs.writeFileSync(`${OUT}/ui-missing-${String(re).replace(/\W+/g, "_").slice(0, 40)}.xml`, await ui());
  throw new Error(`Nothing on screen matches ${re}`);
}
export async function uiHas(re) { return re.test(await ui()); }
// In Android's file picker or Files app: tap a file by name, searching for it if it isn't on screen.
export async function pickFile(name) {
  const re = new RegExp("^" + name.replace(/[.()]/g, "\\$&") + "$");
  try { return await tapUi(re, { tries: 2 }); } catch {}
  await tapUi(/^Search/, { tries: 3 });
  await sh(`input text '${name.replace(/'/g, "")}'`); await sh("input keyevent KEYCODE_ENTER"); await sleep(2500);
  return tapUi(re, { idRe: /item_title|title/ });   // the result, not the search box or a past search
}

// ---------- files the way other apps hand them over ----------
// Puts a file in Downloads through MediaStore, owned by the shell, and returns its content:// URI.
export async function mediaFile(name, makeCmd, mime = "application/octet-stream") {
  const tmp = `/data/local/tmp/${name}`;
  await sh(`${makeCmd} > '${tmp}'`);
  await sh(`content delete --uri content://media/external/downloads --where "_display_name='${name}'"`);
  // Android's file index is sometimes busy just after the emulator starts: try a few times.
  let id, row = "", ins = "";
  for (let i = 0; i < 5 && !id; i++) {
    if (i) await sleep(3000);
    ins = await sh(`content insert --uri content://media/external/downloads --bind _display_name:s:${name} --bind mime_type:s:${mime} 2>&1`);
    row = await sh(`content query --uri content://media/external/downloads --projection _id --where "_display_name='${name}'"`);
    id = (/_id=(\d+)/.exec(row) || [])[1];
  }
  expect(id, `MediaStore didn't make ${name}: ${row} ${ins}`);
  const uri = `content://media/external/downloads/${id}`;
  const w = await sh(`sh -c "content write --uri ${uri} < '${tmp}'" 2>&1`);
  if (w) log(`  write ${name}: ${w}`);
  const info = await sh(`content query --uri ${uri} --projection _display_name:_size`);
  log(`  ${name}: ${uri} ${info}`);
  return uri;
}
export async function shareIn(uris, mime) {
  // A real app's share grants Tyst access to the file; from adb only the intent's data address is
  // granted, so the file goes in both places.
  if (uris.length === 1) await sh(`am start -a android.intent.action.SEND -d ${uris[0]} -t ${mime} --eu android.intent.extra.STREAM ${uris[0]} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  else await sh(`am start -a android.intent.action.SEND_MULTIPLE -t ${mime} --eial android.intent.extra.STREAM ${uris.join(",")} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  await sleep(2500);
}
export async function openWith(uri, mime) {
  await sh(`am start -a android.intent.action.VIEW -d ${uri} -t ${mime} --grant-read-uri-permission -n ${PKG}/.MainActivity`);
  await sleep(2500);
}
