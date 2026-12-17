begin;
create table public.branch_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 60),
  address text not null check (length(trim(address)) between 1 and 140),
  capacity integer not null check (capacity between 1 and 12),
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  activated_by uuid,
  license_hash text unique,
  check ((activated_at is null) = (license_hash is null) and (activated_at is null) = (activated_by is null))
);
create unique index branch_pending_address on public.branch_requests(lower(trim(address))) where activated_at is null;

-- En esta etapa la relación local/caja es uno a uno.
create table public.store_branches (
  id text primary key,
  name text not null,
  address text,
  register_id text not null unique,
  capacity integer not null check (capacity between 1 and 12),
  floors text[] not null check (cardinality(floors)>0),
  request_id uuid unique references public.branch_requests(id),
  created_at timestamptz not null default now(),
  check (id in ('principal','bebes') or request_id is not null)
);
create unique index branch_address on public.store_branches(lower(trim(address)));
insert into public.store_branches(id,name,register_id,capacity,floors) values
 ('principal','Principal','caja_01',4,array['Planta alta','Planta baja']),
 ('bebes','Bebés','caja_02',2,array['Planta única']);

alter table public.branch_requests enable row level security;
alter table public.store_branches enable row level security;
revoke all on public.branch_requests, public.store_branches from public, anon, authenticated, service_role;
grant select on public.branch_requests, public.store_branches to service_role;
grant insert(name,address,capacity,requested_by) on public.branch_requests to service_role;

-- El servidor verifica la firma antes del canje. Se vuelven a comparar
-- los datos firmados y se consume la solicitud dentro de una transacción.
create function public.redeem_branch(p_id uuid, p_name text, p_address text, p_capacity integer,
  p_expiry bigint, p_actor uuid, p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  branch_key text := 'local_' || p_id::text;
begin
  update public.branch_requests set activated_at=clock_timestamp(), activated_by=p_actor, license_hash=p_hash
    where id=p_id and activated_at is null and name=p_name and address=p_address and capacity=p_capacity
      and p_hash ~ '^[0-9a-f]{64}$' and p_expiry > extract(epoch from clock_timestamp());
  if not found then raise exception 'Solicitud inválida, vencida o utilizada'; end if;
  insert into public.store_branches(id,name,address,capacity,register_id,floors,request_id)
    values(branch_key,p_name,p_address,p_capacity,'caja_'||p_id::text,array['Planta única'],p_id);
  return branch_key;
end $$;
revoke all on function public.redeem_branch(uuid,text,text,integer,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.redeem_branch(uuid,text,text,integer,bigint,uuid,text) to service_role;
commit;
