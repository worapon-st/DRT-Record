package secret

import (
	"bytes"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	plain := []byte(`{"type":"service_account","private_key":"-----BEGIN PRIVATE KEY-----"}`)
	enc, err := Protect(plain)
	if err != nil {
		t.Fatal(err)
	}
	got, err := Unprotect(enc)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, plain) {
		t.Fatalf("round trip mismatch: %q", got)
	}
}
