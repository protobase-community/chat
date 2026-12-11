package main

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// How long a fresh connection to the app's database takes, every second: connecting, signing in and one round trip,
// as a health check or a new app connection does. A connection that takes a stall's length shows the stall reached
// new connections too, not only the writes. One that is not made in 10 seconds is recorded with its error.

const connectLimit = 10 * time.Second

func timeConnect(ctx context.Context, database string, out *csvFile) {
	started := time.Now()
	failed := connectOnce(ctx, database)
	// The sampler stopping cut it short: nothing to record.
	if ctx.Err() != nil {
		return
	}
	reason := ""
	if failed != nil {
		reason = failed.Error()
	}
	took := time.Since(started)
	out.write(micros(started), strconv.FormatFloat(float64(took.Microseconds())/1000, 'f', 3, 64), reason)
}

func connectOnce(ctx context.Context, database string) error {
	ctx, cancel := context.WithTimeout(ctx, connectLimit)
	defer cancel()
	conn, err := pgx.Connect(ctx, database)
	if err != nil {
		return err
	}
	defer conn.Close(context.Background())
	_, err = conn.Exec(ctx, "select 1")
	return err
}
