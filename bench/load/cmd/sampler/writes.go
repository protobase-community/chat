package main

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// What the database writes, cumulative, taken with each statement snapshot: the rows each table of the app's database
// had inserted, updated and deleted, the triggers' writes among them, which pg_stat_statements does not count apart,
// and the WAL the server wrote, so the difference between two snapshots is what was written in between.

type tableWrites struct {
	table      string
	inserted   int64
	updated    int64
	hotUpdated int64
	deleted    int64
}

type walWritten struct {
	records int64
	bytes   int64
	commits int64
}

func writes(ctx context.Context, conn *pgx.Conn) (time.Time, []tableWrites, walWritten, error) {
	var at time.Time
	var wal walWritten
	err := conn.QueryRow(ctx, `
		select now(), w.wal_records, w.wal_bytes::bigint, d.xact_commit
		from pg_stat_wal w, pg_stat_database d where d.datname = current_database()`).Scan(&at, &wal.records, &wal.bytes, &wal.commits)
	if err != nil {
		return time.Time{}, nil, wal, err
	}
	rows, err := conn.Query(ctx, `
		select schemaname || '.' || relname, n_tup_ins, n_tup_upd, n_tup_hot_upd, n_tup_del from pg_stat_user_tables`)
	if err != nil {
		return time.Time{}, nil, wal, err
	}
	defer rows.Close()
	var found []tableWrites
	for rows.Next() {
		var t tableWrites
		if err := rows.Scan(&t.table, &t.inserted, &t.updated, &t.hotUpdated, &t.deleted); err != nil {
			return time.Time{}, nil, wal, err
		}
		found = append(found, t)
	}
	return at, found, wal, rows.Err()
}
