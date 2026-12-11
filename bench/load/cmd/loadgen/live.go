package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// What a page follows over live queries on the relay, as the chat's pages do with `-live`: the open conversation's
// flow, read with the fields the conversation shows, and the sidebar's unread marks, the person's own rows. Each read
// asks for a live token (`Prefer: live`), and the socket joins a live topic with it. Each changed row then arrives on
// its topic with its values: a new message as an entry of the conversation, a message that marks a conversation unread
// or mentions the person as a change of their unread mark naming it (`message_id`).

// The topics a client joins, one per query.
const (
	conversationTopic = "live:conversation"
	unreadsTopic      = "live:unreads"
)

// How an arrival came: a notice on a channel, a row of the open conversation, or a change of an unread mark.
const (
	viaNotice = "notice"
	viaLive   = "live"
	viaUnread = "unread"
)

// The fields the conversation page shows of a message, and the sidebar of an unread mark.
var (
	messageFields = "id,channel_id,direct_message_id,thread_id,author_id,body,mentions,sent_at,edited_at,reply_count,last_reply_at"
	unreadFields  = "id,channel_id,direct_message_id,unread,mention_count,message_id"
)

// flowQuery is the read of a conversation's flow, `channels/3` or `direct_messages/4`, its newest page first.
func flowQuery(conversation string) (string, error) {
	place, err := placeOf(conversation)
	if err != nil {
		return "", err
	}
	var terms []string
	for field, key := range place {
		terms = append(terms, fmt.Sprintf("%s = \"%d\"", field, key))
	}
	// As the conversation page writes it: the conversation's key as text, outside any thread, newest first.
	query := url.Values{
		"filter":    {strings.Join(append(terms, "isNull(thread_id)"), " AND ")},
		"fields":    {messageFields},
		"order_by":  {"sent_at desc"},
		"page_size": {"50"},
	}
	return "/api/v1/messages?" + query.Encode(), nil
}

// unreadsQuery is the read of every unread mark of the person, which their access keeps to their own.
func unreadsQuery() string {
	return "/api/v1/unreads?" + url.Values{"fields": {unreadFields}, "page_size": {"200"}}.Encode()
}

// liveEntry is a `change` frame's payload on a live topic: one transaction's changes the query matched.
type liveEntry struct {
	Cursor  string `json:"cursor"`
	Changes []struct {
		Resource  string            `json:"resource"`
		Operation string            `json:"operation"`
		Key       map[string]string `json:"key"`
		New       map[string]any    `json:"new"`
	} `json:"changes"`
}

// liveArrivals are the messages an entry on `topic` tells of: each new message of the conversation, and the message
// each changed unread mark names.
func liveArrivals(topic string, payload json.RawMessage) ([]int64, string, error) {
	var entry liveEntry
	if err := json.Unmarshal(payload, &entry); err != nil {
		return nil, "", err
	}
	var ids []int64
	via := viaLive
	if topic == unreadsTopic {
		via = viaUnread
	}
	for _, change := range entry.Changes {
		var text string
		switch {
		case topic == conversationTopic && change.Resource == "messages" && change.Operation == "insert":
			// An insert's entry may hold its key only among its values.
			text = change.Key["id"]
			if text == "" {
				text, _ = change.New["id"].(string)
			}
		case topic == unreadsTopic && change.Resource == "unreads" && change.Operation == "update":
			value, _ := change.New["message_id"].(string)
			text = value
		default:
			continue
		}
		id, err := strconv.ParseInt(text, 10, 64)
		if err != nil {
			continue
		}
		ids = append(ids, id)
	}
	return ids, via, nil
}

// followLive reads the client's open conversation and its unread marks with live tokens and joins their topics.
func (c *client) followLive(a app) error {
	flow, err := flowQuery(c.open)
	if err != nil {
		return err
	}
	c.socket.writing.Lock()
	c.socket.ended = c.topicEnded
	c.socket.writing.Unlock()
	for _, query := range []struct{ topic, path string }{{conversationTopic, flow}, {unreadsTopic, unreadsQuery()}} {
		token, err := a.liveToken(c.person, query.path)
		if err != nil {
			return err
		}
		if err := c.socket.joinWith(query.topic, map[string]any{"live": token}); err != nil {
			return fmt.Errorf("join %s: %w", query.topic, err)
		}
	}
	return nil
}
