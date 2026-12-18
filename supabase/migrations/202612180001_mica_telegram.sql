-- Un único vínculo privado por comercio. Sin mensajes, audios ni tokens.
create table public.mica_telegram (
  id smallint primary key check(id = 1),
  revision uuid not null default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete set null,
  bot_id text,
  chat_id text check(chat_id ~ '^[1-9][0-9]{0,15}$'),
  link_hash text,
  expires_at timestamptz,
  confirmed boolean not null default false,
  attempts int not null default 0,
  last_update bigint,
  last_seen timestamptz,
  window_at timestamptz,
  uses int not null default 0,
  context jsonb,
  check(not confirmed or (chat_id is not null and bot_id is not null and link_hash is null))
);
alter table public.mica_telegram enable row level security;
revoke all on public.mica_telegram from public,anon,authenticated,service_role;
grant select,update on public.mica_telegram to service_role;
insert into public.mica_telegram(id) values(1);
