package main

import (
	"reflect"
	"testing"
)

func TestEachClientHasItsOwnAddress(t *testing.T) {
	for number, want := range map[int]string{1: "100.64.0.1", 256: "100.64.1.0", 10000: "100.64.39.16", 70000: "100.65.17.112"} {
		if got := (&client{number: number}).address(); got != want {
			t.Fatalf("client %d: got %s, want %s", number, got, want)
		}
	}
}

func TestPlacesAreTheChannelsOfOneResource(t *testing.T) {
	c := &client{channels: []string{"people", "channels/1", "direct_messages/4", "channels/2"}}
	if got := c.places("channels"); !reflect.DeepEqual(got, []string{"channels/1", "channels/2"}) {
		t.Fatalf("got %v", got)
	}
	if got := c.places("direct_messages"); !reflect.DeepEqual(got, []string{"direct_messages/4"}) {
		t.Fatalf("got %v", got)
	}
}
