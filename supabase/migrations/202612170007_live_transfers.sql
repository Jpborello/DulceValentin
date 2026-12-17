begin;
set local lock_timeout='2s';
-- No convertir saldos de prueba en movimientos reales.
lock table public.branch_stock_counts, public.branch_transfers in share row exclusive mode;
do $$ begin
 if exists(select from public.branch_stock_counts) or exists(select from public.branch_transfers)
 then raise exception 'Hay datos de prueba. Conciliar antes de instalar.'; end if;
end $$;

-- Principal y web usan products. Para los demás locales rige el conteo más los remitos.
create function public.transfer_quantity(p public.products, k text)
returns int language sql stable set search_path='' as $$
 with keys as (select k::jsonb->>0 sz,k::jsonb->>1 col),
 v as (select *,p.stock_per_size->sz part from keys)
 select case when sz is null then coalesce((p.color_stock->>col)::int,p.stock)
   when jsonb_typeof(part)='number' then part::text::int
   else coalesce(part->'color_stock'->>col,part->>'stock',part->>'quantity')::int end from v;
$$;
revoke all on function public.transfer_quantity(public.products,text) from public,anon,authenticated;
grant execute on function public.transfer_quantity(public.products,text) to service_role;

create or replace function public.branch_availability(p_product text)
returns table(branch text, variant text, available bigint, reserved bigint, transit bigint, revision int)
language sql stable security invoker set search_path='' as $$
 with last_count as (
   select * from public.branch_stock_counts where product_id=p_product order by revision desc limit 1
 ), base as (
   select c.revision,b.key as branch,v.key as variant,
     case when b.key='principal' then public.transfer_quantity(p,v.key) else v.value::int end qty
   from last_count c join public.products p on p.id=c.product_id,
     lateral jsonb_each(c.quantities) b,lateral jsonb_each_text(b.value) v
   where c.state='matched' and c.branch_ids=(select array_agg(id order by id) from public.store_branches)
     and c.baseline->'sizes' is not distinct from coalesce(to_jsonb(p.sizes),'null'::jsonb)
     and c.baseline->'colors' is not distinct from coalesce(to_jsonb(p.colors),'null'::jsonb)
 ), moves as (
   select l.*,t.origin,t.destination,t.state from public.branch_transfer_lines l
   join public.branch_transfers t on t.id=l.transfer_id
   where l.product_id=p_product and t.state in ('reserved','sent','partial','received')
 )
 select b.branch,b.variant,b.qty+sum(case when b.branch='principal' then 0
   when m.origin=b.branch then -m.qty when m.destination=b.branch then m.received else 0 end),
   sum(case when m.origin=b.branch and m.state='reserved' then m.qty else 0 end),
   sum(case when m.origin=b.branch and m.state in ('sent','partial') then m.qty-m.received else 0 end),b.revision
 from base b left join moves m on m.variant=b.variant and m.revision=b.revision
 where b.qty is not null group by b.branch,b.variant,b.revision,b.qty;
$$;

-- El evento se inserta en la misma transacción, con productos bloqueados en orden.
create function public.apply_transfer_event() returns trigger
language plpgsql security definer set search_path=''
-- Evitar que un traslado se contabilice como compra nueva o corrección de ingreso.
as $$
declare t public.branch_transfers; p public.products; l record; delta int; sz text; col text;
 previous_edit text := coalesce(current_setting('dv.allow_loaded_edit',true),'off');
 part jsonb; m jsonb; color_map jsonb; field text; amount int; old_qty int;
