-- protobase:id 02c5b679-cce2-43aa-911c-25dde79e6e7b
-- protobase:version 0.14.2
-- protobase:steps auth=8 two_factor=1 passkeys=2 sign_in_policy=1 staff_sign_in=2 organizations=3
-- protobase:modules {"jobs":{"lastStep":1,"replaceables":{"functions":5}},"changes":{"lastStep":1,"replaceables":{"capture":1},"names":{"schema":"changes"},"resources":{"triggers":{"channels":{"version":1,"digest":"88c1b1791c75420c","table":{"name":"channels"}},"direct_messages":{"version":1,"digest":"78e84ace81c5d892","table":{"name":"direct_messages"}},"messages":{"version":1,"digest":"fc08b2de1a1a1d18","table":{"name":"messages"}},"presences":{"version":1,"digest":"a27ba379185115e4","table":{"name":"presences"}},"read_positions":{"version":1,"digest":"e2475c86331724cd","table":{"name":"read_positions"}},"reactions":{"version":1,"digest":"efacd55a9d9b3425","table":{"name":"reactions"}}}}},"notices":{"lastStep":1,"replaceables":{},"names":{"schema":"changes"}},"notification_devices":{"lastStep":1,"replaceables":{},"names":{"schema":"notifications","table":"devices","users":"\"auth\".\"user\"","user_id_type":"text","column.id":"id","column.user_id":"user_id","column.kind":"kind","column.token":"token","column.p256dh":"p256dh","column.auth":"auth","column.environment":"environment","column.app_id":"app_id","column.user_agent":"user_agent","column.session_id":"session_id","column.created_at":"created_at","column.last_seen_at":"last_seen_at"}},"notification_history":{"lastStep":1,"replaceables":{},"names":{"schema":"notifications","table":"history","users":"\"auth\".\"user\"","user_id_type":"text","column.id":"id","column.user_id":"user_id","column.title":"title","column.body":"body","column.url":"url","column.data":"data","column.created_at":"created_at","column.read_at":"read_at"}},"status":{"lastStep":1,"replaceables":{},"names":{"schema":"status","table":"statuses","users":"\"auth\".\"user\"","user_id_type":"text"}},"calls":{"lastStep":2,"replaceables":{}},"relay":{"lastStep":1,"replaceables":{"sessions":2,"members":3},"names":{"sessions":"\"auth\".\"session\"","session_expires_at":"\"expires_at\""},"resources":{"members":{"channels":{"version":1,"digest":"60a22e17d4110764","table":{"name":"channels"}},"direct_messages":{"version":1,"digest":"ecf99936e4823afe","table":{"name":"direct_messages"}}},"organization":{"member":{"version":1,"digest":"55d2e8c010c923bc","table":{"schema":"auth","name":"member"}}}}},"limits":{"lastStep":2,"replaceables":{}}}
-- protobase:model 467e79469376a58fbdb68ef26dd817e1d94cfcfeafbb03a618aea382dc800640
-- protobase:organizations ever-on
-- protobase:custom
-- protobase:breaks-older-code
-- Written by hand; `protobase migration --custom` numbered it. `protobase migrate` applies it after the framework's tables and functions, which it can use, unless a pending migration that states the framework's model, such as an auth migration, comes after it: those come after that one. It runs before the framework's objects on the app's tables, which it cannot change in the same run.
-- Say what it is among the lines above: `-- protobase:additive` once it only adds, which `protobase migration check` lints, or `-- protobase:breaks-older-code` when it takes from older code what it reads, such as a rename or a dropped column; the version before then refuses to start on the database, and rolling back to it is blocked.
-- Write its statements here, above the row that records it, which stays the last statement.

-- A message no longer marks every member's row of its channel unread. It moves the channel's head, one row per channel
-- with its newest message, and the sidebar compares that with each person's last read message: one write per message
-- however many people are in the channel, which reaches the sidebars that follow the channel as one changed row. Only
-- the rows of the people a message mentions are written, to count the mention, a message in a direct message
-- mentioning everyone else in it.

create table public.channel_heads (
  channel_id integer primary key,
  organization_id text not null,
  last_message_id integer,
  foreign key (channel_id, organization_id) references public.channels (id, organization_id) on delete cascade
);

