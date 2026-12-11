package main

import (
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
)

// One simulated member: signed in, holding a socket to the relay, and what reached it there.

type arrival struct {
	messageID  int64
	receivedAt int64
	via        string
}

type client struct {
	number   int
	person   person
	signedIn int64
	// The channels its ticket listed, `<resource>/<key>`, each of which its socket joined.
	channels []string
	// With -live, the conversation it has open, one of its public channels, which it follows over a live query.
	open string
	// With -live, the live token of each query it follows, by topic, which the run keeps to show what its subscriptions
	// were keyed on.
	tokens    map[string]string
	connected int64
	socket    *socket
	// Appended to by the socket's reader.
	hearing  sync.Mutex
	arrivals []arrival

	ending   sync.Mutex
	closedAt int64
	closedBy string
	// The ends of its live topics, in the order they came.
	topicEnds []topicEnd
}

type topicEnd struct {
	topic, event, reason string
	at                   int64
}

func (c *client) topicEnded(topic, event, reason string, at time.Time) {
	c.ending.Lock()
	c.topicEnds = append(c.topicEnds, topicEnd{topic, event, reason, at.UnixMicro()})
	c.ending.Unlock()
	fmt.Fprintf(os.Stderr, "%s: client %d: %s %s %s\n", at.Format(time.TimeOnly), c.number, topic, event, reason)
}

func memberEmail(number int) string {
	return fmt.Sprintf("member-%d@load.test", number)
}

// address is the client's own network address, in 100.64.0.0/10, which is no private range, so the app does not take
// it for one of its proxies.
func (c *client) address() string {
	return fmt.Sprintf("100.%d.%d.%d", 64+c.number>>16, c.number>>8&0xff, c.number&0xff)
}

// connect takes a ticket and opens the client's socket with it.
func (c *client) connect(a app) error {
	t, err := a.ticket(c.person)
	if err != nil {
		return err
	}
	s, err := openSocket(a.url, t, c.person.headers.Get("X-Forwarded-For"), c.heard, c.closed)
	if err != nil {
		return err
	}
	c.channels = t.Channels
	c.socket = s
	c.connected = time.Now().UnixMicro()
	return nil
}

func (c *client) heard(id int64, at time.Time, via string) {
	c.hearing.Lock()
	c.arrivals = append(c.arrivals, arrival{messageID: id, receivedAt: at.UnixMicro(), via: via})
	c.hearing.Unlock()
}

// heardAt is when the message reached the client's socket, or 0 while it has not.
func (c *client) heardAt(messageID int64) int64 {
	c.hearing.Lock()
	defer c.hearing.Unlock()
	for i := len(c.arrivals) - 1; i >= 0; i-- {
		if c.arrivals[i].messageID == messageID {
			return c.arrivals[i].receivedAt
		}
	}
	return 0
}

func (c *client) closed(err error) {
	c.ending.Lock()
	defer c.ending.Unlock()
	if c.closedAt != 0 {
		return
	}
	c.closedAt = time.Now().UnixMicro()
	c.closedBy = err.Error()
}

// places are the channels of `resource` the client is in, such as `channels` or `direct_messages`.
func (c *client) places(resource string) []string {
	var found []string
	for _, channel := range c.channels {
		if strings.HasPrefix(channel, resource+"/") {
			found = append(found, channel)
		}
	}
	return found
}

// each runs `do` for 0 to n-1, at most `concurrency` at a time, and answers the first error.
func each(n, concurrency int, do func(i int) error) error {
	var wait sync.WaitGroup
	var first sync.Once
	var failed error
	slots := make(chan struct{}, concurrency)
	for i := range n {
		slots <- struct{}{}
		wait.Add(1)
		go func() {
			defer wait.Done()
			defer func() { <-slots }()
			if err := do(i); err != nil {
				first.Do(func() { failed = err })
			}
		}()
	}
	wait.Wait()
	return failed
}
