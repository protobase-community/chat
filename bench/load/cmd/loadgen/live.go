package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// What a page follows over live queries on the relay, as the chat's pages do with `-live`: the open conversation's
// flow, read with the fields the conversation shows, and the sidebar's two queries: the heads of the channels the
// person reads, which hear at most once a second (`Prefer: live; every=1000`), and the person's own unread marks. Each
// read asks for a live token (`Prefer: live`), and the socket joins a live topic with it. Each changed row then
// arrives on its topic with its values: a new message as an entry of the conversation, a channel's newest message as a
// change of its head (`last_message_id`), and a message that mentions the person as a change of their unread mark
// naming it (`message_id`). A hidden page, as a tab hidden for a minute, follows only its unread marks.

// The topics a client joins, one per query.
const (
	conversationTopic = "live:conversation"
	headsTopic        = "live:heads"
	unreadsTopic      = "live:unreads"
)

// headsEvery is how often the sidebar hears of the channels' newest messages at most, in milliseconds.
const headsEvery = 1000

// How an arrival came: a notice on a channel, a row of the open conversation, a change of a channel's head, or a
// change of an unread mark.
const (
	viaNotice = "notice"
	viaLive   = "live"
	viaHeads  = "heads"
	viaUnread = "unread"
)

// The fields the conversation page shows of a message, and the sidebar of a channel's head and an unread mark.
var (
	messageFields = "id,channel_id,direct_message_id,thread_id,author_id,body,mentions,sent_at,edited_at,reply_count,last_reply_at"
	headFields    = "channel_id,last_message_id"
	unreadFields  = "channel_id,direct_message_id,last_read_id,mention_count,message_id"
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

// headsQuery is the read of the heads of every channel the person reads, which their access keeps to those.
func headsQuery() string {
	return "/api/v1/channel_heads?" + url.Values{"fields": {headFields}, "page_size": {"500"}}.Encode()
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
	via := map[string]string{conversationTopic: viaLive, headsTopic: viaHeads, unreadsTopic: viaUnread}[topic]
	for _, change := range entry.Changes {
		var text string
		switch {
		case topic == conversationTopic && change.Resource == "messages" && change.Operation == "insert":
			// An insert's entry may hold its key only among its values.
			text = change.Key["id"]
			if text == "" {
				text, _ = change.New["id"].(string)
			}
		case topic == headsTopic && change.Resource == "channel_heads" && change.Operation == "update":
			text, _ = change.New["last_message_id"].(string)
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

// surveyed are the chat's live resources whose whole-resource live token the first client reads once, as a page that
// follows a resource rather than one query does, so the run shows what each would subscribe to. It joins none of them.
var surveyed = []string{"messages", "channels", "direct_messages", "reactions", "read_positions", "presences", "unreads", "channel_heads"}

// survey reads each surveyed resource's live token, keeping it by `survey:<resource>`, or none when the read gives none.
func (c *client) survey(a app) error {
	for _, resource := range surveyed {
		token, err := a.liveToken(c.person, "/api/v1/"+resource+"?page_size=1", "live")
		if err != nil && !strings.Contains(err.Error(), "gave no live token") {
			return err
		}
		c.tokens["survey:"+resource] = token
	}
	return nil
}

// liveQuery is one query a page follows: its topic, its read and the preference its read asks for its live token with.
type liveQuery struct{ topic, path, prefer string }

// followLive reads the client's queries with live tokens and joins their topics: its open conversation and the
// channels' heads, unless it is hidden, and its unread marks.
func (c *client) followLive(a app) error {
	queries := []liveQuery{{unreadsTopic, unreadsQuery(), "live"}}
	if c.open != "" {
		flow, err := flowQuery(c.open)
		if err != nil {
			return err
		}
		queries = append([]liveQuery{{conversationTopic, flow, "live"}, {headsTopic, headsQuery(), fmt.Sprintf("live; every=%d", headsEvery)}}, queries...)
	}
	c.socket.writing.Lock()
	c.socket.ended = c.topicEnded
	c.socket.writing.Unlock()
	for _, query := range queries {
		token, err := a.liveToken(c.person, query.path, query.prefer)
		if err != nil {
			return err
		}
		if c.tokens == nil {
			c.tokens = map[string]string{}
		}
		c.tokens[query.topic] = token
		if err := c.socket.joinWith(query.topic, map[string]any{"live": token}); err != nil {
			return fmt.Errorf("join %s: %w", query.topic, err)
		}
	}
	return nil
}
