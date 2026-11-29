// Runs encryption off the main thread, so animations stay smooth while the passphrase
// key-stretching (scrypt) or large files are being processed.
import * as c from "./core.js";

self.onmessage = async ({ data: { id, op, args } }) => {
  try {
    let result;
    const progress = (done, total) => self.postMessage({ id, progress: [done, total] });
    if (op === "encrypt") result = await c.encryptArmored(args[0], args[1], progress);
    else if (op === "decrypt") result = await c.decryptAny(args[0], args[1], progress);
    else if (op === "newKey") result = await c.newKey(args[0]);
    else throw new Error("Unknown operation " + op);
    self.postMessage({ id, ok: true, result }, result instanceof Uint8Array ? [result.buffer] : []);
  } catch (e) {
    self.postMessage({ id, ok: false, error: (e && e.message) || String(e), noMatch: !!(e && e.noMatch) });
  }
};
