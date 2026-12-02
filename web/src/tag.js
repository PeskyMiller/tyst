// Hardware-key recipients: age1tag1… (classic) and age1tagpq1… (post-quantum). Their secret key lives in a
// YubiKey or a computer's security chip, so Tyst can lock files to them but never open them.
//
// age 1.4 writes these as p256tagv2 / mlkem768p256tagv2 stanzas. The age-encryption library still writes
// the older p256tag kind, whose short tag let anyone with enough computing power tell which files were
// sent to the same person. So this is the library's own code for them (from typage's lib/recipients.ts,
// BSD-3-Clause, © The age Authors; the licence is in Tyst's licences screen), changed only where age 1.4
// changed it: the "v2" labels, and the tag hashing the whole public key.
//
// Checked against the official Go age library in CI (web/test/interop.mjs): files Tyst writes here
// must open with an identity built on Go's HPKE and age 1.4's own tag code.
import { bech32, base64nopad } from "@scure/base";
import { extract, expand } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { MLKEM768P256 } from "@noble/post-quantum/hybrid.js";
import { p256 } from "@noble/curves/nist.js";
import { Stanza } from "age-encryption";

const HPKE_MLKEM768P256 = 0x0050, HPKE_DHKEM_P256 = 0x0010;
const enc = s => new TextEncoder().encode(s);
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// HPKE (RFC 9180), base mode, HKDF-SHA256 and ChaCha20-Poly1305: the key schedule.
function suiteID(kemID) {
  return concat(enc("HPKE"), new Uint8Array([kemID >> 8, kemID & 0xff, 0x00, 0x01, 0x00, 0x03]));
}
const labeledExtract = (suite, salt, label, ikm) => extract(sha256, concat(enc("HPKE-v1"), suite, enc(label), ikm), salt);
const labeledExpand = (suite, prk, label, info, length) =>
  expand(sha256, prk, concat(new Uint8Array([length >> 8, length & 0xff]), enc("HPKE-v1"), suite, enc(label), info), length);
function context(kemID, sharedSecret, info) {
  const suite = suiteID(kemID);
  const ks = concat(new Uint8Array([0x00]), labeledExtract(suite, undefined, "psk_id_hash", new Uint8Array(0)), labeledExtract(suite, undefined, "info_hash", info));
  const secret = labeledExtract(suite, sharedSecret, "secret", new Uint8Array(0));
  return { key: labeledExpand(suite, secret, "key", ks, 32), nonce: labeledExpand(suite, secret, "base_nonce", ks, 12) };
}

// DHKEM(P-256, HKDF-SHA256): a fresh key pair each time, and the shared secret with the recipient.
function encapsulateP256(recipient) {
  const pk = p256.Point.fromBytes(recipient).toBytes(false);
  const eph = p256.utils.randomSecretKey();
  const encapsulatedKey = p256.getPublicKey(eph, false);
  const dh = p256.getSharedSecret(eph, pk, true).subarray(1);
  eph.fill(0);
  const suite = concat(enc("KEM"), new Uint8Array([HPKE_DHKEM_P256 >> 8, HPKE_DHKEM_P256 & 0xff]));
  const prk = labeledExtract(suite, undefined, "eae_prk", dh);
  return { encapsulatedKey, sharedSecret: labeledExpand(suite, prk, "shared_secret", concat(encapsulatedKey, pk), 32) };
}

// Reads an age1tag1… or age1tagpq1… key. Returns { bytes, pq } or null if it isn't a valid one.
export function parseTagRecipient(s) {
  const lower = s.toLowerCase();
  if (s !== lower && s !== s.toUpperCase()) return null;   // Bech32 is all one case
  let prefix, bytes;
  try { const d = bech32.decode(lower, false); prefix = d.prefix; bytes = bech32.fromWords(d.words); } catch { return null; }
  try {
    if (prefix === "age1tag" && bytes.length === 33) { p256.Point.fromBytes(bytes); return { bytes, pq: false }; }
    // ML-KEM-768 public key (1184 bytes), then an uncompressed P-256 point (65 bytes).
    if (prefix === "age1tagpq" && bytes.length === 1249) { p256.Point.fromBytes(bytes.subarray(1184)); return { bytes, pq: true }; }
  } catch { /* not a point on the curve */ }
  return null;
}

// A recipient for the age-encryption library's Encrypter.addRecipient.
export class TagRecipient {
  constructor(s) {
    const r = parseTagRecipient(s);
    if (!r) throw new Error("invalid recipient");
    this.recipient = r.bytes; this.pq = r.pq;
  }
  wrapFileKey(fileKey) {
    const type = this.pq ? "mlkem768p256tagv2" : "p256tagv2";
    const label = enc("age-encryption.org/" + type);
    const { encapsulatedKey, sharedSecret } = this.pq
      ? (({ cipherText, sharedSecret }) => ({ encapsulatedKey: cipherText, sharedSecret }))(MLKEM768P256.encapsulate(this.recipient))
      : encapsulateP256(this.recipient);
    // A 4-byte hint so the hardware key can tell which stanza is its own, without revealing whose it is.
    const tag = extract(sha256, concat(encapsulatedKey, sha256(this.recipient)), label).subarray(0, 4);
    const { key, nonce } = context(this.pq ? HPKE_MLKEM768P256 : HPKE_DHKEM_P256, sharedSecret, label);
    const body = chacha20poly1305(key, nonce).encrypt(fileKey);
    sharedSecret.fill(0); key.fill(0);
    return [new Stanza([type, base64nopad.encode(tag), base64nopad.encode(encapsulatedKey)], body)];
  }
}
