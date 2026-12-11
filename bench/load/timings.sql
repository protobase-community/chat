-- A run's times per request and per database statement, from the edge's log of each request the app answered
-- (edge/requests.tsv) and the tenth of the statements Postgres logged with their duration (servers.log), loaded into
-- the run's run.duckdb, which summary.sql made, beside its other tables. Each type of request is its method and path,
-- with every number in the path as :n; each statement is the first 90 characters of its text. Times are ms.
-- `docker run --rm -v "$PWD/bench/load/runs/<run>:/records" -v "$PWD/bench/load/timings.sql:/timings.sql:ro" -w /records chat-load-tools duckdb run.duckdb -f /timings.sql`

create or replace table requests as
select (column0 * 1e6)::bigint as t_at, column1 as method, regexp_replace(column2, '/[0-9]+(/|$)', '/:n\1', 'g') as path,
  column3::integer as status, column4 * 1000 as ms
from read_csv('edge/requests.tsv', delim = '\t', header = false, columns = {
  'column0': 'double', 'column1': 'varchar', 'column2': 'varchar', 'column3': 'varchar', 'column4': 'double', 'column5': 'varchar'});

-- A statement that starts on a new line in the log has its text on the next lines.
create or replace table statement_times as
with lines as (
  select line, row_number() over () as n from (select unnest(string_split(content, chr(10))) as line from read_text('servers.log'))
  where line like 'postgres-1%'
), logged as (
  select line, concat_ws(' ', lead(regexp_extract(line, 'Z (.*)$', 1), 1) over w, lead(regexp_extract(line, 'Z (.*)$', 1), 2) over w,
    lead(regexp_extract(line, 'Z (.*)$', 1), 3) over w) as next
  from lines window w as (order by n)
)
select epoch_us(strptime(regexp_extract(line, ' (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6})', 1), '%Y-%m-%dT%H:%M:%S.%f')) as t_at,
  regexp_extract(line, 'duration: ([0-9.]+) ms', 1)::double as ms,
  left(regexp_replace(trim(coalesce(nullif(trim(regexp_extract(line, 'duration: [0-9.]+ ms  (?:execute [^:]*|statement): (.*)$', 1)), ''), next)), '\s+', ' ', 'g'), 90) as statement
from logged
where line like '%duration:%' and (line like '%execute %' or line like '%statement: %');

create or replace macro phase_of(t) as (select any_value(phase) from phases where t >= started_at and t < ended_at);

.mode box
.print 'Requests the app answered, by type and phase: count, and the time at the edge, in ms'
select coalesce(phase_of(t_at), 'other') as phase, method, path, count(*) as requests, count(*) filter (where status >= 400) as failed,
  round(quantile_cont(ms, 0.5), 1) as p50, round(quantile_cont(ms, 0.99), 1) as p99, round(max(ms), 1) as max
from requests group by all order by min(t_at), requests desc;

.print ''
.print 'Statements in the measured phase, a tenth of them sampled: the 25 that took the most time, in ms'
select count(*) as sampled, round(quantile_cont(ms, 0.5), 2) as p50, round(quantile_cont(ms, 0.99), 2) as p99,
  round(max(ms), 1) as max, round(sum(ms), 0) as sampled_ms, statement
from statement_times where phase_of(t_at) = 'measured' group by statement order by sum(ms) desc limit 25;

.print ''
.print 'Statements over the whole run, sampled, of the kinds asked about'
select case
    when statement like 'with written as (insert into "messages"%' then 'message insert'
    when statement ilike '%from "messages"%' or statement ilike '%from messages%' then 'messages read'
    when statement ilike '%unreads%' then 'unread marks'
    when statement ilike '%revocation%' then 'revocations'
    when statement ilike '%pg_current_snapshot%' then 'live token snapshot'
    when statement ilike '%"auth"."session"%' or statement ilike '%"auth"."user"%' or statement ilike '%"auth"."account"%' then 'sign-in store'
    when statement ilike '%jobs.%' or statement ilike '%"jobs".%' then 'job queue'
    when statement ilike '%changes%notices%' then 'live notices'
    else 'other' end as kind,
  coalesce(phase_of(t_at), 'other') as phase, count(*) as sampled, round(quantile_cont(ms, 0.5), 2) as p50,
  round(quantile_cont(ms, 0.99), 2) as p99, round(max(ms), 1) as max
from statement_times group by all order by kind, phase;
