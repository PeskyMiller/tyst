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

test("zip wrapper is a valid single-file archive", () => {
  const z = c.zipStore("bäckup.tar", enc("hello"));
  assert.equal(new DataView(z.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(z.buffer).getUint32(z.length - 22, true), 0x06054b50);
  assert.equal(c.crc32(enc("hello")), 0x3610a686);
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
