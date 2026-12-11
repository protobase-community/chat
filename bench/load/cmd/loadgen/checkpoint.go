package main

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// A checkpoint just before the first send, however long setting up took. Postgres's next timed checkpoint then comes
// 5 minutes later, after a run of the default length, rather than at a moment that differs from run to run, so a
// vacuum during the run does not log a full image of every page the setup wrote. That makes runs comparable. One
// that takes longer than limit, connecting included, fails the run.
func checkpoint(ctx context.Context, database string, limit time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	conn, err := pgx.Connect(ctx, database)
	if err != nil {
		return err
	}
	defer conn.Close(context.Background())
	_, err = conn.Exec(ctx, "checkpoint")
	return err
}
