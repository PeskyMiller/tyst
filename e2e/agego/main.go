// A small helper for the device tests: encrypts and decrypts with the official Go age library (the
// same code the age command uses), to check Tyst's files work with age on a computer and back.
//
//	agego enc-pass PASSPHRASE IN OUT    agego dec-pass PASSPHRASE IN OUT
//	agego enc-key  RECIPIENT  IN OUT    agego dec-key  IDENTITY   IN OUT
//	agego keygen-pq | keygen-classic    (prints an identity and its recipient)
//	agego keygen-tag classic|pq SEED    (prints a test hardware key's age1tag1… or age1tagpq1… recipient)
//	agego dec-tag-classic|dec-tag-pq SEED IN OUT   (opens a file with that test hardware key)
package main

import (
	"fmt"
	"io"
	"os"

	"filippo.io/age"
	"filippo.io/age/armor"
)

func main() {
	if len(os.Args) == 2 && os.Args[1] == "keygen-classic" {
		// Legacy keys, to check Tyst still opens files locked to them and warns about them.
		id, err := age.GenerateX25519Identity() //nolint:staticcheck // deprecated in age 1.4 on purpose
		check(err)
		fmt.Println(id.String())
		fmt.Println(id.Recipient().String())
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "keygen-pq" {
		id, err := age.GenerateHybridIdentity()
		check(err)
		fmt.Println(id.String())
		fmt.Println(id.Recipient().String())
		return
	}
	if len(os.Args) == 4 && os.Args[1] == "keygen-tag" {
		fmt.Println(newTagIdentity(os.Args[2], os.Args[3]).r.String())
		return
	}
	if len(os.Args) != 5 {
		fmt.Fprintln(os.Stderr, "usage: agego enc-pass|dec-pass|enc-key|dec-key|dec-tag-classic|dec-tag-pq ARG IN OUT")
		os.Exit(2)
	}
	mode, arg, in, out := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
	src, err := os.Open(in)
	check(err)
	dst, err := os.Create(out)
	check(err)
	defer dst.Close()
	switch mode {
	case "enc-pass", "enc-key":
		var r age.Recipient
		if mode == "enc-pass" {
			r, err = age.NewScryptRecipient(arg)
		} else {
			rs, e := age.ParseRecipients(stringsReader(arg))
			err = e
			if e == nil {
				r = rs[0]
			}
		}
		check(err)
		w, err := age.Encrypt(dst, r)
		check(err)
		_, err = io.Copy(w, src)
		check(err)
		check(w.Close())
	case "dec-pass", "dec-key", "dec-tag-classic", "dec-tag-pq":
		var id age.Identity
		if mode == "dec-pass" {
			id, err = age.NewScryptIdentity(arg)
		} else if mode == "dec-tag-classic" || mode == "dec-tag-pq" {
			id = newTagIdentity(mode[len("dec-tag-"):], arg)
		} else {
			ids, e := age.ParseIdentities(stringsReader(arg))
			err = e
			if e == nil {
				id = ids[0]
			}
		}
		check(err)
		// Tyst can hand over armored text as well as binary files.
		var rd io.Reader = src
		head := make([]byte, 5)
		n, _ := io.ReadFull(src, head)
		_, err = src.Seek(0, 0)
		check(err)
		if string(head[:n]) == "-----" {
			rd = armor.NewReader(src)
		}
		r, err := age.Decrypt(rd, id)
		check(err)
		_, err = io.Copy(dst, r)
		check(err)
	default:
		fmt.Fprintln(os.Stderr, "unknown mode", mode)
		os.Exit(2)
	}
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "agego:", err)
		os.Exit(1)
	}
}
