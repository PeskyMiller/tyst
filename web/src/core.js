import * as age from "age-encryption";

export const LIB_VERSION = "0.3.1";

// Running inside the Tyst Android app (a native bridge is present)?
export const NATIVE = typeof window !== "undefined" && typeof window.TystNative !== "undefined";
export const SAVE_OK = new Set("gif png jpg jpeg webp mp4 webm txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig".split(" "));

export function isArmored(bytes) {
  const head = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();
  return head.startsWith("-----BEGIN AGE ENCRYPTED FILE-----");
}

export function parseRecipients(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
}

export function parseIdentities(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => /^AGE-SECRET-KEY-/.test(l));
}

// opts: {passphrase} or {recipients:[...]}; data: Uint8Array|string; returns armored string
export async function encryptArmored(data, opts) {
  const e = new age.Encrypter();
  if (opts.passphrase != null) e.setPassphrase(opts.passphrase);
  else {
    if (!opts.recipients.length) throw new Error("Add at least one recipient (a public key starting with age1).");
    const pq = opts.recipients.filter(r => r.startsWith("age1pq1")).length;
    if (pq && pq < opts.recipients.length) throw new Error("Post-quantum and classic keys can't be mixed in one file, because the classic key would undo the post-quantum protection. Use all post-quantum or all classic keys.");
    for (const r of opts.recipients) {
      if (r.startsWith("ssh-")) throw new Error("SSH keys aren't supported on this page. Use an age1… key, or the age command.");
      try { e.addRecipient(r); } catch { throw new Error("This doesn't look like a valid age public key: " + r.slice(0, 24) + "…"); }
    }
  }
  return age.armor.encode(await e.encrypt(data));
}

// Which stanza types the (unencrypted) header names: "scrypt", "X25519", "mlkem768x25519", ...
export function stanzaTypes(raw) {
  const head = new TextDecoder("latin1").decode(raw.slice(0, 16384));
  const end = head.indexOf("\n---");
  return [...(end > 0 ? head.slice(0, end) : head).matchAll(/\n-> (\S+)/g)].map(m => m[1]);
}

// input: Uint8Array (binary or armored). opts: {passphrase?, identities:[...]}
export async function decryptAny(input, opts) {
  let raw = input;
  if (isArmored(input)) {
    try { raw = age.armor.decode(new TextDecoder().decode(input)); }
    catch { throw new Error("The encrypted text is incomplete or damaged. Copy the whole block, including the BEGIN and END lines."); }
  }
  if (!new TextDecoder("latin1").decode(raw.slice(0, 19)).startsWith("age-encryption.org/")) throw new Error("This isn't an age encrypted file.");
  const ids = opts.identities || [];
  if (!opts.passphrase && !ids.length) throw new Error("Enter the passphrase or a secret key.");
  const types = stanzaTypes(raw);
  if (types.includes("scrypt") && !opts.passphrase) throw new Error("This file is locked with a passphrase, not a key. Enter the passphrase.");
  if (types.length && !types.includes("scrypt") && !ids.length) throw new Error("This file is locked to a key, not a passphrase. Paste the secret key.");
  const d = new age.Decrypter();
  if (opts.passphrase) d.addPassphrase(opts.passphrase);
  for (const id of ids) {
    try { d.addIdentity(id); } catch { throw new Error("A secret key couldn't be read. It should start with AGE-SECRET-KEY-."); }
  }
  try { return await d.decrypt(raw); }
  catch (err) {
    const m = String(err && err.message || err);
    if (/no identity matched/i.test(m)) {
      if (types.includes("scrypt")) throw new Error("Wrong passphrase.");
      if (types.includes("mlkem768x25519") && !ids.some(i => i.startsWith("AGE-SECRET-KEY-PQ-"))) throw new Error("This file is locked to a post-quantum key (AGE-SECRET-KEY-PQ-…). The key you entered doesn't match.");
      throw new Error("None of the secret keys you entered match this file.");
    }
    throw new Error("Couldn't decrypt: the file looks damaged or incomplete. (" + m + ")");
  }
}

export async function newKey(pq) {
  const id = pq ? await age.generateHybridIdentity() : await age.generateX25519Identity();
  const pub = await age.identityToRecipient(id);
  return { id, pub };
}

export async function publicFor(id) { return age.identityToRecipient(id); }

export function keyFile(k, date = new Date()) {
  const ts = date.toISOString().replace(/\.\d+Z$/, "Z");
  return `# created: ${ts}\n# public key: ${k.pub}\n${k.id}\n`;
}

export function extOf(name) { const m = /\.([A-Za-z0-9]+)$/.exec(name || ""); return m ? m[1].toLowerCase() : ""; }

