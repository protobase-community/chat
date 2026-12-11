package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// One client's socket to the realtime relay, as the app's pages hold it: opened with a ticket, joined to the relay's
// own topic and every channel the ticket lists, kept alive with a heartbeat every 30 seconds. Frames are Phoenix V2
// arrays, [join_ref, ref, topic, event, payload].

const heartbeat = 30 * time.Second

type ticket struct {
	Ticket   string   `json:"ticket"`
	URL      string   `json:"url"`
	Channels []string `json:"channels"`
}

type notice struct {
	Kind     string `json:"kind"`
	Resource string `json:"resource"`
	Key      string `json:"key"`
}

type frame struct {
	ref     string
	topic   string
	event   string
	payload json.RawMessage
}

func (f *frame) UnmarshalJSON(data []byte) error {
	var parts [5]json.RawMessage
	if err := json.Unmarshal(data, &parts); err != nil {
		return err
	}
	// The ref is a string or null; null leaves it empty.
	_ = json.Unmarshal(parts[1], &f.ref)
	if err := json.Unmarshal(parts[2], &f.topic); err != nil {
		return err
	}
	if err := json.Unmarshal(parts[3], &f.event); err != nil {
		return err
	}
	f.payload = parts[4]
	return nil
}

type socket struct {
	conn *websocket.Conn
	// Held while a frame is written, and while the replies awaited change.
	writing sync.Mutex
	lastRef int
	// The joins sent, by ref, until the relay answers each.
	joins map[string]chan error
	done  chan struct{}
	// Told of each end of a live topic: its close, with the relay's reason, or its error.
	ended func(topic, event, reason string, at time.Time)
}

// socketAddress is the ticket's socket in the Phoenix V2 shape, on the app's address when the ticket names a path.
func socketAddress(app string, t ticket) (string, error) {
	base, err := url.Parse(app)
	if err != nil {
		return "", err
	}
	address, err := base.Parse(t.URL)
	if err != nil {
		return "", err
	}
	address.Scheme = strings.Replace(address.Scheme, "http", "ws", 1)
	address.Path = strings.TrimRight(address.Path, "/") + "/websocket"
	address.RawQuery = "vsn=2.0.0&ticket=" + url.QueryEscape(t.Ticket)
	return address.String(), nil
}

// openSocket connects with the ticket, from `address` as the client's sign-in did, and joins every channel it lists
// and the relay's topic. Each create notice of a message, and each message a live topic tells of, is told to `heard`
// with the moment it arrived and how it came, and the socket's end to `closed`.
func openSocket(app string, t ticket, address string, heard func(id int64, at time.Time, via string), closed func(error)) (*socket, error) {
	socketURL, err := socketAddress(app, t)
	if err != nil {
		return nil, err
	}
	// The relay takes sockets from the app's own pages alone, by their origin.
	conn, _, err := websocket.DefaultDialer.Dial(socketURL, http.Header{"Origin": {app}, "X-Forwarded-For": {address}})
	if err != nil {
		return nil, err
	}
	s := &socket{conn: conn, joins: map[string]chan error{}, done: make(chan struct{}), ended: func(string, string, string, time.Time) {}}
	go s.read(heard, closed)
	go s.beat()
	for _, topic := range append([]string{"relay"}, t.Channels...) {
		if err := s.join(topic); err != nil {
			s.close()
			return nil, fmt.Errorf("join %s: %w", topic, err)
		}
	}
	return s, nil
}

// send writes a frame with the next ref; a join's frame names itself as its join ref, and `answer` hears its reply.
func (s *socket) send(topic, event string, payload any, answer chan error) error {
	s.writing.Lock()
	defer s.writing.Unlock()
	s.lastRef++
	ref := strconv.Itoa(s.lastRef)
	var joinRef *string
	if answer != nil {
		joinRef = &ref
		s.joins[ref] = answer
	}
	return s.conn.WriteJSON([]any{joinRef, ref, topic, event, payload})
}

func (s *socket) join(topic string) error {
	return s.joinWith(topic, map[string]any{})
}

// joinWith joins `topic` with `payload`, such as a live topic with its token, and answers the relay's reply.
func (s *socket) joinWith(topic string, payload map[string]any) error {
	answer := make(chan error, 1)
	if err := s.send(topic, "phx_join", payload, answer); err != nil {
		return err
	}
	select {
	case err := <-answer:
		return err
	case <-time.After(15 * time.Second):
		return fmt.Errorf("no answer within 15 seconds")
	case <-s.done:
		return fmt.Errorf("the socket closed")
	}
}

func (s *socket) read(heard func(id int64, at time.Time, via string), closed func(error)) {
	defer close(s.done)
	for {
		_, data, err := s.conn.ReadMessage()
		at := time.Now()
		if err != nil {
			closed(err)
			return
		}
		var f frame
		if err := json.Unmarshal(data, &f); err != nil {
			closed(fmt.Errorf("a frame that is no Phoenix V2 array: %w", err))
			return
		}
		switch {
		case f.event == "change" && strings.HasPrefix(f.topic, "live:"):
			ids, via, err := liveArrivals(f.topic, f.payload)
			if err != nil {
				closed(fmt.Errorf("a live change frame without an entry: %w", err))
				return
			}
			for _, id := range ids {
				heard(id, at, via)
			}
		case f.event == "change":
			var n notice
			if err := json.Unmarshal(f.payload, &n); err != nil {
				closed(fmt.Errorf("a change frame without a notice: %w", err))
				return
			}
			if id, err := strconv.ParseInt(n.Key, 10, 64); err == nil && n.Resource == "messages" && n.Kind == "create" {
				heard(id, at, viaNotice)
			}
		case (f.event == "phx_close" || f.event == "phx_error") && strings.HasPrefix(f.topic, "live:"):
			var reason struct {
				Reason string `json:"reason"`
			}
			_ = json.Unmarshal(f.payload, &reason)
			s.writing.Lock()
			ended := s.ended
			s.writing.Unlock()
			ended(f.topic, f.event, reason.Reason, at)
		case f.event == "phx_reply":
			s.answer(f)
		}
	}
}

// answer settles the join the reply is for, if any: ok, or the relay's reason.
func (s *socket) answer(f frame) {
	s.writing.Lock()
	waiting, ok := s.joins[f.ref]
	delete(s.joins, f.ref)
	s.writing.Unlock()
	if !ok {
		return
	}
	var reply struct {
		Status   string `json:"status"`
		Response struct {
			Reason string `json:"reason"`
		} `json:"response"`
	}
	if err := json.Unmarshal(f.payload, &reply); err != nil {
		waiting <- err
		return
	}
	if reply.Status != "ok" {
		waiting <- fmt.Errorf("refused: %s", reply.Response.Reason)
		return
	}
	waiting <- nil
}

func (s *socket) beat() {
	ticker := time.NewTicker(heartbeat)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			if err := s.send("phoenix", "heartbeat", map[string]any{}, nil); err != nil {
				return
			}
		case <-s.done:
			return
		}
	}
}

// close ends the socket for good, with 1000, as a page that leaves does.
func (s *socket) close() {
	s.writing.Lock()
	_ = s.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
	s.writing.Unlock()
	select {
	case <-s.done:
	case <-time.After(5 * time.Second):
		// The relay did not answer the close: closing the connection ends the reader, whose last record waits for it.
		_ = s.conn.Close()
		<-s.done
	}
	_ = s.conn.Close()
}
