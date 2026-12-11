// Command loadgen simulates the active members of the load benchmark's workspace: it signs each in, opens direct
// messages between them, connects each to the realtime relay and has them send messages at a rising, then steady rate,
// recording when each message was sent and when it reached each client. See bench/load/README.md.
package main

import (
	"flag"
	"fmt"
	"math"
	"math/rand/v2"
	"net/http"
	"os"
	"time"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "loadgen:", err)
		os.Exit(1)
	}
}

func run() error {
	appURL := flag.String("app", "http://edge:5180", "the app's address, as people reach it")
	out := flag.String("out", "/run", "the folder the run's records go to")
	active := flag.Int("active", 1000, "members signed in and connected at once: member-1 to member-<active>")
	password := flag.String("password", os.Getenv("LOAD_PASSWORD"), "the members' password; defaults to LOAD_PASSWORD")
	interval := flag.Duration("interval", time.Minute, "how often each client sends a message, on average, at the full rate")
	directShare := flag.Float64("direct-share", 0.5, "the share of messages that go to a direct message rather than a public channel")
	partners := flag.Int("direct-partners", 2, "how many direct messages each client opens, with the clients after it")
	concurrency := flag.Int("setup-concurrency", 8, "how many clients sign in or connect at the same time; more makes the sign-in run out of database connections")
	warmup := flag.Duration("warmup", 30*time.Second, "how long the rate climbs to the full rate, not measured")
	measure := flag.Duration("measure", 30*time.Second, "how long the full rate holds, measured")
	drain := flag.Duration("drain", 10*time.Second, "how long the clients keep listening after the last send")
	settleLimit := flag.Duration("settle-limit", 10*time.Minute, "how long the app may take to catch up with the setup before the run fails")
	seed := flag.Uint64("seed", 1, "the seed of the random sends, so two runs send alike")
	live := flag.Bool("live", false, "each client follows one public channel it has open, the channels' heads and its unread marks over live queries, as the chat's pages do once the channels notice no messages")
	hidden := flag.Float64("hidden", 0, "with -live, the share of clients whose tab is hidden, the last ones: they follow only their unread marks")
	flag.Parse()
	if *password == "" {
		return fmt.Errorf("no password: set -password or LOAD_PASSWORD")
	}
	if *active < 1 {
		return fmt.Errorf("-active must be 1 or more, not %d", *active)
	}
	if *hidden < 0 || *hidden > 1 {
		return fmt.Errorf("-hidden must be from 0 to 1, not %g", *hidden)
	}
	if *interval <= 0 {
		return fmt.Errorf("-interval must be above 0, not %s", interval)
	}
	settings := map[string]any{
		"app": *appURL, "active": *active, "interval": interval.String(), "direct_share": *directShare,
		"direct_partners": *partners, "setup_concurrency": *concurrency, "warmup": warmup.String(),
		"measure": measure.String(), "drain": drain.String(), "settle_limit": settleLimit.String(), "seed": *seed, "live": *live, "hidden": *hidden,
	}

	transport := &http.Transport{MaxIdleConns: 2 * *active, MaxIdleConnsPerHost: 2 * *active, IdleConnTimeout: 90 * time.Second}
	a := app{url: *appURL, client: &http.Client{Transport: transport, Timeout: time.Minute}}
	clients := make([]*client, *active)
	for i := range clients {
		clients[i] = &client{number: i + 1}
	}
	var phases []phase
	begin := func(name string) func() {
		started := time.Now().UnixMicro()
		fmt.Printf("%s: %s\n", time.Now().Format(time.TimeOnly), name)
		return func() { phases = append(phases, phase{name, started, time.Now().UnixMicro()}) }
	}

	end := begin("sign-in")
	first, err := a.signIn(memberEmail(1), *password, "", clients[0].address())
	if err != nil {
		return err
	}
	err = each(len(clients), *concurrency, func(i int) error {
		p, err := a.signIn(memberEmail(clients[i].number), *password, first.organization, clients[i].address())
		clients[i].person = p
		clients[i].signedIn = time.Now().UnixMicro()
		return err
	})
	if err != nil {
		return err
	}
	end()

	end = begin("direct messages")
	err = each(len(clients), *concurrency, func(i int) error {
		for j := i + 1; j <= i+*partners && j < len(clients); j++ {
			if _, err := a.directMessage(clients[i].person, clients[j].person.userID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	end()

	end = begin("connect")
	if err := each(len(clients), *concurrency, func(i int) error { return clients[i].connect(a) }); err != nil {
		return err
	}
	end()

	if *live {
		end = begin("live queries")
		visible := len(clients) - int(math.Round(*hidden*float64(len(clients))))
		err := each(len(clients), *concurrency, func(i int) error {
			c := clients[i]
			if i >= visible {
				return c.followLive(a)
			}
			public := c.places("channels")
			if len(public) == 0 {
				return fmt.Errorf("client %d is in no public channel to open", c.number)
			}
			// Spread over the public channels alike: each has about the same share of the clients open.
			c.open = public[c.number%len(public)]
			return c.followLive(a)
		})
		if err != nil {
			return err
		}
		if err := clients[0].survey(a); err != nil {
			return err
		}
		end()
	}

	end = begin("settle")
	if err := settle(a, clients[0], time.Second, *settleLimit); err != nil {
		return err
	}
	end()

	t := &traffic{
		app: a, clients: clients, rate: float64(*active) / interval.Seconds(), directShare: *directShare,
		random: rand.New(rand.NewPCG(*seed, *seed)),
	}
	sending := time.Now().UnixMicro()
	fmt.Printf("%s: warm-up for %s, then measured for %s at %.1f messages a second\n", time.Now().Format(time.TimeOnly), warmup, measure, t.rate)
	t.run(*warmup, *measure)
	measured := sending + warmup.Microseconds()
	phases = append(phases, phase{"warm-up", sending, measured}, phase{"measured", measured, measured + measure.Microseconds()})

	end = begin("drain")
	time.Sleep(*drain)
	end()
	_ = each(len(clients), *concurrency, func(i int) error {
		clients[i].socket.close()
		return nil
	})

	if err := writeRecords(*out, clients, t.sends, phases); err != nil {
		return err
	}
	return writeOwnUse(*out, settings)
}
