create extension if not exists pgcrypto;

create table if not exists public.trips (
 id uuid primary key default gen_random_uuid(), name text not null, origin text not null, destination text not null,
 start_date date not null, end_date date not null, base_currency text not null default 'INR', join_code text not null unique,
 status text not null default 'active' constraint trips_status_check check(status in ('active','closed','cancelled')), created_at timestamptz not null default now(), version integer not null default 1
);
create table if not exists public.members (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 name text not null, role text not null default 'member' check(role in ('admin','member')), joined_at timestamptz not null default now(),
 left_at timestamptz, is_active boolean not null default true, payment_qr_url text, upi_id text
);
create table if not exists public.stops (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 position numeric not null, name text not null, arrival_at timestamptz, departure_at timestamptz, stay_duration_hours numeric,
 notes text not null default '', lat double precision, lng double precision, unique(trip_id, position)
);
create table if not exists public.legs (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 from_stop_id uuid not null references public.stops(id) on delete cascade, to_stop_id uuid not null references public.stops(id) on delete cascade,
 mode text not null default 'car' check(mode in ('car','bus','train','flight','bike','walk')), duration_text text, notes text not null default '',
 unique(from_stop_id,to_stop_id), check(from_stop_id<>to_stop_id)
);
create table if not exists public.expenses (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 title text not null, amount_minor bigint not null check(amount_minor>=0), category text not null check(category in ('stay','food','transport','activities','shopping','other')),
 expense_at timestamptz not null default now(), paid_by uuid not null references public.members(id), split_type text not null check(split_type in ('equal','exact','percent','shares')),
 is_fixed_cost boolean not null default false, created_by uuid not null references public.members(id), created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(), version integer not null default 1
);
create table if not exists public.expense_shares (
 id uuid primary key default gen_random_uuid(), expense_id uuid not null references public.expenses(id) on delete cascade,
 member_id uuid not null references public.members(id), share_minor bigint not null check(share_minor>=0), force_included boolean not null default false,
 unique(expense_id,member_id)
);
create table if not exists public.settlements (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 from_member uuid not null references public.members(id), to_member uuid not null references public.members(id), amount_minor bigint not null check(amount_minor>0),
 is_paid boolean not null default false, unique(trip_id,from_member,to_member)
);
create table if not exists public.activity_log (
 id uuid primary key default gen_random_uuid(), trip_id uuid not null references public.trips(id) on delete cascade,
 actor_id uuid references public.members(id) on delete set null, action text not null, subject text not null, created_at timestamptz not null default now()
);

create or replace function public.reject_cancelled_trip_writes() returns trigger language plpgsql as $$
begin
 if exists(select 1 from public.trips where id=new.trip_id and status='cancelled') then
   raise exception 'Cancelled trips are read-only';
 end if;
 return new;
end $$;
drop trigger if exists members_cancelled_readonly on public.members;
create trigger members_cancelled_readonly before insert or update on public.members for each row execute function public.reject_cancelled_trip_writes();
drop trigger if exists stops_cancelled_readonly on public.stops;
create trigger stops_cancelled_readonly before insert or update on public.stops for each row execute function public.reject_cancelled_trip_writes();
drop trigger if exists legs_cancelled_readonly on public.legs;
create trigger legs_cancelled_readonly before insert or update on public.legs for each row execute function public.reject_cancelled_trip_writes();
create index if not exists members_trip_idx on public.members(trip_id);
create index if not exists stops_trip_position_idx on public.stops(trip_id,position);
create index if not exists expenses_trip_date_idx on public.expenses(trip_id,expense_at desc);
create index if not exists shares_expense_idx on public.expense_shares(expense_id);

-- Atomic expense/share upsert. The expected version rejects stale edits.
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
 if (select status from trips where id=p_trip_id)<>'active' then raise exception 'Trip is not active'; end if;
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

-- Public payment QR images. Application code validates file types and size before upload.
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

