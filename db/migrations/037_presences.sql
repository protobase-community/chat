-- Presence over the realtime relay: one row per person, online, away or offline and since when, which only the relay's
-- reports write (config/presences/data.ts). A public channel (null member_ids) reaches its whole workspace, whose
-- tickets and joins read it by workspace.
create table public.presences (
  user_id text primary key,
  status text not null check (status in ('online', 'away', 'offline')),
  since timestamptz not null
);

create index channels_public_by_organization on public.channels (organization_id) where member_ids is null;
