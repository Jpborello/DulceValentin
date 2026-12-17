begin;
-- Historial de conteos físicos. Ningún conteo modifica el catálogo de venta.
create table public.branch_stock_counts (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  revision integer not null check (revision > 0),
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_by uuid not null,
  baseline jsonb not null,
  branch_ids text[] not null,
  quantities jsonb not null check (jsonb_typeof(quantities)='object'),
  state text not null check (state in ('incomplete','difference','matched')),
  unique(product_id,revision)
);
alter table public.branch_stock_counts enable row level security;
revoke all on public.branch_stock_counts from public, anon, authenticated, service_role;
grant select on public.branch_stock_counts to service_role;

create function public.record_branch_count(p_product text, p_revision integer, p_actor uuid,
  p_baseline jsonb, p_branches text[], p_quantities jsonb, p_state text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  current_stock jsonb; current_revision integer; enabled text[];
begin
  select jsonb_build_object('stock',stock,'stock_per_size',stock_per_size,'color_stock',color_stock,
    'sizes',sizes,'colors',colors,'updated_at',updated_at)
    into current_stock from public.products where id=p_product for update;
  if not found or current_stock is distinct from p_baseline then
    raise exception using errcode='P4003', message='Cambió el producto';
  end if;
  select array_agg(id order by id) into enabled from public.store_branches;
  select coalesce(max(revision),0) into current_revision from public.branch_stock_counts where product_id=p_product;
  if p_revision is distinct from current_revision or p_branches is distinct from enabled then
    raise exception using errcode='P4003', message='Cambió el conteo o los locales';
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p_quantities) k) is distinct from enabled
     or exists(select 1 from jsonb_each(p_quantities) b where jsonb_typeof(b.value)<>'object')
     or exists(select 1 from jsonb_each(p_quantities) b, lateral jsonb_each(b.value) q
       where jsonb_typeof(q.value)<>'number' or q.value::text !~ '^[0-9]{1,6}$') then
    raise exception 'Conteo inválido';
  end if;
  insert into public.branch_stock_counts(product_id,revision,recorded_by,baseline,branch_ids,quantities,state)
    values(p_product,current_revision+1,p_actor,current_stock,enabled,p_quantities,p_state);
  return current_revision+1;
end $$;
revoke all on function public.record_branch_count(text,integer,uuid,jsonb,text[],jsonb,text) from public,anon,authenticated;
grant execute on function public.record_branch_count(text,integer,uuid,jsonb,text[],jsonb,text) to service_role;
commit;
