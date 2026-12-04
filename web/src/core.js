// Everything that touches the age format. The encryption itself is done by the age-encryption
// library; this file turns its errors into messages for people and reads file headers.
import * as age from "age-encryption";
import { bech32 } from "@scure/base";
import { p256 } from "@noble/curves/nist.js";

const ARMOR_BEGIN = "-----BEGIN AGE ENCRYPTED FILE-----";

// Secret keys are Bech32, so case doesn't matter; the library wants upper case.
export function parseIdentities(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(l => /^AGE-SECRET-KEY-/i.test(l)).map(l => l.toUpperCase());
}

// The kinds of public key Tyst encrypts to, longest prefix first, and whether each is post-quantum.
// Anything else is refused, so a new kind can't slip past the mixing check below.
const RECIPIENT_KINDS = [["age1pq1", true], ["age1", false]];

// Checks one public key. Returns { key, pq, hw } or { error } with a message for people.
// hw: a hardware key (age1tag1… or age1tagpq1…), which Tyst can lock files to but never open.
export function checkRecipient(input) {
  const r = (input || "").trim();
  // The easy slip: pasting the secret half where the public half belongs. Say so plainly.
  if (/^AGE-SECRET-KEY-/i.test(r)) return { secret: true, error: "That's a secret key. Never share it: anyone who has it can open your files. To use it yourself, go to Keys › I already have a key." };
  if (/^AGE-PLUGIN-/i.test(r)) return { error: "That's a plugin key, not a public key. Use the age1… public key." };
  if (r.startsWith("ssh-")) return { error: "SSH keys aren't supported here. Use an age1… public key." };
  // Hardware keys. The library writes files for them in the format age 1.3 introduced (p256tag,
  // mlkem768p256tag). age 1.4 writes a newer one (…v2), because with the older one someone with a lot of
  // computing power could tell which files were sent to the same person (not what's in them). Tyst
  // uses the library as it is, rather than its own encryption code, and gets the newer format when
  // the library does. Hardware-key plugins open both.
  if (/^age1tag/i.test(r)) {
    const t = parseTagRecipient(r), key = r.toLowerCase();   // the library wants lower case
    if (!t) return { error: "That public key isn't valid. Check that you copied all of it." };
    try { new age.Encrypter().addRecipient(key); } catch { return { error: "That public key isn't valid. Check that you copied all of it." }; }
    return { key, pq: t.pq, hw: true };
  }
  const kind = RECIPIENT_KINDS.find(([prefix]) => r.toLowerCase().startsWith(prefix));
  if (!kind) return { error: "That isn't a public key. Public keys start with age1." };
  try { new age.Encrypter().addRecipient(r); } catch { return { error: "That public key isn't valid. Check that you copied all of it." }; }
  return { key: r, pq: kind[1] };
}

// Reads an age1tag1… or age1tagpq1… key without encrypting anything: is it well formed, and is its
// P-256 part a point on the curve? Returns { pq } or null. (The library only checks the length.)
function parseTagRecipient(s) {
  const lower = s.toLowerCase();
  if (s !== lower && s !== s.toUpperCase()) return null;   // Bech32 is all one case
  try {
    const { prefix, words } = bech32.decode(lower, false), bytes = bech32.fromWords(words);
    if (prefix === "age1tag" && bytes.length === 33) { p256.Point.fromBytes(bytes); return { pq: false }; }
    // ML-KEM-768 public key (1184 bytes), then an uncompressed P-256 point (65 bytes).
    if (prefix === "age1tagpq" && bytes.length === 1249) { p256.Point.fromBytes(bytes.subarray(1184)); return { pq: true }; }
  } catch { /* not Bech32, or not a point on the curve */ }
  return null;
}

// Big files are fed to the library in 1 MB pieces, so onProgress(done, total) can say how far it is.
const PROGRESS_FROM = 4 * 1024 * 1024, PIECE = 1024 * 1024;
function piecesOf(bytes, onProgress) {
  let off = 0;
  return new ReadableStream({ pull(ctrl) {
    if (off >= bytes.length) { ctrl.close(); return; }
    const end = Math.min(off + PIECE, bytes.length);
    ctrl.enqueue(bytes.subarray(off, end)); off = end; onProgress(off, bytes.length);
  } });
}
async function readAll(stream) {
  const parts = []; let n = 0; const r = stream.getReader();
  try {
    for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; }
  } catch (e) {
    for (const p of parts) p.fill(0);   // pieces of a file that failed to decrypt: never used, so overwrite them
    throw e;
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; p.fill(0); }
  return out;
}
const withProgress = (data, onProgress) => onProgress && data instanceof Uint8Array && data.length >= PROGRESS_FROM;

