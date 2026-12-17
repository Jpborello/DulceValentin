begin;
-- Solo Principal está habilitado por defecto. No activar otras cajas en producción
-- hasta conciliar el inventario por local e integrar las reservas web.
alter table public.store_branches add column pos_enabled boolean not null default false;
update public.store_branches set pos_enabled=true where id='principal';
alter table public.orders add column pos_branch text references public.store_branches(id),
  add column pos_terminal text, add column pos_floor text;
alter table public.seller_sales add column pos_branch text references public.store_branches(id),
  add column pos_commission numeric;
create index orders_by_branch on public.orders(pos_branch,status,paid_at) where channel='local';
create index sales_by_branch on public.seller_sales(pos_branch,sale_date);
-- Las rutas del servidor verifican la sesión antes de utilizar el rol de servicio.
revoke all on public.pos_shifts,public.pos_cashiers,public.pos_config from public,anon,authenticated;
grant select,insert,update,delete on public.pos_shifts,public.pos_cashiers,public.pos_config to service_role;
alter table public.pos_shifts add column closed_by uuid;
create unique index one_open_shift on public.pos_shifts(register_id) where status='open';

create table public.staff_placements (
  id uuid primary key default gen_random_uuid(),
  person uuid not null references public.staff(id),
  branch text not null references public.store_branches(id),
  floor_name text,
  starts date not null,
  ends date,
  pct numeric(5,2) check(pct between 0 and 100),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  cancelled_at timestamptz,
  cancelled_by uuid,
  check(ends is null or ends>=starts)
);
create index placements_by_person on public.staff_placements(person,starts desc) where cancelled_at is null;
alter table public.staff_placements enable row level security;
revoke all on public.staff_placements from public, anon, authenticated, service_role;
grant select on public.staff_placements to service_role;

