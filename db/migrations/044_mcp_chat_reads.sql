-- protobase:id 3d6b0e91-eadb-4c04-84ab-2ffd8c2dbdc5
-- protobase:version 0.158.0
-- protobase:steps auth=10 two_factor=1 passkeys=2 sign_in_policy=1 staff_sign_in=2 organizations=3 mcp=2
-- protobase:modules {"jobs":{"lastStep":1,"replaceables":{"functions":6}},"changes":{"lastStep":1,"replaceables":{"capture":1},"names":{"schema":"changes"},"resources":{"triggers":{"channels":{"version":1,"digest":"88c1b1791c75420c","table":{"name":"channels"}},"direct_messages":{"version":1,"digest":"78e84ace81c5d892","table":{"name":"direct_messages"}},"messages":{"version":1,"digest":"30af5da8165636a2","table":{"name":"messages"}},"presences":{"version":1,"digest":"a27ba379185115e4","table":{"name":"presences"}},"read_positions":{"version":1,"digest":"e2475c86331724cd","table":{"name":"read_positions"}},"reactions":{"version":1,"digest":"efacd55a9d9b3425","table":{"name":"reactions"}}}}},"notices":{"lastStep":1,"replaceables":{},"names":{"schema":"changes"}},"notification_devices":{"lastStep":1,"replaceables":{},"names":{"schema":"notifications","table":"devices","users":"\"auth\".\"user\"","user_id_type":"text","column.id":"id","column.user_id":"user_id","column.kind":"kind","column.token":"token","column.p256dh":"p256dh","column.auth":"auth","column.environment":"environment","column.app_id":"app_id","column.user_agent":"user_agent","column.session_id":"session_id","column.created_at":"created_at","column.last_seen_at":"last_seen_at"}},"notification_history":{"lastStep":1,"replaceables":{},"names":{"schema":"notifications","table":"history","users":"\"auth\".\"user\"","user_id_type":"text","column.id":"id","column.user_id":"user_id","column.title":"title","column.body":"body","column.url":"url","column.data":"data","column.created_at":"created_at","column.read_at":"read_at"}},"status":{"lastStep":1,"replaceables":{},"names":{"schema":"status","table":"statuses","users":"\"auth\".\"user\"","user_id_type":"text"}},"calls":{"lastStep":2,"replaceables":{}},"relay":{"lastStep":1,"replaceables":{"sessions":2,"members":3},"names":{"sessions":"\"auth\".\"session\"","session_expires_at":"\"expires_at\""},"resources":{"members":{"channels":{"version":1,"digest":"60a22e17d4110764","table":{"name":"channels"}},"direct_messages":{"version":1,"digest":"ecf99936e4823afe","table":{"name":"direct_messages"}}},"organization":{"member":{"version":4,"digest":"87da4c90e1acd180","table":{"schema":"auth","name":"member"}}}}},"limits":{"lastStep":2,"replaceables":{}},"realtime_broadcasts":{"lastStep":1,"replaceables":{"send":1,"broadcast_changes":1}},"live_access":{"lastStep":1,"replaceables":{}}}
-- protobase:model 374b19eba2ed64ee5ecba72f2bd22eee5c20f15c812c40cf2222712f95d2f2eb
-- protobase:organizations ever-on
-- protobase:custom
-- protobase:additive
-- Written by hand; `protobase migration --custom` numbered it. `protobase migrate` applies it after the framework's tables and functions, which it can use, unless a pending migration that states the framework's model, such as an auth migration, comes after it: those come after that one. It runs before the framework's objects on the app's tables, which it cannot change in the same run.
-- Say what it is among the lines above: `-- protobase:additive` once it only adds, which `protobase migration check` lints, or `-- protobase:breaks-older-code` when it takes from older code what it reads, such as a rename or a dropped column; the version before then refuses to start on the database, and rolling back to it is blocked.
-- Write its statements here, above the row that records it, which stays the last statement.

create index messages_channel_recent on public.messages (channel_id, sent_at, id);
create index messages_direct_message_recent on public.messages (direct_message_id, sent_at, id);

create view public.chat_people as
  select member.id, member.organization_id, member.user_id, person.name
  from auth.member as member
  join auth."user" as person on person.id = member.user_id;

-- protobase:record 3d6b0e91-eadb-4c04-84ab-2ffd8c2dbdc5
-- The row that records this migration as applied, which the server reads at startup.
create schema if not exists migrations;
create table if not exists migrations.history (
  id text primary key,
  number integer,
  name text not null,
  protobase_version text not null,
  model jsonb not null,
  model_hash text not null,
  physical jsonb not null,
  additive boolean,
  sql_hash text,
  applied_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz
);
create index if not exists history_applied_at on migrations.history (applied_at);
alter table migrations.history add column if not exists decisions jsonb, add column if not exists after_sql text;
insert into migrations.history (id, number, name, protobase_version, model, model_hash, physical, decisions, additive, sql_hash, completed_at, after_sql) select '3d6b0e91-eadb-4c04-84ab-2ffd8c2dbdc5', 44, '044_mcp_chat_reads', '0.158.0', coalesce((select model from migrations.history order by applied_at desc limit 1), '{}'::jsonb), coalesce((select model_hash from migrations.history order by applied_at desc limit 1), '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'), coalesce((select physical from migrations.history order by applied_at desc limit 1), '{}'::jsonb), coalesce((select decisions from migrations.history order by applied_at desc limit 1), null), null, null, clock_timestamp(), null;
