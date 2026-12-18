begin;
create table public.mica_whatsapp (
  id integer primary key check (id = 1),
  enabled boolean not null default false,
  revision uuid not null default gen_random_uuid(),
  binding text,
  recent jsonb not null default '{}',
  context jsonb,
  seen_at timestamptz
);
alter table public.mica_whatsapp enable row level security;
revoke all on public.mica_whatsapp from public, anon, authenticated;
grant select, update on public.mica_whatsapp to service_role;
insert into public.mica_whatsapp(id) values (1);
commit;
