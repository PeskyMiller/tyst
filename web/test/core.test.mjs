// Tests for the encryption helpers. Run with: cd web && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import * as age from "age-encryption";
import * as c from "../src/core.js";

const enc = s => new TextEncoder().encode(s);
const dec = b => new TextDecoder().decode(b);
const PASS = "a-long-test-passphrase-123";

test("passphrase round trip, armored", async () => {
  const armored = await c.encryptArmored("hej då ✓", { passphrase: PASS });
  assert.ok(armored.startsWith("-----BEGIN AGE ENCRYPTED FILE-----"));
  assert.equal(dec(await c.decryptAny(enc(armored), { passphrase: PASS })), "hej då ✓");
});

test("binary .age (dearmored) decrypts too", async () => {
  const bin = c.dearmor(await c.encryptArmored("binary", { passphrase: PASS }));
  assert.equal(dec(bin.slice(0, 21)), "age-encryption.org/v1");
  assert.equal(dec(await c.decryptAny(bin, { passphrase: PASS })), "binary");
});

test("classic and post-quantum keys round trip", async () => {
  for (const pq of [false, true]) {
    const k = await c.newKey(pq);
    assert.ok(k.pub.startsWith(pq ? "age1pq1" : "age1"));
    const armored = await c.encryptArmored(new Uint8Array([0, 1, 2, 255]), { recipients: [k.pub] });
    const out = await c.decryptAny(enc(armored), { identities: c.parseIdentities(c.keyFile(k)) });
    assert.deepEqual([...out], [0, 1, 2, 255]);
  }
});

test("files from the reference library decrypt", async () => {
  const e = new age.Encrypter(); e.setPassphrase(PASS);
  assert.equal(dec(await c.decryptAny(await e.encrypt("from age"), { passphrase: PASS })), "from age");
});

