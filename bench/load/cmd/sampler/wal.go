package main

import (
	"context"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// The WAL Postgres wrote, from pg_stat_wal, and the time it took to write and flush it, from pg_stat_io, both
// cumulative for the whole server, taken with each statement snapshot: the records and full-page images, the bytes,
// how often a backend found the WAL buffers full, and the writes and fsyncs with their milliseconds.

type walSample struct {
	at                               time.Time
	records, fpi, bytes, buffersFull int64
	writes, fsyncs                   int64
	writeMs, fsyncMs                 float64
}

func sampleWAL(ctx context.Context, conn *pgx.Conn) (walSample, error) {
	var s walSample
	err := conn.QueryRow(ctx, `
		select now(), w.wal_records, w.wal_fpi, w.wal_bytes::bigint, w.wal_buffers_full,
			io.writes, io.write_time, io.fsyncs, io.fsync_time
		from pg_stat_wal w, (
			select sum(writes)::bigint as writes, sum(write_time) as write_time, sum(fsyncs)::bigint as fsyncs,
				sum(fsync_time) as fsync_time
			from pg_stat_io where object = 'wal'
		) io`).Scan(&s.at, &s.records, &s.fpi, &s.bytes, &s.buffersFull, &s.writes, &s.writeMs, &s.fsyncs, &s.fsyncMs)
	return s, err
}

func (s walSample) fields() []string {
	return []string{
		micros(s.at), strconv.FormatInt(s.records, 10), strconv.FormatInt(s.fpi, 10), strconv.FormatInt(s.bytes, 10),
		strconv.FormatInt(s.buffersFull, 10), strconv.FormatInt(s.writes, 10), strconv.FormatFloat(s.writeMs, 'f', 3, 64),
		strconv.FormatInt(s.fsyncs, 10), strconv.FormatFloat(s.fsyncMs, 'f', 3, 64),
	}
}
