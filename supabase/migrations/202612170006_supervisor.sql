begin;
-- Evita descargar fotos y datos del cliente al consultar el detalle de variantes.
create view public.supervisor_local_sales with (security_invoker=true) as
select o.id,o.pos_branch,o.pos_floor,o.seller_id,o.total_amount,o.commission_amount,
       o.payment_method,o.paid_at,
       coalesce((select sum(case when line->>'quantity' ~ '^[0-9]{1,9}$'
          then (line->>'quantity')::integer else 0 end)
         from jsonb_array_elements(case when jsonb_typeof(o.items::jsonb)='array'
          then o.items::jsonb else '[]'::jsonb end) as line),0) as units
from public.orders o where o.channel='local' and o.status='cobrado';
revoke all on public.supervisor_local_sales from public,anon,authenticated;
grant select on public.supervisor_local_sales to service_role;
commit;
