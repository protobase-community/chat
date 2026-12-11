-- A load benchmark run's records, loaded into run.duckdb in the run's folder, and the tables summary.txt holds. Times
-- in the records are microseconds since the Unix epoch; latencies here are milliseconds. A message counts as
-- measured when it was sent in the measured phase, and a delivery is its create notice reaching a client's socket.
-- Open run.duckdb with `duckdb` for questions these tables do not answer.

create or replace table phases as select * from read_csv('phases.csv');
create or replace table clients as select * from read_csv('clients.csv', types = {'closed_by': 'varchar'});
create or replace table memberships as select * from read_csv('memberships.csv');
create or replace table sends as select * from read_csv('sends.csv', types = {
  'message_id': 'bigint', 'client': 'integer', 'channel': 'varchar', 'started_at': 'bigint', 'answered_at': 'bigint',
  'error': 'varchar'});
-- Only what reached a socket by the end of the drain counts, whichever order the sockets closed in after it.
create or replace table deliveries as
select * from read_csv('deliveries.csv', types = {'client': 'integer', 'message_id': 'bigint', 'received_at': 'bigint'})
where received_at < (select ended_at from phases where phase = 'drain');
create or replace table containers as select * from read_csv('containers.csv');
create or replace table statements as select * from read_csv('statements.csv');
create or replace table queries as select * from read_csv('queries.csv', types = {'query': 'varchar'});
-- The sampler's files are typed here, so one with no rows yet, such as after a short run, still loads.
create or replace table wal as select * from read_csv('wal.csv', types = {
  'sampled_at': 'bigint', 'records': 'bigint', 'fpi': 'bigint', 'bytes': 'bigint', 'buffers_full': 'bigint',
  'writes': 'bigint', 'write_ms': 'double', 'fsyncs': 'bigint', 'fsync_ms': 'double'});
create or replace table waits as select * from read_csv('waits.csv', types = {
  'sampled_at': 'bigint', 'backend_type': 'varchar', 'state': 'varchar', 'wait_event_type': 'varchar',
  'wait_event': 'varchar', 'backends': 'bigint'});
create or replace table connects as select * from read_csv('connects.csv', types = {
  'started_at': 'bigint', 'ms': 'double', 'error': 'varchar'});
create or replace table loadgen as select * from read_json('loadgen.json');

create or replace macro phase_start(name) as (select started_at from phases where phase = name);
create or replace macro phase_end(name) as (select ended_at from phases where phase = name);

-- Every delivery of a message sent without error, with its sender and kind.
create or replace view latencies as
select d.client as receiver, s.client as sender, s.message_id, s.channel, split_part(s.channel, '/', 1) as kind,
  s.started_at, d.received_at, (d.received_at - s.started_at) / 1000.0 as ms,
  s.started_at >= phase_start('measured') and s.started_at < phase_end('measured') as measured
from deliveries d join sends s using (message_id)
where s.error is null;

-- Every delivery a measured message should have made, one to each client whose socket joined its channel, and
-- whether it did.
create or replace view expected as
select s.message_id, s.channel, split_part(s.channel, '/', 1) as kind, m.client as receiver,
  exists (select 1 from deliveries d where d.message_id = s.message_id and d.client = m.client) as delivered
from sends s join memberships m using (channel)
where s.error is null and s.started_at >= phase_start('measured') and s.started_at < phase_end('measured');

.mode box
.print 'Phases'
select phase, round((ended_at - started_at) / 1e6, 1) as seconds from phases order by started_at;

.print ''
.print 'Measured messages: sent, failed, and deliveries made of those expected'
select kind, count(distinct message_id) as messages, sum(delivered::int) as deliveries, count(*) as expected,
  count(*) - sum(delivered::int) as missing_after_drain
from expected group by kind order by kind;
select count(*) as failed_sends, any_value(error) as an_error
from sends where error is not null and started_at >= phase_start('measured') and started_at < phase_end('measured');

.print ''
.print 'Measured latency, from the post to the socket, in ms: to the other members, and back to the sender'
select kind, receiver = sender as to_sender, count(*) as deliveries,
  round(quantile_cont(ms, 0.5), 1) as p50, round(quantile_cont(ms, 0.9), 1) as p90,
  round(quantile_cont(ms, 0.99), 1) as p99, round(max(ms), 1) as max
from latencies where measured group by all order by all;

.print ''
.print 'Measured post time, from the post to its answer, in ms'
select split_part(channel, '/', 1) as kind, count(*) as posts,
  round(quantile_cont((answered_at - started_at) / 1000.0, 0.5), 1) as p50,
  round(quantile_cont((answered_at - started_at) / 1000.0, 0.9), 1) as p90,
  round(quantile_cont((answered_at - started_at) / 1000.0, 0.99), 1) as p99,
  round(max((answered_at - started_at) / 1000.0), 1) as max
from sends where error is null and started_at >= phase_start('measured') and started_at < phase_end('measured')
group by all order by all;

.print ''
.print 'Over time, by 5 seconds sent, from the start of the warm-up: does the latency hold as the rate climbs?'
select (started_at - phase_start('warm-up')) // 5000000 * 5 as from_second,
  count(distinct message_id) / 5 as messages_a_second, count(*) / 5 as deliveries_a_second,
  round(quantile_cont(ms, 0.5), 1) as p50, round(quantile_cont(ms, 0.99), 1) as p99, round(max(ms), 1) as max
from latencies where receiver <> sender group by all order by all;

