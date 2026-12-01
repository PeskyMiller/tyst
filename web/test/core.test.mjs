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
  await assert.rejects(c.decryptAny(keyed, { identities: [other.id] }), /None of the secret keys/);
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
test("hardware-key recipients are refused, also when encrypting", async () => {
  const W = new URL("../node_modules/", import.meta.url).href;
  const { ml_kem768 } = await import(W + "@noble/post-quantum/ml-kem.js");
  const { p256 } = await import(W + "@noble/curves/nist.js");
  const { bech32 } = await import(W + "@scure/base/index.js");
  const b = new Uint8Array(1249);
  b.set(ml_kem768.keygen().publicKey); b.set(p256.getPublicKey(p256.utils.randomSecretKey(), false), 1184);
  const tagpq = bech32.encode("age1tagpq", bech32.toWords(b), false);
  const tag = bech32.encode("age1tag", bech32.toWords(p256.getPublicKey(p256.utils.randomSecretKey(), true)), false);
  for (const r of [tagpq, tag]) assert.match(c.checkRecipient(r).error, /Hardware-key recipients/);
  await assert.rejects(c.encryptArmored("x", { recipients: [tagpq] }), /Hardware-key recipients/);
  const classic = await c.newKey(false), pq = await c.newKey(true);
  await assert.rejects(c.encryptArmored("x", { recipients: [pq.pub, classic.pub] }), /can't be mixed/);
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