test("mixing post-quantum and classic recipients is refused", async () => {
  const a = await c.newKey(false), b = await c.newKey(true);
  await assert.rejects(c.encryptArmored("x", { recipients: [a.pub, b.pub] }), /can't be mixed/);
});

test("helpful errors", async () => {
  const pw = enc(await c.encryptArmored("x", { passphrase: PASS }));
  const k = await c.newKey(false), other = await c.newKey(false), pq = await c.newKey(true);
  const keyed = enc(await c.encryptArmored("x", { recipients: [k.pub] }));
  const pqFile = enc(await c.encryptArmored("x", { recipients: [pq.pub] }));
  await assert.rejects(c.decryptAny(pw, { passphrase: "wrong" }), /Wrong passphrase/);
  await assert.rejects(c.decryptAny(pw, { identities: [k.id] }), /locked with a passphrase/);
  await assert.rejects(c.decryptAny(keyed, { passphrase: "x" }), /locked to a key/);
  await assert.rejects(c.decryptAny(keyed, { identities: [other.id] }), /That secret key doesn't open this file/);
  await assert.rejects(c.decryptAny(keyed, { identities: [other.id, pq.id] }), /None of these secret keys open this file/);
  await assert.rejects(c.decryptAny(pqFile, { identities: [k.id] }), /post-quantum key/);
  await assert.rejects(c.decryptAny(enc("hello"), { passphrase: "x" }), /isn't an age encrypted file/);
  await assert.rejects(c.decryptAny(enc("-----BEGIN AGE ENCRYPTED FILE-----\nzz\n-----END AGE ENCRYPTED FILE-----"), { passphrase: "x" }), /incomplete or damaged/);
  await assert.rejects(c.encryptArmored("x", { recipients: ["ssh-ed25519 AAAA"] }), /SSH keys/);
});

test("Windows line endings and a byte-order mark are accepted", async () => {
  const armored = await c.encryptArmored("crlf", { passphrase: PASS });
  assert.equal(dec(await c.decryptAny(enc("﻿" + armored.replace(/\n/g, "\r\n")), { passphrase: PASS })), "crlf");
});

test("file names", () => {
  assert.equal(c.decryptedName("photo.jpg.age"), "photo.jpg");
  assert.equal(c.decryptedName("notes.txt.age.txt"), "notes.txt");
  assert.equal(c.decryptedName("mystery.bin"), "mystery.decrypted");
  assert.equal(c.decryptedName(""), "decrypted.txt");
});

test("suggested passphrases are long and random", () => {
  const a = c.suggestPassphrase(), b = c.suggestPassphrase();
  assert.match(a, /^[a-z2-9]{4}(-[a-z2-9]{4}){5}$/);
  assert.notEqual(a, b);
});

test("detectLock tells passphrase, classic and post-quantum files apart", async () => {
  const k = await c.newKey(false), pq = await c.newKey(true);
  assert.equal(c.detectLock(enc(await c.encryptArmored("x", { passphrase: PASS }))).lock, "pass");
  assert.equal(c.detectLock(enc(await c.encryptArmored("x", { recipients: [k.pub] }))).lock, "key");
  assert.equal(c.detectLock(c.dearmor(await c.encryptArmored("x", { recipients: [pq.pub] }))).lock, "pq");
  assert.throws(() => c.detectLock(enc("not age at all")), /isn't an age/);
});

test("imageType recognises common images", () => {
  assert.equal(c.imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), "image/png");
  assert.equal(c.imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg");
  assert.equal(c.imageType(enc("hello world!")), null);
});

test("checkRecipient accepts real keys and explains bad ones", async () => {
  const k = await c.newKey(false), pq = await c.newKey(true);
  assert.deepEqual(c.checkRecipient(" " + k.pub + "\n"), { key: k.pub, pq: false });
  assert.equal(c.checkRecipient(pq.pub).pq, true);
  assert.match(c.checkRecipient("ssh-ed25519 AAAA").error, /SSH/);
  assert.match(c.checkRecipient("hello").error, /start with age1/);
  assert.match(c.checkRecipient(k.pub.slice(0, -3)).error, /isn't valid/);
});

// age 1.4 changed how files for hardware keys are written; the library still writes the old, linkable
// way, so Tyst refuses hardware-key (age1tag…) recipients, classic and post-quantum, until it can.
// Hardware keys, made here in software: a P-256 key (age1tag1…) or ML-KEM-768 + P-256 (age1tagpq1…).
const W = new URL("../node_modules/", import.meta.url).href;
const { p256 } = await import(W + "@noble/curves/nist.js");
const { MLKEM768P256 } = await import(W + "@noble/post-quantum/hybrid.js");
const { bech32, base64nopad } = await import(W + "@scure/base/index.js");
const { sha256 } = await import(W + "@noble/hashes/sha2.js");
const { extract, expand } = await import(W + "@noble/hashes/hkdf.js");
const { chacha20poly1305 } = await import(W + "@noble/ciphers/chacha.js");
function hardwareKey(pq) {
  if (pq) {
    const { publicKey, secretKey } = MLKEM768P256.keygen();
    return { pq, pub: publicKey, secretKey, recipient: bech32.encode("age1tagpq", bech32.toWords(publicKey), false) };
  }
  const secretKey = p256.utils.randomSecretKey(), pub = p256.getPublicKey(secretKey, true);
  return { pq, pub, secretKey, recipient: bech32.encode("age1tag", bech32.toWords(pub), false) };
}
// The hardware key's side, written out from RFC 9180 and age's spec (C2SP age, tagged recipients), for the
// stanzas the library writes (p256tag, mlkem768p256tag). CI also checks against the Go age library.
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const te = x => new TextEncoder().encode(x);
function hardwareIdentity(k) {
  const type = k.pq ? "mlkem768p256tag" : "p256tag", kem = k.pq ? 0x0050 : 0x0010;
  const suite = cat(te("HPKE"), new Uint8Array([0, kem, 0, 1, 0, 3]));
  const lx = (sfx, salt, label, ikm) => extract(sha256, cat(te("HPKE-v1"), sfx, te(label), ikm), salt);
  const le = (sfx, prk, label, info, n) => expand(sha256, prk, cat(new Uint8Array([0, n]), te("HPKE-v1"), sfx, te(label), info), n);
  return { unwrapFileKey(stanzas) {
    for (const st of stanzas) {
      if (st.args[0] !== type) continue;
      const label = te("age-encryption.org/" + type), tag = base64nopad.decode(st.args[1]), encKey = base64nopad.decode(st.args[2]);
      // The tag hashes the P-256 part of the key (all of it for a classic key), cut to 4 bytes.
      const want = extract(sha256, cat(encKey, sha256(k.pq ? k.pub.subarray(1184) : k.pub).subarray(0, 4)), label).subarray(0, 4);
      if (tag.some((b, i) => b !== want[i])) continue;
      let ss;
      if (k.pq) ss = MLKEM768P256.decapsulate(encKey, k.secretKey);
      else {
        const ks = cat(te("KEM"), new Uint8Array([0, 0x10]));
        const dh = p256.getSharedSecret(k.secretKey, encKey, true).subarray(1);
        ss = le(ks, lx(ks, undefined, "eae_prk", dh), "shared_secret", cat(encKey, p256.getPublicKey(k.secretKey, false)), 32);
      }
      const ctx = cat(new Uint8Array([0]), lx(suite, undefined, "psk_id_hash", new Uint8Array(0)), lx(suite, undefined, "info_hash", label));
      const secret = lx(suite, ss, "secret", new Uint8Array(0));
      return chacha20poly1305(le(suite, secret, "key", ctx, 32), le(suite, secret, "base_nonce", ctx, 12)).decrypt(st.body);
    }
    return null;
  } };
}

test("hardware-key recipients: the library writes the files, and the hardware key opens them", async () => {
  for (const pq of [false, true]) {
    const k = hardwareKey(pq);
    assert.deepEqual(c.checkRecipient(k.recipient), { key: k.recipient, pq, hw: true });
    const bin = c.dearmor(await c.encryptArmored("for the hardware key", { recipients: [k.recipient] }));
    const header = new TextDecoder("latin1").decode(bin).split("\n---")[0];
    // The library's format (age 1.3). When the library writes age 1.4's …v2 stanzas, update this test.
    assert.match(header, new RegExp("\n-> " + (pq ? "mlkem768p256tag" : "p256tag") + " \\S{6} \\S+\n"));
    assert.equal(c.detectLock(bin).lock, "hw");
    const d = new age.Decrypter(); d.addIdentity(hardwareIdentity(k));
    assert.equal(dec(await d.decrypt(bin)), "for the hardware key");
    // Another hardware key's identity doesn't match it.
    const other = new age.Decrypter(); other.addIdentity(hardwareIdentity(hardwareKey(pq)));
    await assert.rejects(other.decrypt(bin));
    // And Tyst says plainly it can't open it, instead of asking for a secret key.
    await assert.rejects(c.decryptAny(bin, { identities: ["AGE-SECRET-KEY-1QQQQ"] }), /hardware key/);
  }
});

test("hardware keys follow the mixing rule, and bad ones are explained", async () => {
  const tag = hardwareKey(false).recipient, tagpq = hardwareKey(true).recipient;
  const classic = await c.newKey(false), pq = await c.newKey(true);
  // Post-quantum hardware key with a normal post-quantum key: fine, and still opens with the normal key.
  const both = c.dearmor(await c.encryptArmored("x", { recipients: [tagpq, pq.pub] }));
  assert.equal(c.detectLock(both).lock, "pq");
  assert.equal(dec(await c.decryptAny(both, { identities: c.parseIdentities(c.keyFile(pq)) })), "x");
  const both2 = c.dearmor(await c.encryptArmored("y", { recipients: [tag, classic.pub] }));
  assert.equal(c.detectLock(both2).lock, "key");
  await assert.rejects(c.encryptArmored("x", { recipients: [tag, pq.pub] }), /can't be mixed/);
  await assert.rejects(c.encryptArmored("x", { recipients: [tagpq, classic.pub] }), /can't be mixed/);
  await assert.rejects(c.encryptArmored("x", { recipients: [tag, tagpq] }), /can't be mixed/);
  assert.equal(c.checkRecipient(tag.toUpperCase()).hw, true);
  // Typos, a point that isn't on the curve, and a key cut short.
  assert.match(c.checkRecipient(tag.slice(0, -1) + (tag.endsWith("q") ? "p" : "q")).error, /isn't valid/);
  const offCurve = new Uint8Array(33); offCurve[0] = 2; offCurve.fill(0xff, 1);
  assert.match(c.checkRecipient(bech32.encode("age1tag", bech32.toWords(offCurve), false)).error, /isn't valid/);
  assert.match(c.checkRecipient(tagpq.slice(0, 200)).error, /isn't valid/);
  assert.match(c.checkRecipient("AGE-PLUGIN-YUBIKEY-1QQQQ").error, /plugin key/);
  assert.match(c.checkRecipient("age1zzz").error, /isn't valid/);
  assert.match(c.checkRecipient("hello").error, /start with age1/);
});

test("files locked to post-quantum and classic keys are labelled as mixed", async () => {
  const classic = await c.newKey(false), pq = await c.newKey(true);
  const only = enc(await c.encryptArmored("x", { recipients: [pq.pub] }));
  assert.equal(c.detectLock(only).lock, "pq");
  // The library refuses to make a mixed file, so build one header by hand from two real files.
  const a = c.dearmor(await c.encryptArmored("x", { recipients: [classic.pub] }));
  const head = new TextDecoder("latin1").decode(a);
  const pqStanza = new TextDecoder("latin1").decode(c.dearmor(await c.encryptArmored("x", { recipients: [pq.pub] }))).split("\n---")[0].split("\n").slice(1).join("\n");
  const mixed = new TextEncoder().encode(head.replace("\n-> X25519", "\n" + pqStanza + "\n-> X25519"));
  assert.equal(c.detectLock(mixed).lock, "mixed");
});

test("passphrase files that need too much memory are refused before scrypt runs", async () => {
  const raw = new TextDecoder("latin1").decode(c.dearmor(await c.encryptArmored("x", { passphrase: PASS })));
  const heavy = new Uint8Array([...raw.replace(/(\n-> scrypt \S+ )18/, "$120")].map(ch => ch.charCodeAt(0)));
  await assert.rejects(c.decryptAny(heavy, { passphrase: PASS }), /more memory than a phone/);
});

test("no-match errors are marked so the app can ask for another key", async () => {
  const k = await c.newKey(false), other = await c.newKey(false);
  const keyed = enc(await c.encryptArmored("x", { recipients: [k.pub] }));
  await assert.rejects(c.decryptAny(keyed, { identities: [other.id] }), e => e.noMatch === true);
  await assert.rejects(c.decryptAny(enc("-----BEGIN AGE ENCRYPTED FILE-----\nzz\n-----END AGE ENCRYPTED FILE-----"), { identities: [other.id] }), e => !e.noMatch);
  assert.deepEqual(c.parseIdentities(k.id.toLowerCase()), [k.id]);
});

test("obvious passphrases are flagged", () => {
  for (const p of ["password", "Password1!", "aaaaaaaa", "12345678", "qwerty123", "lösenord2024"]) assert.equal(c.passHint(p).level, "bad", p);
  assert.notEqual(c.passHint("correct horse battery staple").level, "bad");
});

test("a secret key you have gives back its public key, and is refused where a public key goes", async () => {
  for (const pq of [false, true]) {
    const k = await c.newKey(pq);
    const r = await c.keyFromSecret("# a note\n" + k.id + "\n");
    assert.equal(r.pub, k.pub); assert.equal(r.pq, pq);
    assert.equal(c.checkRecipient(k.id).secret, true);
    assert.match(c.checkRecipient(k.id).error, /secret key/);
  }
  assert.match((await c.keyFromSecret("age1abc")).error, /isn't a secret key/);
  const a = await c.newKey(false), b = await c.newKey(false);
  assert.match((await c.keyFromSecret(a.id + "\n" + b.id)).error, /more than one/);
  assert.match((await c.keyFromSecret("AGE-SECRET-KEY-1QQQQ")).error, /isn't valid/);
});

test("only plain-text files are previewed as text", () => {
  for (const n of ["note.txt", "README.md", "data.CSV", "decrypted.txt", "message", "my key.txt"]) assert.equal(c.isPlainTextName(n), true, n);
  for (const n of ["note.rtf", "page.html", "logo.svg", "report.docx", "photo.jpg", "archive.tar.gz"]) assert.equal(c.isPlainTextName(n), false, n);
});
