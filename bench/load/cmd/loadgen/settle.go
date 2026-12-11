package main

import (
	"fmt"
	"time"
)

// settle waits until the app has caught up with what setting up caused, such as every member's presence and the new
// direct messages' channels: the first client posts a probe each second to one of its conversations, the one it has
// open with -live, until one reaches its own socket within `quick`. A probe the app refuses, such as one that hits its
// statement limit while what setting up caused drains, is no settle either: the next probe follows. It gives up after
// `limit`. Probes are no part of the run's sends.
func settle(a app, c *client, quick, limit time.Duration) error {
	places := c.places("direct_messages")
	if c.open != "" {
		places = []string{c.open}
	}
	if len(places) == 0 {
		places = c.places("channels")
	}
	place, err := placeOf(places[0])
	if err != nil {
		return err
	}
	deadline := time.Now().Add(limit)
	for probe := 1; time.Now().Before(deadline); probe++ {
		sent := time.Now()
		id, err := a.post(c.person, place, fmt.Sprintf("Probe %d", probe))
		if err != nil {
			fmt.Printf("%s: probe %d not taken: %v\n", time.Now().Format(time.TimeOnly), probe, err)
			time.Sleep(time.Until(sent.Add(time.Second)))
			continue
		}
		for time.Since(sent) < time.Second {
			if heard := c.heardAt(id); heard != 0 {
				if time.UnixMicro(heard).Sub(sent) < quick {
					return nil
				}
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		time.Sleep(time.Until(sent.Add(time.Second)))
	}
	return fmt.Errorf("no probe reached its socket within %s in %s", quick, limit)
}