// opts: { passphrase } or { recipients: [...] }. data: Uint8Array or string. Returns armored text.
export async function encryptArmored(data, opts, onProgress) {
  const e = new age.Encrypter();
  if (opts.passphrase != null) e.setPassphrase(opts.passphrase);
  else {
    if (!opts.recipients.length) throw new Error("Add the public key of whoever should open it.");
    const checked = opts.recipients.map(checkRecipient);
    const bad = checked.find(r => r.error);
    if (bad) throw new Error(bad.error);
    // A classic key next to a post-quantum one would undo the post-quantum protection.
    if (new Set(checked.map(r => r.pq)).size > 1) throw new Error("Post-quantum and classic keys can't be mixed in one file.");
    for (const r of checked) e.addRecipient(r.key);
  }
  const out = withProgress(data, onProgress) ? await readAll(await e.encrypt(piecesOf(data, onProgress))) : await e.encrypt(data);
  return age.armor.encode(out);
}

// The binary age file, from either binary or armored (text) input. Throws if it isn't one.
function toBinary(input) {
  let raw = input;
  if (new TextDecoder().decode(input.slice(0, 64)).trimStart().startsWith(ARMOR_BEGIN)) {
    try { raw = age.armor.decode(new TextDecoder().decode(input)); }
    catch { throw new Error("The encrypted text is incomplete or damaged. Copy the whole block, including the BEGIN and END lines."); }
  }
  if (!new TextDecoder("latin1").decode(raw.slice(0, 19)).startsWith("age-encryption.org/")) throw new Error("This isn't an age encrypted file.");
  return raw;
}

// Which stanza types the (unencrypted) header names: "scrypt", "X25519", "mlkem768x25519", ...
export function stanzaTypes(raw) {
  const head = new TextDecoder("latin1").decode(raw.slice(0, 16384));
  const end = head.indexOf("\n---");
  return [...(end > 0 ? head.slice(0, end) : head).matchAll(/\n-> (\S+)/g)].map(m => m[1]);
}

// Stanza types of classic (not post-quantum) keys. A file locked to any of these is only as strong as that key.
const CLASSIC_STANZAS = ["X25519", "p256tag", "p256tagv2", "piv-p256", "ssh-ed25519", "ssh-rsa"];
const isPQStanza = t => /mlkem/i.test(t);
// Hardware keys (YubiKeys, a computer's security chip): their secret key never leaves the device.
const HARDWARE_STANZAS = ["p256tag", "p256tagv2", "mlkem768p256tag", "mlkem768p256tagv2", "piv-p256"];

// How a file is locked: "pass", "hw" (only hardware keys, so Tyst can't open it), "pq" (only post-quantum
// keys), "mixed" (post-quantum and classic keys) or "key" (classic keys). Also returns the binary file.
export function detectLock(input) {
  const raw = toBinary(input);
  const types = stanzaTypes(raw);
  if (types.includes("scrypt")) return { lock: "pass", raw };
  if (types.length && types.every(t => HARDWARE_STANZAS.includes(t))) return { lock: "hw", raw };
  const pq = types.some(isPQStanza), classic = types.some(t => CLASSIC_STANZAS.includes(t));
  return { lock: pq && classic ? "mixed" : pq ? "pq" : "key", raw };
}

// scrypt needs 128 × 8 × 2^logN bytes of memory: 2^19 is 512 MB, about what a phone can spare.
// age writes 18; the library itself stops at 20, which needs 1 GB and can crash the app.
const MAX_SCRYPT_LOG_N = 19;
function scryptLogN(raw) {
  const m = /\n-> scrypt \S+ (\d+)/.exec(new TextDecoder("latin1").decode(raw.slice(0, 16384)));
  return m ? Number(m[1]) : null;
}

// Wrong passphrase or none of the keys match: the caller may ask for another one.
const noMatch = message => Object.assign(new Error(message), { noMatch: true });

// input: Uint8Array, binary or armored. opts: { passphrase?, identities: [...] }
export async function decryptAny(input, opts, onProgress) {
  const raw = toBinary(input);
  const ids = opts.identities || [];
  if (!opts.passphrase && !ids.length) throw new Error("Enter the passphrase or a secret key.");
  const types = stanzaTypes(raw);
  if (types.includes("scrypt") && !opts.passphrase) throw new Error("This file is locked with a passphrase, not a key. Enter the passphrase.");
  if (types.includes("scrypt") && scryptLogN(raw) > MAX_SCRYPT_LOG_N) throw new Error("This file's passphrase protection needs more memory than a phone can spare. Open it with age on a computer.");
  if (types.length && !types.includes("scrypt") && !ids.length) throw new Error("This file is locked to a key, not a passphrase. Paste the secret key.");
  if (types.length && types.every(t => HARDWARE_STANZAS.includes(t))) throw new Error("This file is locked to a hardware key. Tyst can't open it. Use the computer with the hardware key.");
  const d = new age.Decrypter();
  if (opts.passphrase) d.addPassphrase(opts.passphrase);
  for (const id of ids) {
    try { d.addIdentity(id); } catch { throw new Error("A secret key couldn't be read. It should start with AGE-SECRET-KEY-."); }
  }
  try { return withProgress(raw, onProgress) ? await readAll(await d.decrypt(piecesOf(raw, onProgress))) : await d.decrypt(raw); }
  catch (err) {
    const m = String(err && err.message || err);
    if (/no identity matched/i.test(m)) {
      if (types.includes("scrypt")) throw noMatch("Wrong passphrase.");
      const pqOnly = types.some(isPQStanza) && !types.some(t => CLASSIC_STANZAS.includes(t));
      if (pqOnly && !ids.some(i => i.startsWith("AGE-SECRET-KEY-PQ-"))) throw noMatch("This file is locked to a post-quantum key (AGE-SECRET-KEY-PQ-…). The key you entered doesn't match.");
      throw noMatch(ids.length > 1 ? "None of these secret keys open this file." : "That secret key doesn't open this file.");
    }
    throw new Error("Couldn't decrypt: the file looks damaged or incomplete. (" + m + ")");
  }
}

