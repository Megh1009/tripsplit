-- Trip cancellation, restoration, and permanent deletion.
alter table public.trips drop constraint if exists trips_status_check;
alter table public.trips add constraint trips_status_check check (status in ('active', 'closed', 'cancelled'));

create or replace function public.delete_trip(p_trip_id uuid, p_admin_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.members
    where id = p_admin_id and trip_id = p_trip_id and role = 'admin'
  ) then
    raise exception 'Trip administrator required';
  end if;
  if not exists (select 1 from public.trips where id = p_trip_id and status = 'cancelled') then
    raise exception 'Only cancelled trips can be permanently deleted';
  end if;
  delete from public.expense_shares where expense_id in (select id from public.expenses where trip_id=p_trip_id);
  delete from public.expenses where trip_id=p_trip_id;
  delete from public.legs where trip_id=p_trip_id;
  delete from public.stops where trip_id=p_trip_id;
  delete from public.settlements where trip_id=p_trip_id;
  delete from public.activity_log where trip_id=p_trip_id;
  delete from public.members where trip_id=p_trip_id;
  delete from public.trips where id = p_trip_id;
end;
$$;

grant execute on function public.delete_trip(uuid, uuid) to anon, authenticated;

-- Reorder through temporary negative positions so uniqueness is preserved during shifts/swaps.
create or replace function public.reorder_stops(p_trip_id uuid, p_stop_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare i integer; v_id uuid; v_old jsonb; v_new_stop uuid; v_inherited_mode text;
begin
  select coalesce(jsonb_object_agg(from_stop_id::text||':'||to_stop_id::text,mode),'{}'::jsonb)
    into v_old from legs where trip_id=p_trip_id;
  if cardinality(p_stop_ids)<>(select count(*) from stops where trip_id=p_trip_id)
     or cardinality(p_stop_ids)<>(select count(distinct x) from unnest(p_stop_ids) x)
     or exists(select 1 from unnest(p_stop_ids) x left join stops s on s.id=x and s.trip_id=p_trip_id where s.id is null)
  then raise exception 'Stop list is incomplete'; end if;
  select s.id into v_new_stop from stops s where s.trip_id=p_trip_id
    and not exists(select 1 from legs l where l.trip_id=p_trip_id and (l.from_stop_id=s.id or l.to_stop_id=s.id))
    limit 1;
  delete from legs where trip_id=p_trip_id;
  update stops set position=-position-0.5 where trip_id=p_trip_id;
  for i in 1..cardinality(p_stop_ids) loop
    update stops set position=i*100 where id=p_stop_ids[i] and trip_id=p_trip_id;
  end loop;
  for i in 1..cardinality(p_stop_ids)-1 loop
    v_id:=gen_random_uuid();
    v_inherited_mode:=null;
    if v_new_stop is not null and p_stop_ids[i]=v_new_stop and i>1 and i<cardinality(p_stop_ids) then
      v_inherited_mode:=v_old->>(p_stop_ids[i-1]::text||':'||p_stop_ids[i+1]::text);
    elsif v_new_stop is not null and p_stop_ids[i+1]=v_new_stop and i+1<cardinality(p_stop_ids) then
      v_inherited_mode:=v_old->>(p_stop_ids[i]::text||':'||p_stop_ids[i+2]::text);
    end if;
    insert into legs(id,trip_id,from_stop_id,to_stop_id,mode)
    values(v_id,p_trip_id,p_stop_ids[i],p_stop_ids[i+1],coalesce(v_old->>(p_stop_ids[i]::text||':'||p_stop_ids[i+1]::text),v_inherited_mode,'car'));
  end loop;
end;
$$;
grant execute on function public.reorder_stops(uuid, uuid[]) to anon, authenticated;

create or replace function public.reject_cancelled_trip_writes() returns trigger language plpgsql as $$
begin
  if exists(select 1 from public.trips where id=new.trip_id and status='cancelled') then
    raise exception 'Cancelled trips are read-only';
  end if;
  return new;
end;
$$;
drop trigger if exists members_cancelled_readonly on public.members;
create trigger members_cancelled_readonly before insert or update on public.members
for each row execute function public.reject_cancelled_trip_writes();
drop trigger if exists stops_cancelled_readonly on public.stops;
create trigger stops_cancelled_readonly before insert or update on public.stops
for each row execute function public.reject_cancelled_trip_writes();
drop trigger if exists legs_cancelled_readonly on public.legs;
create trigger legs_cancelled_readonly before insert or update on public.legs
for each row execute function public.reject_cancelled_trip_writes();

-- Keep the existing expense RPC, adding cancellation to its read-only status guard.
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
 if (select status from trips where id=p_trip_id) <> 'active' then raise exception 'Trip is not active'; end if;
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