begin
 select * into strict t from public.branch_transfers where id=new.transfer_id;
 if not ((t.origin='principal' and new.action in ('dispatch','accept')) or
         (t.origin='principal' and new.action='cancel' and exists(
            select from public.branch_transfer_events where transfer_id=t.id and action='accept')) or
         (t.destination='principal' and new.action='receive')) then return new; end if;
 for l in
   select product_id,variant,qty from public.branch_transfer_lines where transfer_id=t.id and new.action<>'receive'
   union all
   select x->>'product',x->>'variant',(x->>'qty')::int from jsonb_array_elements(new.details) x where new.action='receive'
 loop
   delta:=case when new.action in ('dispatch','accept') then -l.qty else l.qty end;
   sz:=l.variant::jsonb->>0; col:=l.variant::jsonb->>1;
   select * into strict p from public.products where id=l.product_id for update;
   old_qty:=public.transfer_quantity(p,l.variant);
   if old_qty is null or old_qty+delta<0 or p.stock+delta<0 then raise exception 'Saldo insuficiente o variante modificada'; end if;
   m:=p.stock_per_size; color_map:=p.color_stock;
   if sz is not null then
     part:=m->sz;
     if jsonb_typeof(part)='number' then
       m:=jsonb_set(m,array[sz],to_jsonb(old_qty+delta));
     else
       field:=case when part->>'stock' is null then 'quantity' else 'stock' end;
       amount:=(part->>field)::int+delta;
       if amount is null or amount<0 then raise exception 'Saldo insuficiente en talle'; end if;
       m:=jsonb_set(m,array[sz,field],to_jsonb(amount));
       if col is not null and part->'color_stock' ? col then
         m:=jsonb_set(m,array[sz,'color_stock',col],to_jsonb(old_qty+delta));
       end if;
     end if;
   elsif col is not null and color_map ? col then
     color_map:=jsonb_set(color_map,array[col],to_jsonb(old_qty+delta));
   end if;
   perform set_config('dv.allow_loaded_edit','on',true);
   update public.products set stock=stock+delta,stock_per_size=m,color_stock=color_map,updated_at=clock_timestamp() where id=l.product_id;
   perform set_config('dv.allow_loaded_edit',previous_edit,true);
   insert into public.stock_movements(product_id,stock_before,stock_after,sales_before,sales_after,
     loaded_before,loaded_after,kind,note,actor)
   values(p.id,p.stock,p.stock+delta,p.sales_count,p.sales_count,p.stock_loaded,p.stock_loaded,
     'traslado','TR-'||t.number||' · '||new.action||' · '||l.variant,new.actor);
 end loop;
 return new;
end $$;
revoke all on function public.apply_transfer_event() from public,anon,authenticated;
create trigger transfer_sale_stock after insert on public.branch_transfer_events
 for each row execute function public.apply_transfer_event();

-- Las versiones anteriores de la aplicación no deben generar movimientos reales sin aviso.
alter function public.move_between_branches(text,uuid,int,uuid,text,text,text,text,text,text,text,jsonb)
 rename to move_live_stock;
alter function public.record_branch_recount(text,integer,uuid,jsonb,text[],jsonb,text,bigint) rename to record_shared_recount;

-- Anulación completa con verificación del local y trazabilidad.
create table public.local_void_log(
 order_id text primary key, branch text not null, actor uuid not null, reason text not null,
 created_at timestamptz not null default now()
);
alter table public.local_void_log enable row level security;
revoke all on public.local_void_log from public,anon,authenticated,service_role;
grant select on public.local_void_log to service_role;
create function public.void_branch_sale(ticket text,store text,operator_id uuid,reason_text text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.staff where auth_user_id=operator_id and active and role='admin')
 or nullif(trim(reason_text),'') is null then raise exception 'Falta autorización o motivo'; end if;
 perform 1 from public.orders where id=ticket and coalesce(pos_branch,'principal')=store and channel='local' for update;
 if not found then raise exception using errcode='P4002',message='Ticket de otro local'; end if;
 perform public.pos_void_local(ticket);
 insert into public.local_void_log(order_id,branch,actor,reason) values(ticket,store,operator_id,left(trim(reason_text),300));
end $$;
revoke all on function public.void_branch_sale(text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.void_branch_sale(text,text,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