-- Una asignación permanente sigue vigente al finalizar una suplencia.
create function public.assign_branch(person_id uuid, actor uuid, destination text, floor_label text,
  first_day date,last_day date,percent numeric, cancellation uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  perform id from public.staff where id=person_id and active and role in ('vendedora','cajera') for update;
  if not found then raise exception 'Personal no habilitado'; end if;
  if cancellation is not null then
    update public.staff_placements set cancelled_at=now(),cancelled_by=actor
      where person=person_id and id=cancellation and cancelled_at is null and (ends is null or ends>=today)
      returning id into result;
    if not found then raise exception 'Asignación no vigente'; end if;
    return result;
  end if;
  if first_day is null or first_day<today or last_day<first_day or percent not between 0 and 100 then
    raise exception 'Revisá las fechas y el porcentaje';
  end if;
  perform id from public.store_branches where id=destination and (floor_label is null or floor_label=any(floors));
  if not found then raise exception 'Local o planta inválidos'; end if;
  if exists(select 1 from public.staff_placements where person=person_id and cancelled_at is null and
    ((last_day is null and ends is null and starts=first_day) or
     (last_day is not null and ends is not null and starts<=last_day and ends>=first_day))) then
    raise exception 'Ya hay una asignación para esas fechas';
  end if;
  insert into public.staff_placements(person,branch,floor_name,starts,ends,pct,created_by)
    values(person_id,destination,floor_label,first_day,last_day,percent,actor) returning id into result;
  return result;
end $$;

create function public.branch_roster(work_day date)
returns table(person uuid,branch text,branch_name text,register_id text,enabled boolean,
  floor_name text,assigned boolean,pct numeric)
language sql stable security invoker set search_path='' as $$
  select s.id,b.id,b.name,b.register_id,b.pos_enabled,coalesce(temp.floor_name,
    case when temp.id is null then home.floor_name end),
    (temp.id is not null or home.id is not null),
    coalesce(temp.pct,home.pct,rate.pct,s.commission_pct,0)
  from public.staff s
  left join lateral (select * from public.staff_placements where person=s.id and cancelled_at is null
    and starts<=work_day and ends is null order by starts desc limit 1) home on true
  left join lateral (select * from public.staff_placements where person=s.id and cancelled_at is null
    and work_day between starts and ends order by starts desc limit 1) temp on true
  left join lateral (select r.pct from public.seller_commission_rates r where r.seller_id=s.id
    and r.effective_date<=work_day order by r.effective_date desc limit 1) rate on true
  join public.store_branches b on b.id=coalesce(temp.branch,home.branch,'principal')
  where s.active;
$$;
revoke all on function public.assign_branch(uuid,uuid,text,text,date,date,numeric,uuid),
  public.branch_roster(date) from public,anon,authenticated;
grant execute on function public.assign_branch(uuid,uuid,text,text,date,date,numeric,uuid),
  public.branch_roster(date) to service_role;

-- Mantiene la atomicidad del POS y valida todos los tickets contra la caja.
-- Conservar pos_commit para la caja publicada durante la transición.
create or replace function public.pos_commit_branch(
  tickets jsonb default '[]', new_sale jsonb default null,
  sync_loose boolean default false, cancel_id text default null, register_key text default null,
  branch_key text default 'principal', terminal_key text default null, floor_key text default null
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  cashier uuid; store public.store_branches%rowtype; placement record; work_day date;
  r public.orders%rowtype; t jsonb; paid numeric; method text; shift_key text;
  batch_id uuid := gen_random_uuid(); movements jsonb := '[]';
begin
  -- El servidor tiene solo lectura sobre las licencias. FOR SHARE exigiría UPDATE.
  select * into store from public.store_branches where id=branch_key and pos_enabled;
  if not found or (register_key is not null and register_key<>store.register_id) then
    raise exception using errcode='P4005',message='Caja no habilitada para este local';
  end if;
  if cancel_id is not null then
    update public.orders set status='cancelado'
      where id=cancel_id and coalesce(pos_branch,'principal')=branch_key and channel='local' and status='pendiente_cobro' returning * into r;
    if not found then raise exception using errcode='P4002', message='Ticket no pendiente'; end if;
    perform public.pos_stock_lines(r.items::jsonb,true);
    return;
  end if;

  if jsonb_array_length(tickets)>0 or new_sale->>'status'='cobrado' then
    register_key:=store.register_id;
    select id into shift_key from public.pos_shifts where register_id=register_key and status='open' for update;
    if shift_key is null and branch_key<>'principal' then
      raise exception using errcode='P4005',message='Abrí el turno antes de cobrar';
    end if;
  end if;

  for cashier in select distinct (entry->>'cashier')::uuid from jsonb_array_elements(tickets) entry
    where entry->>'cashier' is not null loop
    perform 1 from public.staff where id=cashier for share;
    if not exists(select 1 from public.branch_roster((now() at time zone 'America/Argentina/Buenos_Aires')::date) a
      join public.staff s on s.id=a.person where a.person=cashier and a.branch=branch_key and s.role in ('admin','cajera')) then
      raise exception using errcode='P4005',message='La cajera no está habilitada en esta sucursal';
    end if;
  end loop;
  for t in select value from jsonb_array_elements(tickets) order by value->>'id' loop
    if t->>'offline'='true' and shift_key is not null and exists(
      select 1 from public.pos_shifts where id=shift_key and opened_at>(t->>'paidAt')::timestamptz
    ) then
      raise exception using errcode='P4005',message='Cobro anterior a la apertura. Revisá el turno original antes de sincronizar.';
    end if;
    select * into r from public.orders where id=t->>'id' for update;
    if not found or coalesce(r.pos_branch,'principal')<>branch_key or (r.channel='local' and r.status='pendiente_cobro'
        or r.channel='preventa_seccion' and r.status='pendiente_caja') is not true
        or r.total_amount is distinct from (t->>'gross')::numeric then
      raise exception using errcode='P4002', message='Ticket modificado';
    end if;
    if r.channel='preventa_seccion' then perform public.pos_stock_lines(r.items::jsonb,false); end if;
    update public.orders set status='cobrado', channel='local', pos_branch=branch_key,
      payment_method=t->>'method', paid_at=(t->>'paidAt')::timestamptz,
      cashier_id=(t->>'cashier')::uuid, cash_received=(t->>'cash')::numeric,
      total_amount=(t->>'net')::numeric,
      discount_applied=coalesce(r.discount_applied,0)+r.total_amount-(t->>'net')::numeric,
      commission_amount=round((t->>'net')::numeric*coalesce(r.commission_pct,0)/100,2)
      where id=r.id returning * into r;
    movements := movements || jsonb_build_array(r.id);
  end loop;

  if new_sale is not null then
    r := jsonb_populate_record(null::public.orders,new_sale);
    if r.seller_id is not null then
      perform 1 from public.staff where id=r.seller_id for share;
      work_day:=(coalesce(r.created_at,now()) at time zone 'America/Argentina/Buenos_Aires')::date;
      select * into placement from public.branch_roster(work_day) where person=r.seller_id;
      if not found or placement.branch<>branch_key or
         (floor_key is not null and placement.floor_name is not null and floor_key<>placement.floor_name) then
        raise exception using errcode='P4005',message='La persona no está asignada a este local o planta';
      end if;
      r.commission_pct:=placement.pct;
      if r.status='cobrado' then r.commission_amount:=round(r.total_amount*placement.pct/100,2); end if;
    end if;
    insert into public.orders(pos_branch,pos_terminal,pos_floor,id,channel,status,created_at,client_name,client_phone,client_dni,
      client_locality,delivery_method,customer_notes,items,total_amount,is_wholesale,discount_applied,
      stock_issue,seller_id,commission_pct,commission_amount,paid_at,payment_method,cash_received,cashier_id)
    values(branch_key,terminal_key,floor_key,r.id,r.channel,r.status,r.created_at,r.client_name,r.client_phone,r.client_dni,
      r.client_locality,r.delivery_method,r.customer_notes,r.items,r.total_amount,r.is_wholesale,r.discount_applied,
      r.stock_issue,r.seller_id,r.commission_pct,coalesce(r.commission_amount,0),r.paid_at,r.payment_method,r.cash_received,r.cashier_id);
    perform public.pos_stock_lines(r.items::jsonb,false);
    if sync_loose and r.status='cobrado' then movements := movements || jsonb_build_array(r.id); end if;
  end if;

  insert into public.seller_sales(pos_branch,pos_commission,pos_order_id,client_ref,seller_id,sale_date,amount,payment_method,note,created_by)
    select o.pos_branch,o.commission_amount,o.id,gen_random_uuid(),o.seller_id,(o.paid_at at time zone 'America/Argentina/Buenos_Aires')::date,
      o.total_amount,o.payment_method,'Venta mostrador #'||o.id||coalesce(' ('||o.client_name||')',''),o.cashier_id
    from public.orders o join jsonb_array_elements_text(movements) m on m.value=o.id
    where o.seller_id is not null and o.total_amount>0;

  if shift_key is not null then
    select coalesce(sum((x->>'net')::numeric),0) into paid from jsonb_array_elements(tickets) x;
    paid := paid + coalesce((new_sale->>'total_amount')::numeric,0);
    method := coalesce(new_sale->>'payment_method',tickets#>>'{0,method}');
    update public.pos_shifts set
      sales_cash=sales_cash+case when method='efectivo' then paid else 0 end,
      sales_transfer=sales_transfer+case when method='transferencia' then paid else 0 end,
      sales_card=sales_card+case when method='tarjeta' then paid else 0 end,
      sales_other=sales_other+case when method='otro' then paid else 0 end,
      sales_total=sales_total+paid, sales_count=sales_count+1,
      expected_cash=initial_cash+sales_cash+cash_in_total-withdrawals_total+
        case when method='efectivo' then paid else 0 end
      where status='open' and id=shift_key;
    if shift_key is not null then
      update public.orders set pos_shift_id=shift_key, pos_charge_id=batch_id
      where id in (select value->>'id' from jsonb_array_elements(tickets)) or id=new_sale->>'id';
    end if;
  end if;
end $$;


revoke all on function public.pos_commit_branch(jsonb,jsonb,boolean,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.pos_commit_branch(jsonb,jsonb,boolean,text,text,text,text,text) to service_role;
commit;
