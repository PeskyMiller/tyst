// Checks files Tyst locks to a hardware key (written by the age-encryption library) open with the official
// Go age library (age 1.4), using a test hardware key built on Go's own HPKE and tag code (e2e/agego).
// Run in CI after building the helper:
//
//   node test/interop.mjs path/to/agego
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as c from "../src/core.js";

const agego = process.argv[2];
if (!agego) { console.error("usage: node test/interop.mjs path/to/agego"); process.exit(2); }
const go = (...args) => execFileSync(agego, args, { encoding: "utf8" }).trim();
const dir = mkdtempSync(join(tmpdir(), "tyst-interop-"));
let failed = 0;
try {
  for (const kind of ["classic", "pq"]) {
    const recipient = go("keygen-tag", kind, "tyst interop " + kind);
    const r = c.checkRecipient(recipient);
    if (r.error || !r.hw || r.pq !== (kind === "pq")) throw new Error(`Tyst didn't accept Go's ${kind} hardware key ${recipient}: ${r.error}`);
    for (const armored of [true, false]) {
      const text = `locked by Tyst to a ${kind} hardware key ✓`;
      const out = await c.encryptArmored(text, { recipients: [recipient] });
      const inFile = join(dir, `${kind}-${armored}.age`), outFile = join(dir, `${kind}-${armored}.txt`);
      writeFileSync(inFile, armored ? out : c.dearmor(out));
      // age 1.4's unlinkable stanza, not the old p256tag / mlkem768p256tag.
      const want = kind === "pq" ? "mlkem768p256tagv2" : "p256tagv2";
      const header = new TextDecoder("latin1").decode(c.dearmor(out)).split("\n---")[0];
      if (!header.includes("\n-> " + want + " ")) { failed++; console.log(`FAIL ${kind}: expected a ${want} stanza`); }
      try {
        go("dec-tag-" + kind, "tyst interop " + kind, inFile, outFile);
        const got = readFileSync(outFile, "utf8");
        if (got !== text) throw new Error("got " + JSON.stringify(got));
        console.log(`ok   ${kind}${armored ? ", armored" : ""}: opened by Go age 1.4`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${kind}${armored ? ", armored" : ""}: ${e.stderr || e.message}`);
      }
    }
    // A different hardware key must not open it.
    const other = join(dir, `${kind}-other.age`);
    writeFileSync(other, c.dearmor(await c.encryptArmored("x", { recipients: [go("keygen-tag", kind, "someone else")] })));
    try { go("dec-tag-" + kind, "tyst interop " + kind, other, join(dir, "x")); failed++; console.log(`FAIL ${kind}: another key's file opened`); }
    catch { console.log(`ok   ${kind}: another hardware key's file doesn't open`); }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
