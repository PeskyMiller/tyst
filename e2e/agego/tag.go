package main

import (
	"crypto/ecdh"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"

	"filippo.io/age"
	"filippo.io/age/tag"
	"filippo.io/hpke"
)

// A stand-in for a hardware key (a YubiKey, a computer's security chip): an age1tag1… or age1tagpq1…
// identity derived from a seed, built on Go's HPKE and age 1.4's own tag code. It's what age's tests use
// (filippo.io/age/tag/internal/tagtest, which can't be imported from here), and like hardware-key plugins
// it opens both the stanzas age 1.3 introduced (p256tag, mlkem768p256tag) and the ones age 1.4 writes
// (p256tagv2, mlkem768p256tagv2). Tyst writes the v2 ones since age-encryption 0.4.0.
type tagIdentity struct {
	k      hpke.PrivateKey
	r      *tag.Recipient
	stanza string // the age 1.3 stanza type; age 1.4's adds "v2"
	encLen int
}

func newTagIdentity(kind, seed string) *tagIdentity {
	switch kind {
	case "classic":
		k, err := hpke.DHKEM(ecdh.P256()).DeriveKeyPair([]byte(seed))
		check(err)
		r, err := tag.NewClassicRecipient(compressP256(k.PublicKey().Bytes())) //nolint:staticcheck // classic on purpose
		check(err)
		return &tagIdentity{k, r, "p256tag", 65}
	case "pq":
		k, err := hpke.MLKEM768P256().DeriveKeyPair([]byte(seed))
		check(err)
		r, err := tag.NewHybridRecipient(k.PublicKey().Bytes())
		check(err)
		return &tagIdentity{k, r, "mlkem768p256tag", 1088 + 65}
	}
	check(fmt.Errorf("unknown hardware key kind %q (classic or pq)", kind))
	return nil
}

// An uncompressed P-256 point (0x04, X, Y) to its compressed form (0x02 or 0x03 for Y's parity, X).
func compressP256(p []byte) []byte {
	if len(p) != 65 || p[0] != 4 {
		check(errors.New("not an uncompressed P-256 point"))
	}
	return append([]byte{2 + p[64]&1}, p[1:33]...)
}

func (i *tagIdentity) Unwrap(stanzas []*age.Stanza) ([]byte, error) {
	b64 := base64.RawStdEncoding.Strict()
	for _, s := range stanzas {
		var computeTag func(enc []byte) ([]byte, error)
		switch s.Type {
		case i.stanza:
			computeTag = i.r.Tag //nolint:staticcheck // the age 1.3 stanzas, on purpose
		case i.stanza + "v2":
			computeTag = i.r.TagV2
		default:
			continue
		}
		if len(s.Args) != 2 {
			return nil, errors.New("malformed stanza")
		}
		got, err := b64.DecodeString(s.Args[0])
		if err != nil || len(got) != 4 {
			return nil, errors.New("malformed tag")
		}
		enc, err := b64.DecodeString(s.Args[1])
		if err != nil || len(enc) != i.encLen {
			return nil, errors.New("malformed encapsulated key")
		}
		want, err := computeTag(enc)
		if err != nil {
			return nil, err
		}
		if subtle.ConstantTimeCompare(got, want[:4]) != 1 {
			continue
		}
		r, err := hpke.NewRecipient(enc, i.k, hpke.HKDFSHA256(), hpke.ChaCha20Poly1305(), []byte("age-encryption.org/"+s.Type))
		if err != nil {
			return nil, err
		}
		fileKey, err := r.Open(nil, s.Body)
		if err != nil {
			continue // the tag is only a short hint, and can collide
		}
		return fileKey, nil
	}
	return nil, age.ErrIncorrectIdentity
}
