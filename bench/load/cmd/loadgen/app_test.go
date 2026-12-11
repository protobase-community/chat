package main

import (
	"encoding/base64"
	"testing"
)

func TestSubjectIsTheTokensUser(t *testing.T) {
	claims := base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"user-1","exp":1}`))
	got, err := subject("header." + claims + ".signature")
	if err != nil {
		t.Fatal(err)
	}
	if got != "user-1" {
		t.Fatalf("got %s", got)
	}
}

func TestSubjectRefusesATokenWithoutUser(t *testing.T) {
	claims := base64.RawURLEncoding.EncodeToString([]byte(`{"exp":1}`))
	if _, err := subject("header." + claims + ".signature"); err == nil {
		t.Fatal("a token without sub named a user")
	}
	if _, err := subject("no-jwt"); err == nil {
		t.Fatal("no JWT named a user")
	}
}
