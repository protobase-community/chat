package main

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Postgres's statement statistics, from pg_stat_statements, for the app's database: the cumulative calls, execution
// time and rows of each statement, taken every few seconds, so the difference between two snapshots is what ran in
// between.

type statement struct {
	queryID     int64
	query       string
	calls       int64
	totalExecMs float64
	rows        int64
	blocksHit   int64
	blocksRead  int64
}

func snapshot(ctx context.Context, conn *pgx.Conn) (time.Time, []statement, error) {
	rows, err := conn.Query(ctx, `
		select now(), queryid, query, calls, total_exec_time, rows, shared_blks_hit, shared_blks_read
		from pg_stat_statements
		where dbid = (select oid from pg_database where datname = current_database()) and queryid is not null`)
	if err != nil {
		return time.Time{}, nil, err
	}
	defer rows.Close()
	var at time.Time
	var found []statement
	for rows.Next() {
		var s statement
		if err := rows.Scan(&at, &s.queryID, &s.query, &s.calls, &s.totalExecMs, &s.rows, &s.blocksHit, &s.blocksRead); err != nil {
			return time.Time{}, nil, err
		}
		found = append(found, s)
	}
	return at, found, rows.Err()
}
