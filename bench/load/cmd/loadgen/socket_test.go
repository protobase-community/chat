package main

import (
	"encoding/json"
	"testing"
)

func TestSocketAddressPutsAPathOnTheAppsAddress(t *testing.T) {
	got, err := socketAddress("http://edge:5180", ticket{Ticket: "a.b+c", URL: "/api/realtime/socket"})
	if err != nil {
		t.Fatal(err)
	}
	if want := "ws://edge:5180/api/realtime/socket/websocket?vsn=2.0.0&ticket=a.b%2Bc"; got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}

func TestSocketAddressKeepsAFullAddress(t *testing.T) {
	got, err := socketAddress("http://edge:5180", ticket{Ticket: "t", URL: "https://relay.example/socket/"})
	if err != nil {
		t.Fatal(err)
	}
	if want := "wss://relay.example/socket/websocket?vsn=2.0.0&ticket=t"; got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}

func TestFrameReadsAPhoenixV2Array(t *testing.T) {
	var f frame
	data := `["1","2","channels/3","change",{"kind":"create","resource":"messages","key":"42","channel":"channels/3"}]`
	if err := json.Unmarshal([]byte(data), &f); err != nil {
		t.Fatal(err)
	}
	if f.ref != "2" || f.topic != "channels/3" || f.event != "change" {
		t.Fatalf("got %+v", f)
	}
	var n notice
	if err := json.Unmarshal(f.payload, &n); err != nil {
		t.Fatal(err)
	}
	if n != (notice{Kind: "create", Resource: "messages", Key: "42"}) {
		t.Fatalf("got %+v", n)
	}
}

func TestFrameTakesANullRef(t *testing.T) {
	var f frame
	if err := json.Unmarshal([]byte(`[null,null,"people","joined",{}]`), &f); err != nil {
		t.Fatal(err)
	}
	if f.ref != "" || f.event != "joined" {
		t.Fatalf("got %+v", f)
	}
}

func TestFrameRefusesWhatIsNoArray(t *testing.T) {
	var f frame
	if err := json.Unmarshal([]byte(`{"event":"change"}`), &f); err == nil {
		t.Fatal("an object read as a frame")
	}
}
