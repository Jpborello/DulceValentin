begin;
alter table public.orders add column if not exists pos_shift_id text, add column if not exists pos_charge_id uuid;
alter table public.seller_sales add column if not exists pos_order_id text;
create unique index if not exists seller_sales_pos_order on public.seller_sales(pos_order_id);
alter table public.seller_sales drop constraint if exists seller_sales_payment_method_check;
alter table public.seller_sales add constraint seller_sales_payment_method_check
  check (payment_method in ('efectivo','transferencia','tarjeta','otro'));

-- Sólo el servidor arma las líneas y calcula los precios. El stock se valida
-- otra vez bajo bloqueo y se modifica en la misma transacción que el pedido.
create or replace function public.pos_stock_lines(lines jsonb, restoring boolean)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  item jsonb; prod jsonb; sku text; sz text; col text; qty integer; variant jsonb; colors jsonb; available integer;
begin
  if jsonb_array_length(lines) is null or jsonb_array_length(lines)=0 then
    raise exception 'Sin productos';
  end if;
  for item in select value from jsonb_array_elements(lines) order by coalesce(value#>>'{product,id}',value->>'id') loop
    prod := coalesce(item->'product',item);
    sku := coalesce(prod->>'id',item->>'productId');
    sz := nullif(coalesce(item->>'size',prod->>'selectedSize'),'');
    col := nullif(coalesce(item->>'color',prod->>'selectedColor'),'');
    qty := (item->>'quantity')::integer;
    select stock_per_size->sz,color_stock into variant,colors from public.products where id=sku for update;
    if not found or qty is null or qty < 1 then raise exception 'Producto o cantidad inválida'; end if;
    if sz is not null then colors := variant->'color_stock'; end if;
    available := case when jsonb_typeof(variant)='number' then variant::text::int
      else coalesce(variant->>'stock',variant->>'quantity')::int end;
    if not restoring and (available < qty or (colors->>col)::int < qty) then
      raise exception using errcode='P4001', message='Stock insuficiente en variante';
    end if;
    if restoring then
      perform public.restore_variant_stock(sku,sz,col,qty);
    elsif public.decrement_variant_stock(sku,sz,col,qty) is not true then
      raise exception using errcode='P4001', message='Stock insuficiente';
    end if;
  end loop;
end $$;

create or replace function public.pos_commit(
  tickets jsonb default '[]', new_sale jsonb default null,
  sync_loose boolean default false, cancel_id text default null, register_key text default null
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  r public.orders%rowtype; t jsonb; paid numeric; method text; shift_key text;
  batch_id uuid := gen_random_uuid(); movements jsonb := '[]';
begin
  if cancel_id is not null then
    update public.orders set status='cancelado'
      where id=cancel_id and channel='local' and status='pendiente_cobro' returning * into r;
    if not found then raise exception using errcode='P4002', message='Ticket no pendiente'; end if;
    perform public.pos_stock_lines(r.items::jsonb,true);
    return;
  end if;

  for t in select value from jsonb_array_elements(tickets) order by value->>'id' loop
    select * into r from public.orders where id=t->>'id' for update;
    if not found or (r.channel='local' and r.status='pendiente_cobro'
        or r.channel='preventa_seccion' and r.status='pendiente_caja') is not true
        or r.total_amount is distinct from (t->>'gross')::numeric then
      raise exception using errcode='P4002', message='Ticket modificado';
    end if;
    if r.channel='preventa_seccion' then perform public.pos_stock_lines(r.items::jsonb,false); end if;
    update public.orders set status='cobrado', channel='local',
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
    insert into public.orders(id,channel,status,created_at,client_name,client_phone,client_dni,
      client_locality,delivery_method,customer_notes,items,total_amount,is_wholesale,discount_applied,
      stock_issue,seller_id,commission_pct,commission_amount,paid_at,payment_method,cash_received,cashier_id)
    values(r.id,r.channel,r.status,r.created_at,r.client_name,r.client_phone,r.client_dni,
      r.client_locality,r.delivery_method,r.customer_notes,r.items,r.total_amount,r.is_wholesale,r.discount_applied,
      r.stock_issue,r.seller_id,r.commission_pct,coalesce(r.commission_amount,0),r.paid_at,r.payment_method,r.cash_received,r.cashier_id);
    perform public.pos_stock_lines(r.items::jsonb,false);
    if sync_loose and r.status='cobrado' then movements := movements || jsonb_build_array(r.id); end if;
  end if;

  insert into public.seller_sales(pos_order_id,client_ref,seller_id,sale_date,amount,payment_method,note,created_by)
    select o.id,gen_random_uuid(),o.seller_id,(o.paid_at at time zone 'America/Argentina/Buenos_Aires')::date,
      o.total_amount,o.payment_method,'Venta mostrador #'||o.id||coalesce(' ('||o.client_name||')',''),o.cashier_id
    from public.orders o join jsonb_array_elements_text(movements) m on m.value=o.id
    where o.seller_id is not null and o.total_amount>0;

  if register_key is not null then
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
      where status='open' and id=(select id from public.pos_shifts where register_id=register_key
        and status='open' order by opened_at desc limit 1 for update) returning id into shift_key;
    if shift_key is not null then
      update public.orders set pos_shift_id=shift_key, pos_charge_id=batch_id
      where id in (select value->>'id' from jsonb_array_elements(tickets)) or id=new_sale->>'id';
    end if;
  end if;
end $$;

-- Una anulación administrativa no reescribe cierres históricos.
create or replace function public.pos_void_local(order_key text)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  r public.orders%rowtype; active_id text; last_ticket boolean;
begin
  select * into r from public.orders where id=order_key and channel='local'
    and status in ('pendiente_cobro','cobrado') for update;
  if not found then raise exception using errcode='P4002', message='Ticket no anulable'; end if;
  update public.orders set status='cancelado' where id=r.id;
  perform public.pos_stock_lines(r.items::jsonb,true);
  if r.status='cobrado' then
    update public.seller_sales set voided_at=now(),void_reason='Anulación POS #'||r.id
      where pos_order_id=r.id and voided_at is null;
    select id into active_id from public.pos_shifts where id=r.pos_shift_id and status='open' for update;
    if found then
      select not exists(select 1 from public.orders where pos_charge_id=r.pos_charge_id
        and status='cobrado') into last_ticket;
      update public.pos_shifts set
        sales_cash=sales_cash-case when r.payment_method='efectivo' then r.total_amount else 0 end,
        sales_transfer=sales_transfer-case when r.payment_method='transferencia' then r.total_amount else 0 end,
        sales_card=sales_card-case when r.payment_method='tarjeta' then r.total_amount else 0 end,
        sales_other=sales_other-case when r.payment_method='otro' then r.total_amount else 0 end,
        sales_total=sales_total-r.total_amount, sales_count=sales_count-last_ticket::int,
        expected_cash=expected_cash-case when r.payment_method='efectivo' then r.total_amount else 0 end
        where id=active_id;
    end if;
  end if;
end $$;
revoke all on function public.pos_void_local(text) from public,anon,authenticated;
grant execute on function public.pos_void_local(text) to service_role;

revoke all on function public.pos_stock_lines(jsonb,boolean), public.pos_commit(jsonb,jsonb,boolean,text,text) from public,anon,authenticated;
grant execute on function public.pos_stock_lines(jsonb,boolean), public.pos_commit(jsonb,jsonb,boolean,text,text) to service_role;
commit;