// Armored text back to the binary age format (what the age command writes by default).
export function dearmor(text) { return age.armor.decode(text); }

// A secret key you already have: checks it and works out its public key. Returns { id, pub, pq } or { error }.
export async function keyFromSecret(text) {
  const ids = parseIdentities(text || "");
  if (/AGE-PLUGIN-/i.test(text || "") && !ids.length) return { error: "Plugin keys (AGE-PLUGIN-…) aren't supported. Use an AGE-SECRET-KEY-… key." };
  if (!ids.length) return { error: "That isn't a secret key. It starts with AGE-SECRET-KEY-." };
  if (ids.length > 1) return { error: "That's more than one secret key. Add them one at a time." };
  try { return { id: ids[0], pub: await age.identityToRecipient(ids[0]), pq: ids[0].startsWith("AGE-SECRET-KEY-PQ-") }; }
  catch { return { error: "That secret key isn't valid. Check that you copied all of it." }; }
}

export async function newKey(pq) {
  const id = pq ? await age.generateHybridIdentity() : await age.generateX25519Identity();
  return { id, pub: await age.identityToRecipient(id) };
}

// The same layout as age-keygen's key files.
export function keyFile(k, date = new Date()) {
  const ts = date.toISOString().replace(/\.\d+Z$/, "Z");
  return `# created: ${ts}\n# public key: ${k.pub}\n${k.id}\n`;
}

export function decryptedName(name) {
  if (!name) return "decrypted.txt";
  let n = name.replace(/\.age\.txt$/i, "").replace(/\.age$/i, "");
  if (n === name) n = name.replace(/\.[^.]+$/, "") + ".decrypted";
  return n || "decrypted";
}

// 6 groups of 4 from 31 symbols with no look-alikes: about 118 bits.
const ALPH = "abcdefghjkmnpqrstuvwxyz23456789";
export function suggestPassphrase(groups = 6, len = 4) {
  const out = []; const buf = new Uint8Array(1);
  for (let g = 0; g < groups; g++) {
    let s = "";
    while (s.length < len) { crypto.getRandomValues(buf); if (buf[0] < 248) s += ALPH[buf[0] % 31]; }   // 248 = 8 × 31: no bias
    out.push(s);
  }
  return out.join("-");
}

// A few of the passphrases attackers try first. Not a strength meter: just the obvious ones.
const COMMON = /^(password|passw0rd|passord|lösenord|losenord|salasana|kodeord|qwerty|qwertz|azerty|asdf|letmein|iloveyou|welcome|admin|secret|hemlig|test|abc|1q2w3e|0?1?2?3?4?5?6?7?8?9?0?)+\d*[!.]?$/i;

export function passHint(p, generated) {
  if (!p) return { level: "none", text: "There's no way to recover a forgotten passphrase." };
  if (generated) return { level: "ok", text: "Strong · about 118 bits of randomness" };
  if (/^(.)\1*$/.test(p) || COMMON.test(p)) return { level: "bad", text: "This is one of the first things anyone would try. Generate one instead." };
  if (p.length < 8) return { level: "bad", text: "Too short. Anyone with the file could guess it." };
  if (p.length < 14) return { level: "warn", text: "Short passphrases can be guessed offline. Generate one instead?" };
  return { level: "ok", text: "Long enough, as long as it isn't a common phrase." };
}

export function fmtBytes(n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB"; }

// Files shown as text when decrypted. Others that happen to be text inside (.rtf, .html, .svg) are
// left to an app that understands them, instead of showing their raw codes. No extension: try.
const PLAIN = new Set(["txt", "text", "md", "markdown", "csv", "tsv", "json", "log", "ini", "conf", "cfg", "yaml", "yml", "toml", "asc", "pem", "pub"]);
export function isPlainTextName(name) {
  const m = /\.([^./\\]+)$/.exec(name || "");
  return !m || PLAIN.has(m[1].toLowerCase());
}

// The text, if the bytes are valid UTF-8 without control characters; otherwise null.
export function asText(bytes) {
  try { const s = new TextDecoder("utf-8", { fatal: true }).decode(bytes); return /[\x00-\x08\x0e-\x1f]/.test(s) ? null : s; } catch { return null; }
}

// Image type from the first bytes, for previews. Returns a MIME type or null.
export function imageType(b) {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}
