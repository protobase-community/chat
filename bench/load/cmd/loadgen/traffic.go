package main

import (
	"fmt"
	"math/rand/v2"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The messages the clients send: an open loop, so a slow server does not slow the senders down. Sends come at random,
// as a Poisson process whose rate climbs from none to `rate` a second over the warm-up and holds there while measured.
// Each goes from a client picked at random, to one of its direct messages with the chance `directShare`, otherwise to
// one of the public channels it is in.

type send struct {
	messageID  int64
	client     int
	channel    string
	startedAt  int64
	answeredAt int64
	err        string
}

type traffic struct {
	app         app
	clients     []*client
	rate        float64
	directShare float64
	random      *rand.Rand

	recording sync.Mutex
	sends     []send
	pending   sync.WaitGroup
}

// run sends for `warmup` and `measure` after each other, and answers once every send got its answer.
func (t *traffic) run(warmup, measure time.Duration) {
	start := time.Now()
	total := (warmup + measure).Seconds()
	at := 0.0
	for {
		at += t.random.ExpFloat64() / t.rate
		if at >= total {
			break
		}
		time.Sleep(time.Until(start.Add(time.Duration(at * float64(time.Second)))))
		// Thinning: during the warm-up, a send goes ahead with the share of the full rate reached by then.
		if at < warmup.Seconds() && t.random.Float64() >= at/warmup.Seconds() {
			continue
		}
		c := t.clients[t.random.IntN(len(t.clients))]
		channel := t.pick(c)
		t.pending.Add(1)
		go t.send(c, channel)
	}
	time.Sleep(time.Until(start.Add(warmup + measure)))
	t.pending.Wait()
}

func (t *traffic) pick(c *client) string {
	directs := c.places("direct_messages")
	if len(directs) > 0 && t.random.Float64() < t.directShare {
		return directs[t.random.IntN(len(directs))]
	}
	public := c.places("channels")
	return public[t.random.IntN(len(public))]
}

// placeOf is the message field that puts it in `channel`, such as channel_id for `channels/3`.
func placeOf(channel string) (map[string]any, error) {
	resource, key, _ := strings.Cut(channel, "/")
	id, err := strconv.ParseInt(key, 10, 64)
	if err != nil {
		return nil, fmt.Errorf("the channel %s has no numeric key", channel)
	}
	switch resource {
	case "channels":
		return map[string]any{"channel_id": id}, nil
	case "direct_messages":
		return map[string]any{"direct_message_id": id}, nil
	}
	return nil, fmt.Errorf("the channel %s is of no conversation", channel)
}

func (t *traffic) send(c *client, channel string) {
	defer t.pending.Done()
	record := send{client: c.number, channel: channel, startedAt: time.Now().UnixMicro()}
	place, err := placeOf(channel)
	if err == nil {
		record.messageID, err = t.app.post(c.person, place, fmt.Sprintf("Load from member %d", c.number))
	}
	record.answeredAt = time.Now().UnixMicro()
	if err != nil {
		record.err = err.Error()
	}
	t.recording.Lock()
	t.sends = append(t.sends, record)
	t.recording.Unlock()
}
