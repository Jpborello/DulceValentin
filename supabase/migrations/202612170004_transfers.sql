begin;
create table public.branch_transfers (
  id uuid primary key,
  number bigint generated always as identity unique,
  origin text not null references public.store_branches(id),
  destination text not null references public.store_branches(id),
  reason text not null check(reason in ('cliente','reposicion','web','otro')),
  state text not null check(state in ('requested','reserved','sent','partial','received','cancelled','rejected')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  check(origin<>destination)
);
create index transfer_recent on public.branch_transfers(changed_at desc);
create table public.branch_transfer_lines (
  transfer_id uuid references public.branch_transfers(id),
  product_id text not null,
  variant text not null,
  revision integer not null,
  label text not null,
  qty int not null check(qty between 1 and 9999),
  received int not null default 0 check(received between 0 and qty),
  primary key(transfer_id,product_id,variant),
  foreign key(product_id,revision) references public.branch_stock_counts(product_id,revision)
);
create index transfer_stock on public.branch_transfer_lines(product_id,revision,variant);
create table public.branch_transfer_events (
  transfer_id uuid references public.branch_transfers(id),
  version int not null,
  actor uuid not null,
  actor_label text not null,
  terminal text,
  action text not null,
  note text not null,
  details jsonb not null,
  happened_at timestamptz not null default clock_timestamp(),
  primary key(transfer_id,version)
);
alter table public.branch_transfers enable row level security;
alter table public.branch_transfer_lines enable row level security;
alter table public.branch_transfer_events enable row level security;
revoke all on public.branch_transfers,public.branch_transfer_lines,public.branch_transfer_events from public,anon,authenticated,service_role;
grant select on public.branch_transfers,public.branch_transfer_lines,public.branch_transfer_events to service_role;

-- Todos los saldos se derivan del último conteo y los remitos de esa revisión.
create function public.branch_availability(p_product text)
returns table(branch text, variant text, available bigint, reserved bigint, transit bigint, revision int)
language sql stable security invoker set search_path='' as $$
  with last_count as (
    select * from public.branch_stock_counts where product_id=p_product order by revision desc limit 1
  ), base as (
    select c.revision,b.key as branch,v.key as variant,v.value::int as qty
    from last_count c join public.products p on p.id=c.product_id,
      lateral jsonb_each(c.quantities) b, lateral jsonb_each_text(b.value) v
    where c.state='matched' and c.branch_ids=(select array_agg(id order by id) from public.store_branches)
      and c.baseline=jsonb_build_object('stock',p.stock,'stock_per_size',p.stock_per_size,'color_stock',p.color_stock,
        'sizes',p.sizes,'colors',p.colors,'updated_at',p.updated_at)
  ), moves as (
    select l.*,t.origin,t.destination,t.state from public.branch_transfer_lines l
    join public.branch_transfers t on t.id=l.transfer_id
    where l.product_id=p_product and t.state in ('reserved','sent','partial','received')
  )
  select b.branch,b.variant,b.qty+coalesce(sum(case when m.origin=b.branch then -m.qty
    when m.destination=b.branch then m.received else 0 end),0),
    sum(case when m.origin=b.branch and m.state='reserved' then m.qty else 0 end),
    sum(case when m.origin=b.branch and m.state in ('sent','partial') then m.qty-m.received else 0 end),
    b.revision
  from base b left join moves m on m.variant=b.variant and m.revision=b.revision
  group by b.branch,b.variant,b.revision,b.qty;
$$;

-- La marca cambia con cada recepción, incluso si se reciben y devuelven cantidades iguales.
create function public.branch_count_context(p_product text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'marker', coalesce((select sum(l.received) from public.branch_transfer_lines l where l.product_id=p_product),0),
    'blocked',exists(select 1 from public.branch_transfer_lines l join public.branch_transfers t on t.id=l.transfer_id
                     where l.product_id=p_product and t.state in ('reserved','sent','partial')),
    'balances',(select jsonb_object_agg(branch,values_by_variant)
                from (select branch,jsonb_object_agg(variant,available) values_by_variant
                      from public.branch_availability(p_product) group by branch) b)
  );
$$;

create function public.record_branch_recount(p_product text,p_revision integer,p_actor uuid,
  p_baseline jsonb,p_branches text[],p_quantities jsonb,p_state text,p_marker bigint)
returns integer language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.products where id=p_product for update;
  if p_marker is distinct from (select coalesce(sum(received),0) from public.branch_transfer_lines where product_id=p_product) then
    raise exception using errcode='P4003',message='Se recibió mercadería durante el conteo';
  end if;
  return public.record_branch_count(p_product,p_revision,p_actor,p_baseline,p_branches,p_quantities,p_state);
end $$;
revoke execute on function public.record_branch_count(text,integer,uuid,jsonb,text[],jsonb,text) from service_role;
revoke all on function public.branch_count_context(text),public.record_branch_recount(text,integer,uuid,jsonb,text[],jsonb,text,bigint) from public,anon,authenticated;
grant execute on function public.branch_count_context(text),public.record_branch_recount(text,integer,uuid,jsonb,text[],jsonb,text,bigint) to service_role;

create function public.guard_transfer_count() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.branch_transfer_lines l join public.branch_transfers t on t.id=l.transfer_id
    where l.product_id=new.product_id and t.state in ('reserved','sent','partial')) then
    raise exception using errcode='P4004', message='Hay un traslado abierto para este producto';
  end if;
  return new;
