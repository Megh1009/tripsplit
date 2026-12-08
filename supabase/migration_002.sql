-- TripSplit migration 002: payment profiles and additional expense split modes.
alter table public.members add column if not exists payment_qr_url text;
alter table public.members add column if not exists upi_id text;

alter table public.expenses drop constraint if exists expenses_split_type_check;
alter table public.expenses add constraint expenses_split_type_check check(split_type in ('equal','exact','percent','shares'));

-- The application computes all share amounts with deterministic integer arithmetic.
-- This RPC validates the split type and writes the expense + shares atomically.
create or replace function public.save_expense(
 p_expense_id uuid, p_trip_id uuid, p_title text, p_amount_minor bigint, p_category text, p_expense_at timestamptz,
 p_paid_by uuid, p_split_type text, p_is_fixed_cost boolean, p_created_by uuid, p_expected_version integer, p_shares jsonb
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid; v_old integer; v_sum bigint; v_actor_role text;
begin
 if p_amount_minor < 0 then raise exception 'Amount cannot be negative'; end if;
 if p_split_type not in ('equal','exact','percent','shares') then raise exception 'Invalid split type'; end if;
 select role into v_actor_role from members where id=p_created_by and trip_id=p_trip_id and is_active;
 if v_actor_role is null then raise exception 'Active trip member required'; end if;
 if (select status from trips where id=p_trip_id)='closed' then raise exception 'Trip is closed'; end if;
 if p_expense_id is null then
   insert into expenses(trip_id,title,amount_minor,category,expense_at,paid_by,split_type,is_fixed_cost,created_by)
   values(p_trip_id,p_title,p_amount_minor,p_category,p_expense_at,p_paid_by,p_split_type,p_is_fixed_cost,p_created_by) returning id into v_id;
 else
   select version into v_old from expenses where id=p_expense_id and trip_id=p_trip_id for update;
   if v_old is null then raise exception 'Expense not found'; end if;
   if v_old <> p_expected_version then raise exception 'This expense was updated by someone else'; end if;
   if v_actor_role<>'admin' and (select created_by from expenses where id=p_expense_id)<>p_created_by then raise exception 'Members can edit their own expenses'; end if;
   update expenses set title=p_title,amount_minor=p_amount_minor,category=p_category,expense_at=p_expense_at,paid_by=p_paid_by,split_type=p_split_type,is_fixed_cost=p_is_fixed_cost,updated_at=now(),version=version+1 where id=p_expense_id returning id into v_id;
   delete from expense_shares where expense_id=v_id;
 end if;
 select coalesce(sum((x.value->>'share_minor')::bigint),0) into v_sum from jsonb_array_elements(p_shares) x(value);
 if v_sum<>p_amount_minor then raise exception 'Shares must add up to the expense total'; end if;
 if exists(select 1 from jsonb_array_elements(p_shares) x(value) join members m on m.id=(x.value->>'member_id')::uuid where m.trip_id<>p_trip_id) then raise exception 'Share member belongs to a different trip'; end if;
 if exists(select 1 from jsonb_array_elements(p_shares) x(value) join members m on m.id=(x.value->>'member_id')::uuid where m.trip_id=p_trip_id and (((m.joined_at>p_expense_at or (m.left_at is not null and p_expense_at>=m.left_at)) and not coalesce((x.value->>'force_included')::boolean,false)) or (coalesce((x.value->>'force_included')::boolean,false) and v_actor_role<>'admin'))) then raise exception 'Ineligible members require an admin force include'; end if;
 insert into expense_shares(expense_id,member_id,share_minor,force_included)
 select v_id,(value->>'member_id')::uuid,(value->>'share_minor')::bigint,coalesce((value->>'force_included')::boolean,false) from jsonb_array_elements(p_shares);
 insert into activity_log(trip_id,actor_id,action,subject) values(p_trip_id,p_created_by,case when p_expense_id is null then 'added' else 'updated' end,p_title);
 return v_id;
end $$;
grant execute on function public.save_expense(uuid,uuid,text,bigint,text,timestamptz,uuid,text,boolean,uuid,integer,jsonb) to anon,authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('payment-qr','payment-qr',true,2097152,array['image/png','image/jpeg','image/webp'])
on conflict(id) do update set public=true,file_size_limit=2097152,allowed_mime_types=array['image/png','image/jpeg','image/webp'];

drop policy if exists payment_qr_public_read on storage.objects;
drop policy if exists payment_qr_anon_insert on storage.objects;
drop policy if exists payment_qr_anon_update on storage.objects;
drop policy if exists payment_qr_anon_delete on storage.objects;
create policy payment_qr_public_read on storage.objects for select to public using(bucket_id='payment-qr');
create policy payment_qr_anon_insert on storage.objects for insert to anon with check(bucket_id='payment-qr');
create policy payment_qr_anon_update on storage.objects for update to anon using(bucket_id='payment-qr') with check(bucket_id='payment-qr');
create policy payment_qr_anon_delete on storage.objects for delete to anon using(bucket_id='payment-qr');