export function decryptedName(name) {
  if (!name) return "decrypted.txt";
  let n = name.replace(/\.age\.txt$/i, "").replace(/\.age$/i, "");
  if (n === name) n = name.replace(/\.[^.]+$/, "") + ".decrypted";
  return n || "decrypted";
}

// Armored text back to the binary age format (what the age command writes by default)
export function dearmor(text) { return age.armor.decode(text); }

// Plan how to save a file. The app can save anything; the web sandbox only allows some types, others get zipped
export function savePlan(name, bytes) {
  if (NATIVE || SAVE_OK.has(extOf(name))) return { filename: name, data: bytes, zipped: false };
  return { filename: name + ".zip", data: zipStore(name, bytes), zipped: true };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// Minimal single-file ZIP, "stored" (no compression), UTF-8 name
export function zipStore(name, data, date = new Date()) {
  const nm = new TextEncoder().encode(name.replace(/^.*[\\/]/, ""));
  const crc = crc32(data), size = data.length;
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const lh = new DataView(new ArrayBuffer(30));
  lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
  lh.setUint16(10, time, true); lh.setUint16(12, day, true); lh.setUint32(14, crc, true);
  lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
  const cd = new DataView(new ArrayBuffer(46));
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
  cd.setUint16(10, 0, true); cd.setUint16(12, time, true); cd.setUint16(14, day, true); cd.setUint32(16, crc, true);
  cd.setUint32(20, size, true); cd.setUint32(24, size, true); cd.setUint16(28, nm.length, true);
  cd.setUint32(42, 0, true);
  const cdOff = 30 + nm.length + size, cdLen = 46 + nm.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, cdLen, true); end.setUint32(16, cdOff, true);
  const out = new Uint8Array(cdOff + cdLen + 22);
  let o = 0; const put = a => { out.set(a, o); o += a.length; };
  put(new Uint8Array(lh.buffer)); put(nm); put(data); put(new Uint8Array(cd.buffer)); put(nm); put(new Uint8Array(end.buffer));
  return out;
}

const ALPH = "abcdefghjkmnpqrstuvwxyz23456789"; // 31 symbols, no look-alikes
export function suggestPassphrase(groups = 6, len = 4) {
  const out = []; const buf = new Uint8Array(1);
  for (let g = 0; g < groups; g++) {
    let s = "";
    while (s.length < len) { crypto.getRandomValues(buf); if (buf[0] < 248) s += ALPH[buf[0] % 31]; }
    out.push(s);
  }
  return out.join("-");
}

export function fmtBytes(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

export function asText(bytes) {
  try { const s = new TextDecoder("utf-8", { fatal: true }).decode(bytes); return /[\x00-\x08\x0e-\x1f]/.test(s) ? null : s; } catch { return null; }
}

// How a file is locked, read from its unencrypted header: "pass", "pq" (post-quantum key) or "key" (classic key).
// Returns { lock, raw } with the binary file, or throws if it isn't an age file.
export function detectLock(input) {
  let raw = input;
  if (isArmored(input)) {
    try { raw = age.armor.decode(new TextDecoder().decode(input)); }
    catch { throw new Error("The encrypted text is incomplete or damaged. Copy the whole block, including the BEGIN and END lines."); }
  }
  if (!new TextDecoder("latin1").decode(raw.slice(0, 19)).startsWith("age-encryption.org/")) throw new Error("This isn't an age encrypted file.");
  const types = stanzaTypes(raw);
  const lock = types.includes("scrypt") ? "pass" : types.includes("mlkem768x25519") ? "pq" : "key";
  return { lock, raw };
}

// Image type from the file's first bytes, for previews. Returns a MIME type or null.
export function imageType(b) {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// A short, honest hint about a passphrase.
export function passHint(p, generated) {
  if (!p) return { level: "none", text: "There's no way to recover a forgotten passphrase." };
  if (generated) return { level: "ok", text: "Strong · about 118 bits of randomness" };
  if (p.length < 8) return { level: "bad", text: "Too short. Anyone with the file could guess it." };
  if (p.length < 14) return { level: "warn", text: "Short passphrases can be guessed offline. Generate one instead?" };
  return { level: "ok", text: "Long enough, as long as it isn't a common phrase." };
}

// Checks one public key. Returns { key, pq } or { error } with a message for people.
export function checkRecipient(input) {
  const r = (input || "").trim();
  if (r.startsWith("ssh-")) return { error: "SSH keys aren't supported here. Use an age1… public key." };
  if (!r.startsWith("age1")) return { error: "That isn't a public key. Public keys start with age1." };
  try { new age.Encrypter().addRecipient(r); } catch { return { error: "That public key isn't valid. Check that you copied all of it." }; }
  return { key: r, pq: r.startsWith("age1pq1") };
}
