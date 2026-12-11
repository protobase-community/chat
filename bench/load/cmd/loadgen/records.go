package main

import (
	"encoding/csv"
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"syscall"
)

// The run's raw data, as CSV files in the output folder, times in microseconds since the Unix epoch: every message
// sent, every message each client heard of and how, each client's channels and open conversation, and the phases. bench/load/summary.sql reads
// them.

type phase struct {
	name      string
	startedAt int64
	endedAt   int64
}

func writeCSV(path string, header []string, rows func(write func(...string))) error {
	file, err := os.Create(path)
	if err != nil {
		return err
	}
	defer file.Close()
	out := csv.NewWriter(file)
	var failed error
	write := func(fields ...string) {
		if err := out.Write(fields); err != nil && failed == nil {
			failed = err
		}
	}
	write(header...)
	rows(write)
	out.Flush()
	if failed != nil {
		return failed
	}
	return out.Error()
}

func number(n int64) string { return strconv.FormatInt(n, 10) }

func writeRecords(dir string, clients []*client, sends []send, phases []phase) error {
	files := []struct {
		name   string
		header []string
		rows   func(write func(...string))
	}{
		{"phases.csv", []string{"phase", "started_at", "ended_at"}, func(write func(...string)) {
			for _, p := range phases {
				write(p.name, number(p.startedAt), number(p.endedAt))
			}
		}},
		{"clients.csv", []string{"client", "user_id", "signed_in_at", "connected_at", "closed_at", "closed_by"}, func(write func(...string)) {
			for _, c := range clients {
				write(strconv.Itoa(c.number), c.person.userID, number(c.signedIn), number(c.connected), number(c.closedAt), c.closedBy)
			}
		}},
		{"memberships.csv", []string{"client", "channel"}, func(write func(...string)) {
			for _, c := range clients {
				for _, channel := range c.channels {
					write(strconv.Itoa(c.number), channel)
				}
			}
		}},
		{"sends.csv", []string{"message_id", "client", "channel", "started_at", "answered_at", "error"}, func(write func(...string)) {
			for _, s := range sends {
				write(number(s.messageID), strconv.Itoa(s.client), s.channel, number(s.startedAt), number(s.answeredAt), s.err)
			}
		}},
		{"deliveries.csv", []string{"client", "message_id", "received_at", "via"}, func(write func(...string)) {
			for _, c := range clients {
				for _, a := range c.arrivals {
					write(strconv.Itoa(c.number), number(a.messageID), number(a.receivedAt), a.via)
				}
			}
		}},
		{"topic_ends.csv", []string{"client", "topic", "event", "reason", "at"}, func(write func(...string)) {
			for _, c := range clients {
				for _, e := range c.topicEnds {
					write(strconv.Itoa(c.number), e.topic, e.event, e.reason, number(e.at))
				}
			}
		}},
		{"live_tokens.csv", []string{"client", "topic", "token"}, func(write func(...string)) {
			// The first client's, with its survey, and the last one's, hidden with -hidden: every client reads the same
			// queries, of their own.
			for _, c := range clients {
				if c.number != 1 && c.number != len(clients) {
					continue
				}
				for _, topic := range slices.Sorted(maps.Keys(c.tokens)) {
					write(strconv.Itoa(c.number), topic, c.tokens[topic])
				}
			}
		}},
		{"opens.csv", []string{"client", "channel"}, func(write func(...string)) {
			for _, c := range clients {
				if c.open != "" {
					write(strconv.Itoa(c.number), c.open)
				}
			}
		}},
	}
	for _, f := range files {
		if err := writeCSV(filepath.Join(dir, f.name), f.header, f.rows); err != nil {
			return err
		}
	}
	return nil
}

// writeOwnUse records the load generator's own CPU time and memory, over its whole run.
func writeOwnUse(dir string, settings map[string]any) error {
	var usage syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &usage); err != nil {
		return err
	}
	var memory runtime.MemStats
	runtime.ReadMemStats(&memory)
	own := map[string]any{
		"settings":           settings,
		"cpu_user_seconds":   float64(usage.Utime.Nano()) / 1e9,
		"cpu_system_seconds": float64(usage.Stime.Nano()) / 1e9,
		// Linux gives the peak resident set in kilobytes.
		"peak_resident_bytes": usage.Maxrss * 1024,
		"go_heap_bytes":       memory.HeapAlloc,
		"go_memory_bytes":     memory.Sys,
	}
	encoded, err := json.MarshalIndent(own, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "loadgen.json"), append(encoded, '\n'), 0o644)
}
