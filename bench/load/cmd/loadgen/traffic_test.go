package main

import (
	"reflect"
	"testing"
)

func TestPlaceOfAChannelAndADirectMessage(t *testing.T) {
	for channel, want := range map[string]map[string]any{
		"channels/3":        {"channel_id": int64(3)},
		"direct_messages/7": {"direct_message_id": int64(7)},
	} {
		got, err := placeOf(channel)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("%s: got %v, want %v", channel, got, want)
		}
	}
}

func TestPlaceOfRefusesOtherChannels(t *testing.T) {
	for _, channel := range []string{"people", "channels/x", "presences/1"} {
		if _, err := placeOf(channel); err == nil {
			t.Fatalf("%s took a place", channel)
		}
	}
}