-- Its rows are written in place by every message: the WAL then holds the whole old row, which the live queries test.
alter table public.channel_heads replica identity full;

create function public.channel_head() returns trigger language plpgsql as $$
begin
  insert into public.channel_heads (channel_id, organization_id) values (new.id, new.organization_id) on conflict do nothing;
  return null;
end
$$;

create trigger channels_head after insert on public.channels for each row execute function public.channel_head();

insert into public.channel_heads (channel_id, organization_id, last_message_id)
select channel.id, channel.organization_id, (select max(m.id) from public.messages m where m.channel_id = channel.id and m.thread_id is null)
from public.channels channel;

-- A person's row holds the newest message they read, as their read position does, in place of whether anything is unread.
drop index public.unreads_channel_read;
drop index public.unreads_direct_message_read;
alter table public.unreads drop column unread, add column last_read_id integer;
update public.unreads u set last_read_id = p.last_read_id
from public.read_positions p
where p.user_id = u.user_id and (p.channel_id = u.channel_id or p.direct_message_id = u.direct_message_id);

-- The rows that come with the people in a conversation start with nothing read and no mention.
create or replace function public.channel_unreads() returns trigger language plpgsql as $$
begin
  insert into public.unreads (organization_id, user_id, channel_id, mention_count)
  select new.organization_id, person, new.id, 0 from public.channel_people(new.organization_id, new.member_ids) as person
  on conflict do nothing;
  if tg_op = 'UPDATE' then
    delete from public.unreads
    where channel_id = new.id and user_id not in (select public.channel_people(new.organization_id, new.member_ids));
  end if;
  return null;
end
$$;

create or replace function public.direct_message_unreads() returns trigger language plpgsql as $$
begin
  insert into public.unreads (organization_id, user_id, direct_message_id, mention_count)
  select new.organization_id, person, new.id, 0 from jsonb_array_elements_text(new.member_ids) as person
  on conflict do nothing;
  return null;
end
$$;

create or replace function public.member_unreads() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into public.unreads (organization_id, user_id, channel_id, mention_count)
    select new.organization_id, new.user_id, channel.id, 0 from public.channels channel
    where channel.organization_id = new.organization_id and channel.member_ids is null
    on conflict do nothing;
  else
    delete from public.unreads where organization_id = old.organization_id and user_id = old.user_id and channel_id is not null;
  end if;
  return null;
end
$$;

create or replace function public.message_unreads() returns trigger language plpgsql as $$
begin
  if new.channel_id is not null then
    update public.channel_heads set last_message_id = new.id
    where channel_id = new.channel_id and (last_message_id is null or last_message_id < new.id);
    update public.unreads set mention_count = mention_count + 1, message_id = new.id
    where channel_id = new.channel_id and user_id <> new.author_id and user_id in (select jsonb_array_elements_text(new.mentions));
  else
    update public.unreads set mention_count = mention_count + 1, message_id = new.id
    where direct_message_id = new.direct_message_id and user_id <> new.author_id;
  end if;
  return null;
end
$$;

drop function public.mark_channel_unread(integer);

-- A read position that moves is the person reading the conversation up to its message: no mention in it is unread.
create or replace function public.read_unreads() returns trigger language plpgsql as $$
begin
  update public.unreads set last_read_id = new.last_read_id, mention_count = 0
  where user_id = new.user_id and (channel_id = new.channel_id or direct_message_id = new.direct_message_id)
    and (last_read_id is distinct from new.last_read_id or mention_count > 0);
  return null;
end
$$;

-- protobase:record 02c5b679-cce2-43aa-911c-25dde79e6e7b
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
insert into migrations.history (id, number, name, protobase_version, model, model_hash, physical, decisions, additive, sql_hash, completed_at, after_sql) select '02c5b679-cce2-43aa-911c-25dde79e6e7b', 43, '043_channel_heads', '0.14.2', coalesce((select model from migrations.history order by applied_at desc limit 1), '{}'::jsonb), coalesce((select model_hash from migrations.history order by applied_at desc limit 1), '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'), coalesce((select physical from migrations.history order by applied_at desc limit 1), '{}'::jsonb), coalesce((select decisions from migrations.history order by applied_at desc limit 1), null), null, null, clock_timestamp(), null;
