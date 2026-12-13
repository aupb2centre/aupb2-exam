-- =====================================================================
-- AUPB2 Exam Centre – Supabase database setup
-- Paste this whole script into Supabase → SQL Editor → New query → Run.
-- It is safe to run again (it only creates what is missing).
-- =====================================================================

-- ---------- tables ----------
create table if not exists public.app_settings (key text primary key, value jsonb);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  full_name text,
  role text not null check (role in ('admin','deputy','qp','as')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.rooms (
  name text primary key, floor text, rows_n int, cols_n int, capacity int, sort int default 0, remarks text
);

create table if not exists public.staff (
  code text primary key, name text not null, department text, designation text, mobile text, email text,
  source text default 'list'
);

create table if not exists public.courses (
  date text not null, shift text not null check (shift in ('M','E')), code text not null,
  name text, total int, programs text,
  primary key (date, shift, code)
);

create table if not exists public.students (
  date text not null, shift text not null, enrollment text not null,
  name text, program text, course_code text, institute text, status text,
  primary key (date, shift, enrollment)
);

create table if not exists public.days (
  date text primary key, rooms jsonb not null default '[]'::jsonb,
  locked boolean not null default false, locked_by text, locked_at timestamptz, notes text
);

create table if not exists public.allocations (
  id bigserial primary key, date text not null, shift text not null, room text not null,
  course_code text not null, program text, exam_type text, enrol_from text, enrol_to text,
  students int not null default 0, source text default 'pdf'
);
create index if not exists allocations_day on public.allocations(date, shift);

create table if not exists public.invigilations (
  id bigserial primary key, date text not null, shift text not null, room text not null, slot int default 0,
  staff_code text, staff_name text
);
create index if not exists invigilations_day on public.invigilations(date, shift);

create table if not exists public.qp_entries (
  date text not null, shift text not null, course_code text not null,
  received int, received_back int, paper_id text, remarks text,
  primary key (date, shift, course_code)
);

create table if not exists public.boxes (
  box_no int primary key, received_on date, serial_from bigint, serial_to bigint, remarks text
);

create table if not exists public.as_issues (
  date text not null, shift text not null, room text not null,
  series_from bigint, series_to bigint, separate text, blank text, damaged text, replacement text, ufm text,
  primary key (date, shift, room)
);

create table if not exists public.absentees (
  id bigserial primary key, date text not null, shift text not null, type text not null check (type in ('Absent','UFM')),
  enrollment text not null, room text, course_code text, program text, student_name text, omr_serial text, remarks text
);
alter table public.absentees add column if not exists program text;
alter table public.absentees add column if not exists student_name text;
create index if not exists absentees_day on public.absentees(date, shift);

create table if not exists public.receiving (
  date text not null, shift text not null, room text not null, course_code text not null, program text not null default '',
  received int,
  primary key (date, shift, room, course_code, program)
);

create table if not exists public.audit_log (
  id bigserial primary key, at timestamptz not null default now(), user_id uuid, username text,
  tbl text, action text, detail jsonb
);

-- ---------- helper functions ----------
create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('admin','deputy'), false)
$$;

create or replace function public.day_open(d text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.days where date = d and locked)
$$;

