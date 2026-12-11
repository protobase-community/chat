package main

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

// One simulated member: signed in, holding a socket to the relay, and what reached it there.

type arrival struct {
	messageID  int64
	receivedAt int64
}

type client struct {
	number   int
	person   person
	signedIn int64
	// The channels its ticket listed, `<resource>/<key>`, each of which its socket joined.
	channels  []string
	connected int64
	socket    *socket
	// Appended to by the socket's reader.
	hearing  sync.Mutex
	arrivals []arrival

	ending   sync.Mutex
	closedAt int64
	closedBy string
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

func (c *client) heard(key string, at time.Time) {
	id, err := strconv.ParseInt(key, 10, 64)
	if err != nil {
		return
	}
	c.hearing.Lock()
	c.arrivals = append(c.arrivals, arrival{messageID: id, receivedAt: at.UnixMicro()})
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