end $$;
create trigger guard_transfer_count before insert on public.branch_stock_counts
  for each row execute function public.guard_transfer_count();

create function public.move_between_branches(p_action text,p_id uuid,p_version int,p_actor uuid,
  p_label text,p_terminal text,p_branch text,p_origin text,p_destination text,p_reason text,p_note text,p_lines jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  t public.branch_transfers%rowtype;
  l public.branch_transfer_lines%rowtype;
  x jsonb; n int; amount int; next_state text; remaining int; detail jsonb := '[]';
begin
  if p_action in ('request','dispatch') then
    if p_origin is null or p_destination is null or p_origin=p_destination or
       coalesce(jsonb_array_length(p_lines),0) not between 1 and 100 then
      raise exception 'Revisá los locales y los artículos';
    end if;
    if p_branch is not null and (p_action='dispatch' or p_branch<>p_destination) then
      raise exception 'Operación no permitida en esta terminal';
    end if;
    insert into public.branch_transfers(id,origin,destination,reason,state)
      values(p_id,p_origin,p_destination,p_reason,'requested') returning * into t;
    for x in select value from jsonb_array_elements(p_lines) order by value->>'product' loop
      insert into public.branch_transfer_lines(transfer_id,product_id,variant,revision,label,qty)
        values(p_id,x->>'product',x->>'variant',(x->>'revision')::int,x->>'label',(x->>'qty')::int);
    end loop;
    next_state := case when p_action='dispatch' then 'sent' else 'requested' end;
  else
    select * into t from public.branch_transfers where id=p_id for update;
    if not found or t.version is distinct from p_version then raise exception 'El remito cambió. Actualizá la lista'; end if;
    if p_branch is not null and p_branch <> (case when p_action in ('receive','cancel') then t.destination else t.origin end) then
      raise exception 'Operación de otro local';
    end if;
    next_state:=case
      when p_action='accept' and t.state='requested' then 'reserved'
      when p_action='reject' and t.state='requested' then 'rejected'
      when p_action='cancel' and t.state in ('requested','reserved') then 'cancelled'
      when p_action='send' and t.state='reserved' then 'sent'
      when p_action='receive' and t.state in ('sent','partial') then 'received'
    end;
    if next_state is null then raise exception 'El estado no permite esta operación'; end if;
    t.version:=t.version+1;
  end if;

  -- El mismo bloqueo que utiliza el conteo evita reservas simultáneas del último artículo.
  perform p.id from public.products p join public.branch_transfer_lines d on d.product_id=p.id
    where d.transfer_id=t.id order by p.id for update of p;
  if p_action in ('dispatch','request','accept','send') then
    for l in select * from public.branch_transfer_lines where transfer_id=t.id loop
      select a.available into n from public.branch_availability(l.product_id) a
        where a.branch=t.origin and a.variant=l.variant and a.revision=l.revision;
      if not found or n < (case when p_action='send' then 0 else l.qty end) then
        raise exception 'Stock insuficiente o conteo desactualizado';
      end if;
    end loop;
  end if;
  if p_action='receive' then
    amount:=0;
    for x in select value from jsonb_array_elements(p_lines) loop
      n:=(x->>'qty')::int;
      update public.branch_transfer_lines set received=received+n
        where transfer_id=t.id and product_id=x->>'product' and variant=x->>'variant'
          and n>0 and n<=qty-received;
      if not found then raise exception 'La cantidad supera lo pendiente o no corresponde al remito'; end if;
      amount:=amount+n;
    end loop;
    if amount=0 then raise exception 'Ingresá las unidades que llegaron'; end if;
    select sum(qty-received) into remaining from public.branch_transfer_lines where transfer_id=t.id;
    if remaining>0 then next_state:='partial'; end if;
    detail:=p_lines;
  end if;
  if next_state in ('partial','rejected','cancelled') and coalesce(trim(p_note),'')='' then
    raise exception 'Indicá el motivo o la diferencia';
  end if;
  update public.branch_transfers set state=next_state,version=t.version,changed_at=clock_timestamp() where id=t.id;
  insert into public.branch_transfer_events(transfer_id,version,actor,actor_label,terminal,action,note,details)
    values(t.id,t.version,p_actor,p_label,p_terminal,p_action,coalesce(p_note,''),detail);
  return t.number;
end $$;
revoke all on function public.guard_transfer_count(),public.branch_availability(text),
  public.move_between_branches(text,uuid,int,uuid,text,text,text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.branch_availability(text),
  public.move_between_branches(text,uuid,int,uuid,text,text,text,text,text,text,text,jsonb) to service_role;
commit;