-- Rewrites stop positions in one transaction and regenerates consecutive legs, preserving modes for unchanged pairs.
create or replace function public.reorder_stops(p_trip_id uuid, p_stop_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare i integer; v_id uuid; v_old jsonb; v_new_stop uuid; v_inherited_mode text;
begin
 select coalesce(jsonb_object_agg(from_stop_id::text||':'||to_stop_id::text,mode),'{}'::jsonb) into v_old from legs where trip_id=p_trip_id;
 if cardinality(p_stop_ids)<>(select count(*) from stops where trip_id=p_trip_id)
    or cardinality(p_stop_ids)<>(select count(distinct x) from unnest(p_stop_ids) x)
    or exists(select 1 from unnest(p_stop_ids) x left join stops s on s.id=x and s.trip_id=p_trip_id where s.id is null)
 then raise exception 'Stop list is incomplete'; end if;
 select s.id into v_new_stop from stops s where s.trip_id=p_trip_id
   and not exists(select 1 from legs l where l.trip_id=p_trip_id and (l.from_stop_id=s.id or l.to_stop_id=s.id))
   limit 1;
 delete from legs where trip_id=p_trip_id;
 update stops set position=-position-0.5 where trip_id=p_trip_id;
 for i in 1..cardinality(p_stop_ids) loop update stops set position=i*100 where id=p_stop_ids[i] and trip_id=p_trip_id; end loop;
 for i in 1..cardinality(p_stop_ids)-1 loop
   v_id:=gen_random_uuid();
   v_inherited_mode:=null;
   if v_new_stop is not null and p_stop_ids[i]=v_new_stop and i>1 and i<cardinality(p_stop_ids) then
     v_inherited_mode:=v_old->>(p_stop_ids[i-1]::text||':'||p_stop_ids[i+1]::text);
   elsif v_new_stop is not null and p_stop_ids[i+1]=v_new_stop and i+1<cardinality(p_stop_ids) then
     v_inherited_mode:=v_old->>(p_stop_ids[i]::text||':'||p_stop_ids[i+2]::text);
   end if;
   insert into legs(id,trip_id,from_stop_id,to_stop_id,mode) values(v_id,p_trip_id,p_stop_ids[i],p_stop_ids[i+1],coalesce(v_old->>(p_stop_ids[i]::text||':'||p_stop_ids[i+1]::text),v_inherited_mode,'car'));
 end loop;
end $$;

create or replace function public.delete_trip(p_trip_id uuid, p_admin_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from members where id=p_admin_id and trip_id=p_trip_id and role='admin') then
   raise exception 'Trip administrator required';
 end if;
 if not exists(select 1 from trips where id=p_trip_id and status='cancelled') then
   raise exception 'Only cancelled trips can be permanently deleted';
 end if;
 delete from expense_shares where expense_id in (select id from expenses where trip_id=p_trip_id);
 delete from expenses where trip_id=p_trip_id;
 delete from legs where trip_id=p_trip_id;
 delete from stops where trip_id=p_trip_id;
 delete from settlements where trip_id=p_trip_id;
 delete from activity_log where trip_id=p_trip_id;
 delete from members where trip_id=p_trip_id;
 delete from trips where id=p_trip_id;
end $$;

alter table public.trips enable row level security;
alter table public.members enable row level security;
alter table public.stops enable row level security;
alter table public.legs enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.settlements enable row level security;
alter table public.activity_log enable row level security;
do $$ declare t text; begin foreach t in array array['trips','members','stops','legs','expenses','expense_shares','settlements','activity_log'] loop
 execute format('drop policy if exists anon_all on public.%I',t);
 execute format('create policy anon_all on public.%I for all to anon, authenticated using (true) with check (true)',t);
end loop; end $$;
grant usage on schema public to anon, authenticated;
grant select,insert,update,delete on all tables in schema public to anon, authenticated;
grant execute on function public.save_expense(uuid,uuid,text,bigint,text,timestamptz,uuid,text,boolean,uuid,integer,jsonb) to anon,authenticated;
grant execute on function public.reorder_stops(uuid,uuid[]) to anon,authenticated;
grant execute on function public.delete_trip(uuid,uuid) to anon,authenticated;
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='trips') then alter publication supabase_realtime add table public.trips; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='members') then alter publication supabase_realtime add table public.members; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='stops') then alter publication supabase_realtime add table public.stops; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='legs') then alter publication supabase_realtime add table public.legs; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='expenses') then alter publication supabase_realtime add table public.expenses; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='expense_shares') then alter publication supabase_realtime add table public.expense_shares; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='settlements') then alter publication supabase_realtime add table public.settlements; end if;
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='activity_log') then alter publication supabase_realtime add table public.activity_log; end if;
end $$;