-- first login of the very first user: becomes admin (only while no admin exists)
create or replace function public.claim_first_admin(p_username text, p_full_name text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return 'not signed in'; end if;
  if exists (select 1 from public.profiles where role = 'admin') then return 'admin exists'; end if;
  insert into public.profiles(id, username, full_name, role) values (auth.uid(), p_username, p_full_name, 'admin')
  on conflict (id) do update set role = 'admin', active = true;
  return 'ok';
end $$;

-- delete all exam data after the exams (keeps users, rooms, staff and settings)
create or replace function public.wipe_exam_data(confirm_text text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'Only the Centre Supdt or Deputy can do this'; end if;
  if confirm_text <> 'DELETE ALL EXAM DATA' then raise exception 'Confirmation text does not match'; end if;
  delete from public.receiving; delete from public.absentees; delete from public.as_issues; delete from public.qp_entries;
  delete from public.invigilations; delete from public.allocations; delete from public.days; delete from public.students;
  delete from public.courses; delete from public.boxes; delete from public.audit_log;
  return 'All exam data deleted';
end $$;

-- activity log
create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log(user_id, username, tbl, action, detail)
  values (auth.uid(), (select username from public.profiles where id = auth.uid()), tg_table_name, tg_op,
          case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['qp_entries','as_issues','absentees','receiving','allocations','invigilations','boxes','days','rooms','staff','app_settings'] loop
    execute format('drop trigger if exists trg_log on public.%I', t);
    execute format('create trigger trg_log after insert or update or delete on public.%I for each row execute function public.log_change()', t);
  end loop;
end $$;

-- ---------- row level security ----------
do $$
declare t text;
begin
  foreach t in array array['app_settings','profiles','rooms','staff','courses','students','days','allocations','invigilations',
                           'qp_entries','boxes','as_issues','absentees','receiving','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.app_role, public.is_manager, public.day_open, public.claim_first_admin, public.wipe_exam_data to authenticated;

-- drop old policies (so the script can be re-run)
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- everyone signed in (active) can read the exam data
do $$
declare t text;
begin
  foreach t in array array['app_settings','rooms','staff','courses','students','days','allocations','invigilations',
                           'qp_entries','boxes','as_issues','absentees','receiving'] loop
    execute format('create policy read_all on public.%I for select to authenticated using (public.app_role() is not null)', t);
  end loop;
end $$;

-- set-up data: Centre Supdt / Deputy only
do $$
declare t text;
begin
  foreach t in array array['app_settings','rooms','staff','courses','students','days'] loop
    execute format('create policy mgr_write on public.%I for all to authenticated using (public.is_manager()) with check (public.is_manager())', t);
  end loop;
end $$;

-- day data from the PDFs: Centre Supdt / Deputy, only while the day is not locked
create policy mgr_write on public.allocations for all to authenticated
  using (public.is_manager() and public.day_open(date)) with check (public.is_manager() and public.day_open(date));
create policy mgr_write on public.invigilations for all to authenticated
  using (public.is_manager() and public.day_open(date)) with check (public.is_manager() and public.day_open(date));

-- question papers: QP Coordinator (+ managers)
create policy qp_write on public.qp_entries for all to authenticated
  using ((public.is_manager() or public.app_role() = 'qp') and public.day_open(date))
  with check ((public.is_manager() or public.app_role() = 'qp') and public.day_open(date));

-- answer sheets, absentees, receiving, boxes: Answer Sheet Coordinator (+ managers)
create policy as_write on public.as_issues for all to authenticated
  using ((public.is_manager() or public.app_role() = 'as') and public.day_open(date))
  with check ((public.is_manager() or public.app_role() = 'as') and public.day_open(date));
create policy as_write on public.absentees for all to authenticated
  using ((public.is_manager() or public.app_role() = 'as') and public.day_open(date))
  with check ((public.is_manager() or public.app_role() = 'as') and public.day_open(date));
create policy as_write on public.receiving for all to authenticated
  using ((public.is_manager() or public.app_role() = 'as') and public.day_open(date))
  with check ((public.is_manager() or public.app_role() = 'as') and public.day_open(date));
create policy as_write on public.boxes for all to authenticated
  using (public.is_manager() or public.app_role() = 'as') with check (public.is_manager() or public.app_role() = 'as');

-- users: everyone sees their own profile; managers see and edit all (new accounts are made by the admin-users function)
create policy own_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_manager());
create policy mgr_update on public.profiles for update to authenticated using (public.is_manager()) with check (public.is_manager());

-- activity log: managers read
create policy mgr_read on public.audit_log for select to authenticated using (public.is_manager());

select 'AUPB2 database is ready' as result;
