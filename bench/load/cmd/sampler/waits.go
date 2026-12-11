package main

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// What Postgres's processes wait on, from pg_stat_activity, every 200 ms: how many of each kind are in each state and
// wait event, such as client backends waiting on LWLock:WALWrite while a large transaction's WAL goes to disk. The
// sampler's own connection is left out.

func sampleWaits(ctx context.Context, conn *pgx.Conn, out *csvFile) error {
	rows, err := conn.Query(ctx, `
		select now(), backend_type, coalesce(state, ''), coalesce(wait_event_type, ''), coalesce(wait_event, ''), count(*)
		from pg_stat_activity
		where pid <> pg_backend_pid()
		group by 2, 3, 4, 5`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var at time.Time
		var backendType, state, waitEventType, waitEvent string
		var backends int64
		if err := rows.Scan(&at, &backendType, &state, &waitEventType, &waitEvent, &backends); err != nil {
			return err
		}
		out.write(micros(at), backendType, state, waitEventType, waitEvent, strconv.FormatInt(backends, 10))
	}
	return rows.Err()
}