.print ''
.print 'Across clients: the median and 99th percentile of the measured deliveries to each client, spread over the clients'
create or replace temp table per_client as
select receiver as client, count(*) as deliveries, quantile_cont(ms, 0.5) as p50, quantile_cont(ms, 0.99) as p99
from latencies where measured and receiver <> sender group by receiver;
select 'median' as of_clients, round(min(p50), 1) as min, round(quantile_cont(p50, 0.5), 1) as p50,
  round(quantile_cont(p50, 0.9), 1) as p90, round(max(p50), 1) as max from per_client
union all
select '99th percentile', round(min(p99), 1), round(quantile_cont(p99, 0.5), 1), round(quantile_cont(p99, 0.9), 1),
  round(max(p99), 1) from per_client;

.print ''
.print 'The 10 clients with the slowest median, with when they connected'
select p.client, p.deliveries, round(p.p50, 1) as p50, round(p.p99, 1) as p99,
  round((c.connected_at - phase_start('connect')) / 1e6, 1) as connected_second
from per_client p join clients c using (client) order by p.p50 desc limit 10;

.print ''
.print 'Sockets that closed before the drain ended'
select count(*) as closed, any_value(closed_by) as a_reason
from clients where closed_at > 0 and closed_at < phase_end('drain');

.print ''
.print 'Containers, by phase: CPU in cores and memory in MiB'
with rates as (
  select service, sampled_at,
    (cpu_ns - lag(cpu_ns) over w) / ((sampled_at - lag(sampled_at) over w) * 1000.0) as cores, memory_bytes
  from containers window w as (partition by service order by sampled_at)
)
select p.phase, r.service, round(avg(r.cores), 2) as mean_cores, round(max(r.cores), 2) as peak_cores,
  round(avg(r.memory_bytes) / 1048576, 0) as mean_mib, round(max(r.memory_bytes) / 1048576, 0) as peak_mib
from rates r join phases p on r.sampled_at >= p.started_at and r.sampled_at < p.ended_at
where r.cores is not null
group by p.phase, p.started_at, r.service order by p.started_at, r.service;

.print ''
.print 'The load generator, over its whole run'
select round(cpu_user_seconds + cpu_system_seconds, 1) as cpu_seconds,
  round(peak_resident_bytes / 1048576, 0) as peak_mib from loadgen;

.print ''
.print 'Postgres: the 15 statements that took the most time, from the snapshot before the measured phase to the one after'
with bounds as (
  select (select max(sampled_at) from statements where sampled_at <= phase_start('measured')) as first,
    (select min(sampled_at) from statements where sampled_at >= phase_end('measured')) as last
),
spent as (
  select l.query_id, l.calls - coalesce(f.calls, 0) as calls, l.total_exec_ms - coalesce(f.total_exec_ms, 0) as ms,
    l.rows - coalesce(f.rows, 0) as rows
  from bounds b
  join statements l on l.sampled_at = b.last
  left join statements f on f.sampled_at = b.first and f.query_id = l.query_id
)
select s.calls, round(s.ms, 0) as total_ms, round(s.ms / s.calls, 2) as mean_ms, s.rows,
  left(regexp_replace(q.query, '\s+', ' ', 'g'), 100) as query
from spent s join queries q using (query_id)
where s.calls > 0 order by s.ms desc limit 15;

.print ''
.print 'Postgres WAL, by phase: MiB written, full-page images, times the WAL buffers were full, and write and fsync ms'
.print 'Between two 5 second snapshots in different phases, the WAL counts for both, as "<phase> to <phase>".'
with steps as (
  select lag(sampled_at) over w as from_at, sampled_at as to_at, bytes - lag(bytes) over w as bytes,
    fpi - lag(fpi) over w as fpi, buffers_full - lag(buffers_full) over w as buffers_full,
    write_ms - lag(write_ms) over w as write_ms, fsync_ms - lag(fsync_ms) over w as fsync_ms
  from wal window w as (order by sampled_at)
),
spans as (
  select s.*,
    coalesce((select phase from phases where s.from_at >= started_at and s.from_at < ended_at), 'no phase') as first,
    coalesce((select phase from phases where s.to_at > started_at and s.to_at <= ended_at), 'no phase') as last
  from steps s where s.bytes is not null
)
select case when first = last then first else first || ' to ' || last end as phase,
  round(sum(bytes) / 1048576, 1) as mib, sum(fpi) as fpi, sum(buffers_full) as buffers_full,
  round(sum(write_ms), 0) as write_ms, round(sum(fsync_ms), 0) as fsync_ms
from spans group by all order by min(from_at);

.print ''
.print 'Fresh connections to Postgres, by phase, in ms: does a new connection wait too?'
select p.phase, count(*) as connections, count(c.error) as failed, round(quantile_cont(c.ms, 0.5), 1) as p50,
  round(quantile_cont(c.ms, 0.99), 1) as p99, round(max(c.ms), 1) as max
from connects c join phases p on c.started_at >= p.started_at and c.started_at < p.ended_at
group by p.phase, p.started_at order by p.started_at;

.print ''
.print 'Measured: what the busy client connections wait on, by 200 ms sample, on average and at most'
with measured as (
  select * from waits where sampled_at >= phase_start('measured') and sampled_at < phase_end('measured')
),
samples as (select count(distinct sampled_at) as n from measured)
select m.state, coalesce(m.wait_event_type || ':' || m.wait_event, 'on CPU') as waiting_on,
  round(sum(m.backends) / any_value(s.n), 2) as mean_backends, max(m.backends) as max_backends
from measured m, samples s
where m.backend_type = 'client backend' and m.state <> 'idle'
group by all order by mean_backends desc limit 10;
