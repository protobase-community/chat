// Command sampler records the server side of a load benchmark run until it is stopped: each container's CPU and
// memory, Postgres's statement statistics and WAL, what its processes wait on, and how long a fresh connection takes.
// See bench/load/README.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "sampler:", err)
		os.Exit(1)
	}
}

func run() error {
	out := flag.String("out", "/run", "the folder the samples go to")
	project := flag.String("project", "chat-load", "the compose project whose containers it samples")
	socket := flag.String("docker", "/var/run/docker.sock", "the Docker Engine API's socket")
	database := flag.String("database", os.Getenv("DATABASE_URL"), "the app's database, with pg_stat_statements; defaults to DATABASE_URL")
	every := flag.Duration("statements-every", 5*time.Second, "how often it snapshots pg_stat_statements and the WAL")
	waitsEvery := flag.Duration("waits-every", 200*time.Millisecond, "how often it samples pg_stat_activity's wait events")
	connectEvery := flag.Duration("connect-every", time.Second, "how often it times a fresh connection")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	conn, err := pgx.Connect(ctx, *database)
	if err != nil {
		return err
	}
	defer conn.Close(context.Background())
	// The wait events have a connection of their own, so a slow snapshot does not hold them up.
	waitsConn, err := pgx.Connect(ctx, *database)
	if err != nil {
		return err
	}
	defer waitsConn.Close(context.Background())

	var files []*csvFile
	open := func(name string, header ...string) *csvFile {
		file, err := newCSV(filepath.Join(*out, name), header...)
		if err != nil {
			file = &csvFile{failed: err}
		}
		files = append(files, file)
		return file
	}
	containers := open("containers.csv", "service", "sampled_at", "cpu_ns", "memory_bytes")
	statements := open("statements.csv", "sampled_at", "query_id", "calls", "total_exec_ms", "rows", "blocks_hit", "blocks_read")
	queries := open("queries.csv", "query_id", "query")
	wal := open("wal.csv", "sampled_at", "records", "fpi", "bytes", "buffers_full", "writes", "write_ms", "fsyncs", "fsync_ms")
	waits := open("waits.csv", "sampled_at", "backend_type", "state", "wait_event_type", "wait_event", "backends")
	connects := open("connects.csv", "started_at", "ms", "error")

	samples := make(chan containerSample, 64)
	var following sync.WaitGroup
	// The containers followed now, by id: one whose stats stream ended is followed again at the next look while it
	// runs, such as after an error.
	followed := map[string]bool{}
	ended := make(chan string)
	d := newDocker(*socket)
	// Containers that start later, such as the load generator's, are followed from the next look.
	look := func() error {
		running, err := d.running(ctx, *project)
		if err != nil {
			return err
		}
		for id, service := range running {
			if followed[id] {
				continue
			}
			followed[id] = true
			following.Add(1)
			go func() {
				defer following.Done()
				if err := d.follow(ctx, id, service, samples); err != nil {
					fmt.Fprintf(os.Stderr, "sampler: %s: %v\n", service, err)
				}
				select {
				case ended <- id:
				case <-ctx.Done():
				}
			}()
		}
		return nil
	}

	written := make(chan struct{})
	go func() {
		defer close(written)
		for s := range samples {
			containers.write(s.service, micros(s.at), strconv.FormatUint(s.cpuNs, 10), strconv.FormatUint(s.memory, 10))
		}
	}()

	known := map[int64]bool{}
	take := func(ctx context.Context) error {
		at, found, err := snapshot(ctx, conn)
		if err != nil {
			return err
		}
		for _, s := range found {
			if !known[s.queryID] {
				known[s.queryID] = true
				queries.write(strconv.FormatInt(s.queryID, 10), s.query)
			}
			statements.write(micros(at), strconv.FormatInt(s.queryID, 10), strconv.FormatInt(s.calls, 10),
				strconv.FormatFloat(s.totalExecMs, 'f', 3, 64), strconv.FormatInt(s.rows, 10),
				strconv.FormatInt(s.blocksHit, 10), strconv.FormatInt(s.blocksRead, 10))
		}
		w, err := sampleWAL(ctx, conn)
		if err != nil {
			return err
		}
		wal.write(w.fields()...)
		return nil
	}

	// The wait events and the connection times, each on its own pace. Failing wait events stop the sampler; a failed
	// connection is a sample like any other.
	var background sync.WaitGroup
	var waitsFailed error
	background.Add(2)
	go func() {
		defer background.Done()
		waitsFailed = repeat(ctx, *waitsEvery, func(ctx context.Context) error { return sampleWaits(ctx, waitsConn, waits) })
		if waitsFailed != nil {
			stop()
		}
	}()
	go func() {
		defer background.Done()
		_ = repeat(ctx, *connectEvery, func(ctx context.Context) error {
			timeConnect(ctx, *database, connects)
			return nil
		})
	}()

	looking := time.NewTicker(2 * time.Second)
	snapshots := time.NewTicker(*every)
	var failed error
	if failed = look(); failed == nil {
		failed = take(ctx)
	}
	for failed == nil && ctx.Err() == nil {
		select {
		case <-looking.C:
			failed = look()
		case <-snapshots.C:
			failed = take(ctx)
		case id := <-ended:
			delete(followed, id)
		case <-ctx.Done():
		}
	}
	// A look or snapshot the stop cut short is no failure.
	if ctx.Err() != nil {
		failed = nil
	}
	// Stopped: one last snapshot, so the statistics cover the whole run.
	if failed == nil {
		failed = take(context.Background())
	}

	// Whether it stopped or failed, what was sampled is written out.
	stop()
	background.Wait()
	following.Wait()
	close(samples)
	<-written
	closed := make([]error, 0, len(files))
	for _, file := range files {
		closed = append(closed, file.close())
	}
	return errors.Join(append([]error{failed, waitsFailed}, closed...)...)
}

// repeat samples every interval, starting now, until the context ends, which is no failure, or a sample fails.
func repeat(ctx context.Context, interval time.Duration, sample func(context.Context) error) error {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if err := sample(ctx); err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		select {
		case <-ticker.C:
		case <-ctx.Done():
			return nil
		}
	}
}

func micros(at time.Time) string { return strconv.FormatInt(at.UnixMicro(), 10) }
