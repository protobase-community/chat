package main

import (
	"net/url"
	"reflect"
	"testing"
)

func TestLiveArrivalsAreTheNewMessagesOfTheConversation(t *testing.T) {
	payload := `{"id":"r1","cursor":"c","changes":[
		{"resource":"messages","operation":"insert","key":{"id":"42"},"new":{"body":"hi"},"subscriptions":[{"id":0,"effect":"enter"}]},
		{"resource":"messages","operation":"insert","new":{"id":"43","body":"hi"},"subscriptions":[{"id":0,"effect":"enter"}]},
		{"resource":"messages","operation":"update","key":{"id":"7"},"new":{"reply_count":"1"},"subscriptions":[{"id":0,"effect":"update"}]}]}`
	ids, via, err := liveArrivals(conversationTopic, []byte(payload))
	if err != nil {
		t.Fatal(err)
	}
	if via != viaLive || !reflect.DeepEqual(ids, []int64{42, 43}) {
		t.Fatalf("got %v by %s", ids, via)
	}
}

func TestLiveArrivalsOfUnreadMarksAreTheMessagesTheyName(t *testing.T) {
	payload := `{"id":"r2","cursor":"c","changes":[
		{"resource":"unreads","operation":"update","key":{"id":"3"},"new":{"last_read_id":"5","mention_count":"2","message_id":"99"},"subscriptions":[{"id":0,"effect":"update"}]},
		{"resource":"unreads","operation":"update","key":{"id":"4"},"new":{"last_read_id":"9","mention_count":"0","message_id":null},"subscriptions":[{"id":0,"effect":"update"}]}]}`
	ids, via, err := liveArrivals(unreadsTopic, []byte(payload))
	if err != nil {
		t.Fatal(err)
	}
	if via != viaUnread || !reflect.DeepEqual(ids, []int64{99}) {
		t.Fatalf("got %v by %s", ids, via)
	}
}

func TestLiveArrivalsOfChannelHeadsAreTheirNewestMessages(t *testing.T) {
	payload := `{"id":"r3","cursor":"c","changes":[
		{"resource":"channel_heads","operation":"update","new":{"channel_id":"3","last_message_id":"120"},"subscriptions":[{"id":0,"effect":"update"}]},
		{"resource":"channel_heads","operation":"update","new":{"channel_id":"4","last_message_id":"118"},"subscriptions":[{"id":0,"effect":"update"}]}]}`
	ids, via, err := liveArrivals(headsTopic, []byte(payload))
	if err != nil {
		t.Fatal(err)
	}
	if via != viaHeads || !reflect.DeepEqual(ids, []int64{120, 118}) {
		t.Fatalf("got %v by %s", ids, via)
	}
}

func TestFlowQueryReadsTheConversationsFlowWithItsFields(t *testing.T) {
	path, err := flowQuery("channels/3")
	if err != nil {
		t.Fatal(err)
	}
	query, _ := url.ParseQuery(path[len("/api/v1/messages?"):])
	if query.Get("filter") != `channel_id = "3" AND isNull(thread_id)` || query.Get("fields") != messageFields {
		t.Fatalf("got %s", path)
	}
}
