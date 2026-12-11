-- A load benchmark run's records, loaded into run.duckdb in the run's folder, and the tables summary.txt holds. Times
-- in the records are microseconds since the Unix epoch; latencies here are milliseconds. A message counts as
-- measured when it was sent in the measured phase, and a delivery is a client's socket hearing of it, by `via`: its
-- create notice on a channel (`notice`), its row on the live query of the conversation the client has open (`live`),
-- its channel's head on the sidebar's query of the channels' heads (`heads`), which hears at most once a second and so
-- names only the newest message of each push, or the change of the client's unread mark it made (`unread`).
-- Open run.duckdb with `duckdb` for questions these tables do not answer.

create or replace table phases as select * from read_csv('phases.csv');
create or replace table clients as select * from read_csv('clients.csv', types = {'closed_by': 'varchar'});
create or replace table memberships as select * from read_csv('memberships.csv');
create or replace table opens as select * from read_csv('opens.csv', types = {'client': 'integer', 'channel': 'varchar'});
create or replace table sends as select * from read_csv('sends.csv', types = {
  'message_id': 'bigint', 'client': 'integer', 'channel': 'varchar', 'started_at': 'bigint', 'answered_at': 'bigint',
  'error': 'varchar'});
-- Only what reached a socket by the end of the drain counts, whichever order the sockets closed in after it.
create or replace table deliveries as
select * from read_csv('deliveries.csv', types = {'client': 'integer', 'message_id': 'bigint', 'received_at': 'bigint', 'via': 'varchar'})
where received_at < (select ended_at from phases where phase = 'drain');
create or replace table containers as select * from read_csv('containers.csv');
create or replace table statements as select * from read_csv('statements.csv');
create or replace table queries as select * from read_csv('queries.csv', types = {'query': 'varchar'});
create or replace table tables as select * from read_csv('tables.csv', types = {'table': 'varchar'});
create or replace table wal as select * from read_csv('wal.csv');
create or replace table loadgen as select * from read_json('loadgen.json');

create or replace macro phase_start(name) as (select started_at from phases where phase = name);
create or replace macro phase_end(name) as (select ended_at from phases where phase = name);

-- Every delivery of a message sent without error, with its sender and kind.
create or replace view latencies as
select d.client as receiver, s.client as sender, s.message_id, s.channel, split_part(s.channel, '/', 1) as kind, d.via,
  s.started_at, d.received_at, (d.received_at - s.started_at) / 1000.0 as ms,
  s.started_at >= phase_start('measured') and s.started_at < phase_end('measured') as measured
from deliveries d join sends s using (message_id)
where s.error is null;

-- Every delivery a measured message should have made, and whether it did: with clients that keep conversations open
-- (opens), its row to each client with its conversation open, and the change of the unread mark of each other member of
-- a direct message, which every message there counts as a mention; otherwise its notice to each client whose socket
-- joined its channel. A message to a channel marks unread only the marks that were read, so it expects none of those.
create or replace view audience as
select channel, client as receiver, 'notice' as via from memberships where not exists (select 1 from opens)
union all
select channel, client, 'live' from opens
union all
select channel, client, 'unread' from memberships where channel like 'direct_messages/%' and exists (select 1 from opens);
create or replace view expected as
select s.message_id, s.channel, split_part(s.channel, '/', 1) as kind, a.receiver, a.via,
  exists (select 1 from deliveries d where d.message_id = s.message_id and d.client = a.receiver and d.via = a.via) as delivered
from sends s join audience a using (channel)
where s.error is null and s.started_at >= phase_start('measured') and s.started_at < phase_end('measured')
  and not (a.via = 'unread' and a.receiver = s.client);

.mode box
.print 'Phases'
select phase, round((ended_at - started_at) / 1e6, 1) as seconds from phases order by started_at;

.print ''
.print 'Measured messages: sent, failed, and deliveries made of those expected'
select kind, via, count(distinct message_id) as messages, sum(delivered::int) as deliveries, count(*) as expected,
  count(*) - sum(delivered::int) as missing_after_drain
from expected group by kind, via order by kind, via;
.print 'Every delivery made of the measured messages, expected or not, such as the unread marks a message to a channel turned'
select kind, via, count(*) as deliveries, count(distinct receiver) as clients
from latencies where measured group by kind, via order by kind, via;
select count(*) as failed_sends, any_value(error) as an_error
from sends where error is not null and started_at >= phase_start('measured') and started_at < phase_end('measured');

.print ''
.print 'Measured latency, from the post to the socket, in ms: to the other members, and back to the sender'
select kind, via, receiver = sender as to_sender, count(*) as deliveries,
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
.print 'Sidebar heads: the pushes in the measured phase, and how soon each measured channel message reached each sidebar that follows the heads, by the first push naming it or a later message of its channel'
select count(*) as pushes, round(count(*) / ((phase_end('measured') - phase_start('measured')) / 1e6), 1) as pushes_a_second,
  count(distinct client) as clients
from deliveries where via = 'heads' and received_at >= phase_start('measured') and received_at < phase_end('measured');
create or replace temp table head_pushes as
select d.client as receiver, s.channel, d.message_id, d.received_at
from deliveries d join sends s using (message_id) where d.via = 'heads';
create or replace temp table head_reach as
select m.message_id, f.receiver, (h.received_at - m.started_at) / 1000.0 as ms
from sends m
join (select distinct receiver from head_pushes) f on true
asof left join head_pushes h on h.receiver = f.receiver and h.channel = m.channel and h.message_id >= m.message_id
where m.error is null and m.channel like 'channels/%' and m.started_at >= phase_start('measured') and m.started_at < phase_end('measured');
select count(*) as expected, count(ms) as reached, round(quantile_cont(ms, 0.5), 1) as p50, round(quantile_cont(ms, 0.9), 1) as p90,
  round(quantile_cont(ms, 0.99), 1) as p99, round(max(ms), 1) as max
from head_reach;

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
.print 'Postgres writes in the measured phase, from the snapshot before it to the one after: WAL, commits, and the rows each table wrote, writes by triggers included'
create or replace macro first_sample() as (select max(sampled_at) from wal where sampled_at <= phase_start('measured'));
create or replace macro last_sample() as (select min(sampled_at) from wal where sampled_at >= phase_end('measured'));
select round((l.wal_bytes - f.wal_bytes) / 1048576.0, 1) as wal_mib, l.wal_records - f.wal_records as wal_records,
  l.commits - f.commits as commits, round((l.sampled_at - f.sampled_at) / 1e6, 1) as seconds
from wal f, wal l where f.sampled_at = first_sample() and l.sampled_at = last_sample();
select l."table", l.inserted - f.inserted as inserted, l.updated - f.updated as updated,
  l.hot_updated - f.hot_updated as hot_updated, l.deleted - f.deleted as deleted
from tables l join tables f on f."table" = l."table" and f.sampled_at = first_sample()
where l.sampled_at = last_sample()
  and (l.inserted - f.inserted) + (l.updated - f.updated) + (l.deleted - f.deleted) > 0
order by (l.inserted - f.inserted) + (l.updated - f.updated) + (l.deleted - f.deleted) desc;
