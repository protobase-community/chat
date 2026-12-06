-- A private channel always lists its members. channels_members (010_conversations.sql) lets a private row's
-- member_ids turn null on an update, since its check is then null rather than false, and the realtime relay reads a
-- channel with null member_ids as one for its whole workspace. A private channel left without a list keeps its author
-- alone, the one member it always had, who adds the others again.
update public.channels set member_ids = jsonb_build_array(author_id) where kind = 'private' and member_ids is null;

alter table public.channels add constraint channels_private_members check (kind <> 'private' or member_ids is not null);
