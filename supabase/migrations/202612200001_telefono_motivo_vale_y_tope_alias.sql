-- 2026-12-20: tres mejoras pedidas por el cliente.
--
-- 1) Telefono de cada vendedora, para poder enviarle por WhatsApp el
--    resumen de su liquidacion semanal (ganancia menos vales).
alter table public.staff add column if not exists phone text;

-- 2) Motivo estructurado del vale/adelanto (antes solo quedaba en el texto
--    libre de "note"). "otro" se usa junto con una nota libre.
alter table public.seller_advances add column if not exists category text not null default 'vale';
alter table public.seller_advances drop constraint if exists seller_advances_category_check;
alter table public.seller_advances add constraint seller_advances_category_check
  check (category in ('vale', 'adelanto', 'indumentaria', 'otro'));

-- 3) El comando de WhatsApp "Agregá el alias X" ahora puede incluir un tope
-- diario en la misma frase (ej: "Agregá el alias juan.mp con tope 300.000").
-- Se reemplaza la funcion para sumar ese campo opcional, sin tocar el resto
-- de las validaciones (misma logica de seguridad que ya existia).
create or replace function public.mica_apply_action(p_revision uuid, p_binding text, p_owner uuid, p_hash text)
returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  draft jsonb;
  op jsonb;
  today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  stamp timestamptz := (today + time '12:00') at time zone 'America/Argentina/Buenos_Aires';
  target public.payment_aliases%rowtype;
  previous public.payment_aliases%rowtype;
  result text;
  limit_val numeric;
begin
  select pending into draft from public.mica_whatsapp
    where id = 1 and enabled and binding = p_binding and revision = p_revision for update;
  if draft is null or p_hash is null or draft->>'hash' is distinct from p_hash
    or draft->>'owner' is distinct from p_owner::text
    or (draft->>'expires')::bigint <= extract(epoch from now()) * 1000
    or draft->>'date' is distinct from today::text then return 'expired'; end if;
  perform 1 from public.staff where auth_user_id = p_owner and active and role = 'admin' for share;
  if not found then return 'denied'; end if;
  op := draft->'op';
  if op->>'kind' = 'advance' then
    perform 1 from public.staff where id = (op->>'seller')::uuid and name = op->>'name'
      and active and role = 'vendedora' for share;
    if not found or not coalesce((op->>'amount')::integer between 1 and 1000000000, false) then return 'changed'; end if;
    insert into public.seller_advances(client_ref, seller_id, advance_date, amount, note, created_by, payment_method, category)
      values ((draft->>'id')::uuid, (op->>'seller')::uuid, today, (op->>'amount')::integer,
        'Indumentaria · WhatsApp de Mica', p_owner, 'indumentaria', 'indumentaria') returning id::text into result;
  elsif op->>'kind' in ('add', 'replace', 'pause') then
    lock table public.payment_aliases in share row exclusive mode;
    if op ? 'dailyLimit' and op->'dailyLimit' is not null then
      if not coalesce((op->>'dailyLimit')::numeric between 1 and 1000000000, false) then return 'changed'; end if;
      limit_val := (op->>'dailyLimit')::numeric;
    else
      limit_val := null;
    end if;
    if op->>'kind' in ('replace', 'pause') then
      select * into previous from public.payment_aliases where id = (op->>'oldId')::uuid
        and alias = op->>'old' and active and not archived and updated_at = (op->>'oldVersion')::timestamptz;
      if not found then return 'changed'; end if;
      result := previous.id::text;
    end if;
    if op->>'kind' <> 'pause' then
      if not coalesce((op->>'alias') ~ '^[a-z0-9][a-z0-9.-]{4,18}[a-z0-9]$', false) then return 'changed'; end if;
      select * into target from public.payment_aliases where lower(alias) = op->>'alias';
      if target.id is distinct from (op->>'targetId')::uuid
         or target.updated_at is distinct from (op->>'version')::timestamptz
         or (select count(*) from public.payment_aliases where lower(alias) = op->>'alias') > 1
         or target.id = previous.id then return 'changed'; end if;
      if target.id is null then
        insert into public.payment_aliases(alias, sort, created_at, updated_at, active, archived, daily_limit)
          values (op->>'alias', (select coalesce(max(sort), 0) + 1 from public.payment_aliases), stamp, now(), true, false, limit_val)
          returning id::text into result;
      else
        update public.payment_aliases set active = true, archived = false, created_at = stamp, updated_at = now(),
            daily_limit = coalesce(limit_val, daily_limit)
          where id = target.id returning id::text into result;
      end if;
    end if;
    if previous.id is not null then
      update public.payment_aliases set active = false, updated_at = now() where id = previous.id;
    end if;
  else return 'denied';
  end if;
  insert into public.mica_action_log(id, owner_id, operation, result_id)
    values ((draft->>'id')::uuid, p_owner, op, result);
  update public.mica_whatsapp set pending = null, revision = gen_random_uuid() where id = 1;
  return 'ok';
end $$;
revoke all on function public.mica_apply_action(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.mica_apply_action(uuid, text, uuid, text) to service_role;
