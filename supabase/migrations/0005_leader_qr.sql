-- ============================================================
-- 0005_leader_qr.sql
-- Student leader dashboard + QR attendance recording
--
-- Security model:
--   Read RPCs  → security definer, EXECUTE granted to authenticated
--   Write RPCs → security definer, EXECUTE granted to service_role ONLY
--                (revoked from public / anon / authenticated so a browser
--                 client cannot bypass Node authz via supabase.rpc())
--   All lookup IDs resolved by code inside SQL — never hardcoded UUIDs.
--   Concurrent writes serialized with SELECT ... FOR UPDATE on enrollment.
-- ============================================================

-- ============================================================
-- 1. Add self_student attendance source (idempotent)
-- ============================================================
insert into public.attendance_event_source (code, name) values
  ('self_student', 'Student Self-Log')
on conflict (code) do nothing;

-- ============================================================
-- 2. app_leads_section(p_section_id) → boolean
--    True iff the caller has an active is_student_leader enrollment
--    in the given section. Mirrors app_advises_section.
-- ============================================================
create or replace function public.app_leads_section(p_section_id uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1
    from  public.enrollment     e
    join  public.enrollment_status es on es.enrollment_status_id = e.enrollment_status_id
    join  public.section           s  on s.section_id = e.section_id
    join  public.section_status    ss on ss.section_status_id = s.section_status_id
    where e.section_id         = p_section_id
      and e.student_user_id    = auth.uid()
      and e.is_student_leader  = true
      and es.code              = 'active'
      and ss.code              = 'active'
  );
$$;

revoke execute on function public.app_leads_section(uuid) from public;
revoke execute on function public.app_leads_section(uuid) from anon;
grant  execute on function public.app_leads_section(uuid) to authenticated;

create or replace function public.class_label_surname(p_full_name text)
returns text language sql immutable
set search_path = public, pg_temp as $$
  select case
    when position(',' in p_full_name) > 0 then trim(split_part(p_full_name, ',', 1))
    else (regexp_split_to_array(trim(p_full_name), '\s+'))[
           array_length(regexp_split_to_array(trim(p_full_name), '\s+'), 1)
         ]
  end;
$$;

drop function if exists public.class_label(text, text);

create or replace function public.class_label(p_course_code text, p_facilitator_name text, p_school_year text)
returns text language sql immutable
set search_path = public, pg_temp as $$
  select case
    when coalesce(trim(p_course_code), '') <> '' and coalesce(trim(p_facilitator_name), '') <> ''
      then trim(p_course_code) || ' — ' || public.class_label_surname(p_facilitator_name)
           || case when coalesce(trim(p_school_year), '') <> '' then ' · A.Y. ' || trim(p_school_year) else '' end
    when coalesce(trim(p_course_code), '') <> ''
      then trim(p_course_code)
           || case when coalesce(trim(p_school_year), '') <> '' then ' · A.Y. ' || trim(p_school_year) else '' end
    when coalesce(trim(p_facilitator_name), '') <> '' then public.class_label_surname(p_facilitator_name)
    else 'Unassigned class'
  end;
$$;

revoke execute on function public.class_label(text, text, text) from public;
revoke execute on function public.class_label(text, text, text) from anon;
grant  execute on function public.class_label(text, text, text) to authenticated;
revoke execute on function public.class_label_surname(text) from public;
revoke execute on function public.class_label_surname(text) from anon;
grant  execute on function public.class_label_surname(text) to authenticated;

-- Great-circle distance in meters between two lat/lng points (haversine).
create or replace function public.haversine_m(
  p_lat1 numeric, p_lng1 numeric, p_lat2 numeric, p_lng2 numeric
) returns numeric
language sql immutable
set search_path = public, pg_temp as $$
  select 2 * 6371000 * asin(least(1.0, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2))
    * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

revoke execute on function public.haversine_m(numeric,numeric,numeric,numeric) from public;
revoke execute on function public.haversine_m(numeric,numeric,numeric,numeric) from anon;
grant  execute on function public.haversine_m(numeric,numeric,numeric,numeric) to authenticated;

-- site_proximity — is a GPS point at the student's site, and if not, how far off?
-- Shared by the attendance RPCs' off-site checks and by attendance_session_details()
-- for display, so "On site" / "~X m away from {site}" is computed once, the same
-- way, everywhere.
--
-- Which site the point is judged against (user decision, 2026-12-10):
--   • The enrollment has an assigned site (enrollment.assigned_geofence_id, active
--     and in the enrollment's class) → ONLY that site counts. Standing inside a
--     different site of the same class is off-site; at_other_site_label names it.
--   • No assigned site → any active site of the class counts. When off all of
--     them, the site whose EDGE is nearest is named (that's the distance shown).
--
--   on_site             — inside the judged site's radius (dist <= radius_meter, as R5)
--   distance_outside_m  — 0 when on site; otherwise (center distance − radius) to the
--                         judged site's edge, rounded to 10 m, minimum 10 (so an
--                         off-site point never reads "~0 m away")
--   site_id, site_label — the judged site: the assigned site; or, with no assignment,
--                         the site the point is in (nearest center) / nearest edge
--   basis               — 'assigned' or 'class' (which rule above applied)
--   at_other_site_label — basis 'assigned' and off site, but inside another active
--                         site of the class (nearest center) → its label; else null
--   site_count          — number of active class sites; 0 → no judgment (every
--                         other key is null)
--
-- Returns NULL when lat or lng is null (no GPS → nothing to judge).
create or replace function public.site_proximity(
  p_enrollment_id uuid, p_lat numeric, p_lng numeric
) returns jsonb
language sql stable
set search_path = public, pg_temp as $$
  with g as (
    select sg.section_geofence_id,
           coalesce(sg.label, 'site') as label,
           sg.radius_meter,
           d.dist_m,
           coalesce(d.dist_m <= sg.radius_meter, false)                   as inside,
           coalesce(sg.section_geofence_id = e.assigned_geofence_id, false) as is_assigned
    from   public.enrollment e
    join   public.section_geofence sg on sg.section_id = e.section_id and sg.is_active
    cross join lateral (
      select public.haversine_m(sg.center_latitude, sg.center_longitude, p_lat, p_lng) as dist_m
    ) d
    where  e.enrollment_id = p_enrollment_id
  ),
  judged as (
    -- The assigned site if there is one; otherwise the site the point is in
    -- (nearest center), else the site with the nearest edge.
    select *
    from   g
    order by is_assigned desc,
             inside desc,
             case when inside then dist_m else dist_m - radius_meter end,
             section_geofence_id
    limit 1
  )
  select case
    when p_lat is null or p_lng is null then null
    when not exists (select 1 from g) then jsonb_build_object(
      'on_site',             null,
      'distance_outside_m',  null,
      'site_id',             null,
      'site_label',          null,
      'basis',               null,
      'at_other_site_label', null,
      'site_count',          0)
    else (
      select jsonb_build_object(
        'on_site',             j.inside,
        'distance_outside_m',  case when j.inside then 0
                                    else greatest(10, round((j.dist_m - j.radius_meter) / 10) * 10)::int
                               end,
        'site_id',             j.section_geofence_id,
        'site_label',          j.label,
        'basis',               case when j.is_assigned then 'assigned' else 'class' end,
        'at_other_site_label', case when j.is_assigned and not j.inside then (
                                 select o.label from g o
                                 where  o.inside and not o.is_assigned
                                 order by o.dist_m, o.section_geofence_id
                                 limit 1)
                               end,
        'site_count',          (select count(*) from g))
      from judged j
    )
  end;
$$;

revoke execute on function public.site_proximity(uuid, numeric, numeric) from public;
revoke execute on function public.site_proximity(uuid, numeric, numeric) from anon;
revoke execute on function public.site_proximity(uuid, numeric, numeric) from authenticated;

-- offsite_flag_reason — the flag_reasons entry for an off-site time-in / time-out,
-- built in one place for record_attendance_scan, record_leader_time_in and
-- record_self_time_out (Business Rule #2: advisory only, never blocks).
--
--   p_event — 'time_in' or 'time_out' → code offsite_time_in / offsite_time_out
--   p_prox  — a site_proximity() result for the GPS point being judged
--   p_at    — the reason's ISO timestamp (the RPCs' v_at)
--
-- Returns NULL when there's nothing to flag: on site, no GPS (p_prox NULL), or a
-- class with no sites (on_site NULL). Otherwise {code, message, at, meta}, with
-- meta = the full site_proximity result. Messages (confirmed by Charles 2026-12-10):
--   "Timed in ~750 m away from UP Baguio Social Hall."
--   "Timed in at UP Baguio Main Campus, ~390 m from assigned site UP Baguio Social Hall."
create or replace function public.offsite_flag_reason(
  p_event text, p_prox jsonb, p_at text
) returns jsonb
language sql immutable
set search_path = public, pg_temp as $$
  select case
    when p_event not in ('time_in', 'time_out')
         or p_prox is null
         or coalesce((p_prox->>'on_site')::boolean, true)
      then null
    else jsonb_build_object(
      'code',    'offsite_' || p_event,
      'message', case p_event when 'time_in' then 'Timed in' else 'Timed out' end
                 || case when p_prox->>'at_other_site_label' is not null
                         then ' at ' || (p_prox->>'at_other_site_label')
                              || ', ~' || (p_prox->>'distance_outside_m')
                              || ' m from assigned site ' || (p_prox->>'site_label') || '.'
                         else ' ~' || (p_prox->>'distance_outside_m')
                              || ' m away from ' || (p_prox->>'site_label') || '.'
                    end,
      'at',      p_at,
      'meta',    p_prox)
  end;
$$;

revoke execute on function public.offsite_flag_reason(text, jsonb, text) from public;
revoke execute on function public.offsite_flag_reason(text, jsonb, text) from anon;
revoke execute on function public.offsite_flag_reason(text, jsonb, text) from authenticated;

-- section_cutoff_at — the instant a class's daily cutoff falls on the Manila day
-- of p_at (Business Rule #1; CLAUDE.md "Dates and times are Manila time").
-- A session that started on that Manila day must be timed out before this instant.
-- NULL when either argument is NULL. Shared by void_overdue_sessions and, later,
-- the attendance RPCs and the facilitator's cutoff preview (Concern 2).
create or replace function public.section_cutoff_at(p_at timestamptz, p_cutoff time)
returns timestamptz
language sql immutable
set search_path = public, pg_temp as $$
  select ((p_at at time zone 'Asia/Manila')::date + p_cutoff) at time zone 'Asia/Manila';
$$;

revoke execute on function public.section_cutoff_at(timestamptz, time) from public;
revoke execute on function public.section_cutoff_at(timestamptz, time) from anon;
revoke execute on function public.section_cutoff_at(timestamptz, time) from authenticated;

-- void_overdue_sessions — void every session still 'open' after its class's daily
-- cutoff (Business Rule #1): status 'voided', ended_at left null (0 hours), a
-- reason naming the cutoff time, and one append-only 'void'/'system_auto' event.
-- p_enrollment_id → only that enrollment's sessions; null → every class.
-- Returns how many sessions it voided. Called by automatic_cut_off_sessions()
-- (cron) and, from Concern 2 Step 4 on, by the attendance RPCs and server actions.
-- Concurrency: the UPDATE re-checks status = open, so when two callers race for
-- the same session the second skips it after the row lock and writes no
-- duplicate void event.
create or replace function public.void_overdue_sessions(p_enrollment_id uuid default null)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_voided_status_id uuid;
  v_open_status_id   uuid;
  v_source_id        uuid;
  v_type_id          uuid;
  v_count            integer;
begin
  select attendance_session_status_id into v_voided_status_id from attendance_session_status where code = 'voided' limit 1;
  select attendance_session_status_id into v_open_status_id   from attendance_session_status where code = 'open'   limit 1;
  select attendance_event_source_id   into v_source_id        from attendance_event_source   where code = 'system_auto' limit 1;
  select attendance_event_type_id     into v_type_id          from attendance_event_type     where code = 'void' limit 1;

  if v_voided_status_id is null or v_open_status_id is null then
    raise exception 'void_overdue_sessions: required session status codes (voided/open) missing';
  end if;

  with due as (
    select att.attendance_session_id, s.daily_cutoff_time
    from   attendance_session att
    join   enrollment e on e.enrollment_id = att.enrollment_id
    join   section     s on s.section_id   = e.section_id
    where  att.attendance_session_status_id = v_open_status_id
      and  (p_enrollment_id is null or att.enrollment_id = p_enrollment_id)
      and  now() > public.section_cutoff_at(att.started_at, s.daily_cutoff_time)
  ),
  voided as (
    update attendance_session att
    set    attendance_session_status_id = v_voided_status_id,
           void_reason = 'Auto-voided: not timed out before the '
                         || to_char(date '2000-01-01' + due.daily_cutoff_time, 'FMHH12:MI AM')
                         || ' daily cutoff.'
    from   due
    where  att.attendance_session_id = due.attendance_session_id
      and  att.attendance_session_status_id = v_open_status_id  -- re-checked after a lock wait (race guard)
    returning att.attendance_session_id, att.enrollment_id
  ),
  logged as (
    insert into attendance_event (
      enrollment_id, attendance_session_id, attendance_event_type_id,
      attendance_event_source_id, effective_at
    )
    select v.enrollment_id, v.attendance_session_id, v_type_id, v_source_id, now()
    from   voided v
    where  v_type_id is not null and v_source_id is not null
  )
  select count(*) into v_count from voided;

  return v_count;
end;
$function$;

revoke execute on function public.void_overdue_sessions(uuid) from public;
revoke execute on function public.void_overdue_sessions(uuid) from anon;
revoke execute on function public.void_overdue_sessions(uuid) from authenticated;

-- ============================================================
-- attendance_flag_clearance — history of cleared session flags
-- (Concern 1, Step 8a). Clearing flags removes them from
-- attendance_session.flag_reasons; this table keeps what was cleared, by whom,
-- when, why (note) and for which request (appeal_id), so the student, the
-- facilitator and the admin can still see it. One row per clear; a session
-- flagged → cleared → flagged again → cleared has two rows, and so does a
-- session whose flags were cleared one at a time (Step 11a).
--
-- Append-only: rows are never edited. The one allowed UPDATE is the FK's own
-- "on delete set null" when the linked request is deleted. Deletes happen only
-- through the cascade from attendance_session (dev teardown).
--
-- Written only by clear_session_flag_codes() (service role; clear_session_flags()
-- is its clear-all wrapper). Readable through RLS by
-- the session's facilitator and admins only — cleared_flag_reasons hold staff
-- text and meta (device ids, IPs); students get student wording through server
-- actions (attendance_session_details → toStudentView in TS).
-- ============================================================
create table if not exists public.attendance_flag_clearance (
  attendance_flag_clearance_id uuid primary key default gen_random_uuid(),
  attendance_session_id        uuid not null
                               references public.attendance_session(attendance_session_id) on delete cascade,
  cleared_flag_reasons         jsonb not null,  -- the flag_reasons entries this clear removed (all, or the chosen codes)
  note                         text,            -- why it was cleared (the request's resolution note, or a direct note)
  appeal_id                    uuid references public.appeal(appeal_id) on delete set null,
  cleared_by_user_id           uuid not null references public.app_user(app_user_id),
  cleared_at                   timestamptz not null default now(),
  constraint attendance_flag_clearance_reasons_nonempty
    check (case when jsonb_typeof(cleared_flag_reasons) = 'array'
                then jsonb_array_length(cleared_flag_reasons) > 0
                else false end)
);

create index if not exists attendance_flag_clearance_session_idx
  on public.attendance_flag_clearance(attendance_session_id, cleared_at);
create index if not exists attendance_flag_clearance_appeal_idx
  on public.attendance_flag_clearance(appeal_id);
create index if not exists attendance_flag_clearance_cleared_by_idx
  on public.attendance_flag_clearance(cleared_by_user_id);

create or replace function public.block_attendance_flag_clearance_update()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- The FK's "on delete set null" (linked request deleted) is the only allowed change.
  if new.appeal_id is null
     and (to_jsonb(old) - 'appeal_id') = (to_jsonb(new) - 'appeal_id') then
    return new;
  end if;
  raise exception 'attendance_flag_clearance is append-only; clear again to add a new row';
end;
$$;

drop trigger if exists attendance_flag_clearance_no_update on public.attendance_flag_clearance;
create trigger attendance_flag_clearance_no_update
  before update on public.attendance_flag_clearance
  for each row execute function public.block_attendance_flag_clearance_update();

alter table public.attendance_flag_clearance enable row level security;

drop policy if exists attendance_flag_clearance_read on public.attendance_flag_clearance;
create policy attendance_flag_clearance_read on public.attendance_flag_clearance
  for select to authenticated
  using (exists (
    select 1 from public.attendance_session a
    where a.attendance_session_id = attendance_flag_clearance.attendance_session_id
      and public.app_advises_enrollment(a.enrollment_id)
  ));

-- No client writes (RLS has no write policy either; this also covers TRUNCATE,
-- which RLS does not).
revoke insert, update, delete, truncate on public.attendance_flag_clearance from anon, authenticated;

-- clear_session_flag_codes — clears some or all of a session's flags and
-- records the cleared ones in attendance_flag_clearance, in one transaction
-- (Concern 1, Step 11a). Returns the new history row's id, or null when none of
-- the session's flags matched (nothing to clear).
--   p_cleared_by — the facilitator/admin doing it (the caller checks they may)
--   p_codes      — the flag codes to clear (every flag with that code goes);
--                  null = all flags
--   p_note       — why; blank becomes null
--   p_appeal_id  — the request this approves, if any; must belong to the
--                  session's enrollment
-- Flags not cleared stay on the session, and is_flagged stays true while any
-- remain (keeps the is_flagged = (flag_reasons non-empty) CHECK).
-- Service role only: callers authorize first (assertAdvisesAppeal /
-- clearSessionFlags in TS).
create or replace function public.clear_session_flag_codes(
  p_session_id uuid,
  p_cleared_by uuid,
  p_codes      text[],
  p_note       text default null,
  p_appeal_id  uuid default null
)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_reasons    jsonb;
  v_enrollment uuid;
  v_cleared    jsonb;
  v_remaining  jsonb;
  v_id         uuid;
begin
  -- Lock the row so a flag added by a concurrent time-out is not lost.
  select a.flag_reasons, a.enrollment_id
    into v_reasons, v_enrollment
  from public.attendance_session a
  where a.attendance_session_id = p_session_id
  for update;

  if not found then
    raise exception 'attendance session % not found', p_session_id;
  end if;

  if p_appeal_id is not null and not exists (
    select 1 from public.appeal ap
    where ap.appeal_id = p_appeal_id and ap.enrollment_id = v_enrollment
  ) then
    raise exception 'request % is not about this student''s attendance', p_appeal_id;
  end if;

  if jsonb_typeof(v_reasons) is distinct from 'array' or jsonb_array_length(v_reasons) = 0 then
    return null;
  end if;

  -- Split the flags, keeping their order: the ones to clear and the ones to keep.
  select coalesce(jsonb_agg(r.value order by r.ord) filter (where r.hit), '[]'::jsonb),
         coalesce(jsonb_agg(r.value order by r.ord) filter (where not r.hit), '[]'::jsonb)
    into v_cleared, v_remaining
  from (
    select x.value, x.ord,
           (p_codes is null or coalesce(x.value->>'code' = any(p_codes), false)) as hit
    from jsonb_array_elements(v_reasons) with ordinality as x(value, ord)
  ) r;

  if jsonb_array_length(v_cleared) = 0 then
    return null;
  end if;

  insert into public.attendance_flag_clearance
    (attendance_session_id, cleared_flag_reasons, note, appeal_id, cleared_by_user_id)
  values
    (p_session_id, v_cleared, nullif(btrim(p_note), ''), p_appeal_id, p_cleared_by)
  returning attendance_flag_clearance_id into v_id;

  update public.attendance_session
     set is_flagged   = jsonb_array_length(v_remaining) > 0,
         flag_reasons = v_remaining
   where attendance_session_id = p_session_id;

  return v_id;
end;
$$;

revoke execute on function public.clear_session_flag_codes(uuid, uuid, text[], text, uuid) from public;
revoke execute on function public.clear_session_flag_codes(uuid, uuid, text[], text, uuid) from anon;
revoke execute on function public.clear_session_flag_codes(uuid, uuid, text[], text, uuid) from authenticated;

-- clear_session_flags — clears ALL of a session's flags. Kept (same signature)
-- for callers from before Step 11a; it is clear_session_flag_codes with every
-- code. Returns the history row's id, or null when there were no flags.
-- Service role only.
create or replace function public.clear_session_flags(
  p_session_id uuid,
  p_cleared_by uuid,
  p_note       text default null,
  p_appeal_id  uuid default null
)
returns uuid
language sql
set search_path = public, pg_temp
as $$
  select public.clear_session_flag_codes(p_session_id, p_cleared_by, null, p_note, p_appeal_id);
$$;

revoke execute on function public.clear_session_flags(uuid, uuid, text, uuid) from public;
revoke execute on function public.clear_session_flags(uuid, uuid, text, uuid) from anon;
revoke execute on function public.clear_session_flags(uuid, uuid, text, uuid) from authenticated;

-- attendance_session_details — every session of one enrollment, with the full
-- time-in / time-out picture, as a jsonb array ordered by started_at. The single
-- source the facilitator, student and admin session views are built from.
--
-- Unfiltered staff data (device ids, IPs, flag meta, scanner details): callers
-- that serve students MUST strip it first (toStudentView in TS). Hence no grant
-- to anon/authenticated — only the service role and security-definer RPCs call it.
--
-- Per session:
--   session_id, date (Asia/Manila YYYY-MM-DD), started_at, ended_at,
--   duration_minute, hours, status (code), status_id, is_flagged, flag_reasons,
--   void_reason, resolution_note, time_in, time_out, sites
--
-- time_in / time_out (same shape; time_out is null while the session has no end):
--   at          — the session's started_at / ended_at (what counts, incl. corrections)
--   event_at    — when the original time-in / time-out event happened (null if none)
--   source      — event source code (qr_scan / self_leader / self_student /
--                 adviser_manual …). Sessions without a time-in/out event (manual
--                 adds, voided sessions later given an end time) fall back to the
--                 first (time_in) / latest (time_out) correction event's source.
--   recorded_by — full name of whoever recorded it (the scanner for QR time-ins)
--   lat, lng, accuracy_m, proximity (site_proximity), device {type, browser, os,
--   device_id, ip_address} — the STUDENT'S OWN phone: generated_* for QR time-ins,
--   scan_* / scanner_* for self time-ins and time-outs (self_leader/self_student)
--   scanner     — {lat, lng, accuracy_m, device} of the scanning phone; null for
--                 self-recorded events and events without scanner data
--
-- sites: all active sites of the enrollment's class (site_id, label, lat, lng,
-- radius_m, is_assigned — true for the student's own site, which proximity is
-- judged against when set; see site_proximity).
--
-- flag_history: flags cleared earlier (attendance_flag_clearance), oldest first:
--   clearance_id, cleared_at, cleared_by (name), cleared_by_role (role code),
--   note, appeal_id, reasons (the cleared flag_reasons, staff shape)
--
-- requests: requests (appeals) linked to the session, oldest first:
--   appeal_id, type (appeal_type code), title, status (code), status_name,
--   has_requested_times (false = a flag explanation), created_at, resolved_at,
--   resolution_note, flag_codes (the flags a flag explanation explains;
--   null = all of them)
create or replace function public.attendance_session_details(p_enrollment_id uuid)
returns jsonb
language sql stable
set search_path = public, pg_temp as $$
  with enr as (
    select e.section_id, e.assigned_geofence_id
    from   public.enrollment e
    where  e.enrollment_id = p_enrollment_id
  ),
  site_list as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'site_id',     g.section_geofence_id,
             'label',       g.label,
             'lat',         g.center_latitude,
             'lng',         g.center_longitude,
             'radius_m',    g.radius_meter,
             'is_assigned', coalesce(g.section_geofence_id = enr.assigned_geofence_id, false))
           order by g.label, g.section_geofence_id), '[]'::jsonb) as sites
    from   enr
    join   public.section_geofence g on g.section_id = enr.section_id and g.is_active
  ),
  ev as (
    -- One time_in and one time_out event per session (live data never has more;
    -- the earliest-recorded wins if that ever changes).
    select distinct on (ae.attendance_session_id, et.code)
           ae.attendance_session_id,
           et.code as type_code,
           jsonb_build_object(
             'event_at',    ae.effective_at,
             'source',      src.code,
             'recorded_by', rb.full_name,
             'lat',         o.lat,
             'lng',         o.lng,
             'accuracy_m',  o.acc,
             'proximity',   public.site_proximity(p_enrollment_id, o.lat, o.lng),
             'device',      case when coalesce(o.devtype, o.browser, o.os, o.device_id, host(o.ip)) is null
                                 then null
                                 else jsonb_build_object(
                                   'type',       o.devtype,
                                   'browser',    o.browser,
                                   'os',         o.os,
                                   'device_id',  o.device_id,
                                   'ip_address', host(o.ip))
                            end,
             'scanner',     case when k.is_self
                                   or coalesce(ae.scan_latitude::text, ae.scan_longitude::text,
                                               ae.scanner_device_type, ae.scanner_browser, ae.scanner_os,
                                               ae.scanner_device_id, host(ae.scanner_ip_address)) is null
                                 then null
                                 else jsonb_build_object(
                                   'lat',        ae.scan_latitude,
                                   'lng',        ae.scan_longitude,
                                   'accuracy_m', ae.scan_accuracy_meter,
                                   'device',     case when coalesce(ae.scanner_device_type, ae.scanner_browser,
                                                                    ae.scanner_os, ae.scanner_device_id,
                                                                    host(ae.scanner_ip_address)) is null
                                                      then null
                                                      else jsonb_build_object(
                                                        'type',       ae.scanner_device_type,
                                                        'browser',    ae.scanner_browser,
                                                        'os',         ae.scanner_os,
                                                        'device_id',  ae.scanner_device_id,
                                                        'ip_address', host(ae.scanner_ip_address))
                                                 end)
                            end
           ) as obj
    from   public.attendance_session a
    join   public.attendance_event      ae  on ae.attendance_session_id     = a.attendance_session_id
    join   public.attendance_event_type et  on et.attendance_event_type_id  = ae.attendance_event_type_id
    left join public.attendance_event_source src on src.attendance_event_source_id = ae.attendance_event_source_id
    left join public.app_user rb on rb.app_user_id = ae.recorded_by_user_id
    cross join lateral (
      select coalesce(src.code in ('self_leader', 'self_student'), false) as is_self
    ) k
    cross join lateral (
      -- The student's own phone: QR time-ins store it in generated_*; self
      -- time-ins/outs store the actor's (= the student's) phone in scan_*.
      select case when k.is_self then ae.scan_latitude       else ae.generated_latitude       end as lat,
             case when k.is_self then ae.scan_longitude      else ae.generated_longitude      end as lng,
             case when k.is_self then ae.scan_accuracy_meter else ae.generated_accuracy_meter end as acc,
             case when k.is_self then ae.scanner_device_type else ae.generated_device_type    end as devtype,
             case when k.is_self then ae.scanner_browser     else ae.generated_browser        end as browser,
             case when k.is_self then ae.scanner_os          else ae.generated_os             end as os,
             case when k.is_self then ae.scanner_device_id   else ae.generated_device_id      end as device_id,
             case when k.is_self then ae.scanner_ip_address  else ae.generated_ip_address     end as ip
    ) o
    where  a.enrollment_id = p_enrollment_id
      and  et.code in ('time_in', 'time_out')
    order by ae.attendance_session_id, et.code, ae.recorded_at, ae.attendance_event_id
  ),
  corr as (
    -- Fallback source/recorder for sessions with no time-in/out event of their own.
    select ae.attendance_session_id,
           (array_agg(jsonb_build_object('source', src.code, 'recorded_by', rb.full_name)
                      order by ae.recorded_at asc,  ae.attendance_event_id))[1] as first_corr,
           (array_agg(jsonb_build_object('source', src.code, 'recorded_by', rb.full_name)
                      order by ae.recorded_at desc, ae.attendance_event_id))[1] as last_corr
    from   public.attendance_session a
    join   public.attendance_event      ae on ae.attendance_session_id    = a.attendance_session_id
    join   public.attendance_event_type et on et.attendance_event_type_id = ae.attendance_event_type_id
    left join public.attendance_event_source src on src.attendance_event_source_id = ae.attendance_event_source_id
    left join public.app_user rb on rb.app_user_id = ae.recorded_by_user_id
    where  a.enrollment_id = p_enrollment_id
      and  et.code = 'correction'
    group by ae.attendance_session_id
  ),
  fh as (
    select c.attendance_session_id,
           jsonb_agg(jsonb_build_object(
             'clearance_id',    c.attendance_flag_clearance_id,
             'cleared_at',      c.cleared_at,
             'cleared_by',      u.full_name,
             'cleared_by_role', r.code,
             'note',            c.note,
             'appeal_id',       c.appeal_id,
             'reasons',         c.cleared_flag_reasons)
             order by c.cleared_at, c.attendance_flag_clearance_id) as items
    from   public.attendance_session a
    join   public.attendance_flag_clearance c on c.attendance_session_id = a.attendance_session_id
    left join public.app_user u on u.app_user_id = c.cleared_by_user_id
    left join public.role     r on r.role_id     = u.role_id
    where  a.enrollment_id = p_enrollment_id
    group by c.attendance_session_id
  ),
  rq as (
    select ap.attendance_session_id,
           jsonb_agg(jsonb_build_object(
             'appeal_id',           ap.appeal_id,
             'type',                aty.code,
             'title',               ap.title,
             'status',              ast.code,
             'status_name',         ast.name,
             'has_requested_times', (ap.requested_time_in is not null or ap.requested_time_out is not null),
             'created_at',          ap.created_at,
             'resolved_at',         ap.resolved_at,
             'resolution_note',     ap.resolution_note,
             'flag_codes',          ap.flag_codes)
             order by ap.created_at, ap.appeal_id) as items
    from   public.attendance_session a
    join   public.appeal        ap  on ap.attendance_session_id = a.attendance_session_id
    join   public.appeal_status ast on ast.appeal_status_id     = ap.appeal_status_id
    left join public.appeal_type aty on aty.appeal_type_id      = ap.appeal_type_id
    where  a.enrollment_id = p_enrollment_id
    group by ap.attendance_session_id
  ),
  blank as (
    select jsonb_build_object(
             'event_at', null, 'source', null, 'recorded_by', null,
             'lat', null, 'lng', null, 'accuracy_m', null,
             'proximity', null, 'device', null, 'scanner', null) as obj
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'session_id',      a.attendance_session_id,
           'date',            to_char(a.started_at at time zone 'Asia/Manila', 'YYYY-MM-DD'),
           'started_at',      a.started_at,
           'ended_at',        a.ended_at,
           'duration_minute', a.duration_minute,
           'hours',           round(a.duration_minute / 60.0, 2),
           'status',          st.code,
           'status_id',       a.attendance_session_status_id,
           'is_flagged',      a.is_flagged,
           'flag_reasons',    a.flag_reasons,
           'void_reason',     a.void_reason,
           'resolution_note', a.resolution_note,
           'time_in',  case when a.started_at is null and ti.obj is null then null
                            else jsonb_build_object('at', a.started_at)
                                 || coalesce(ti.obj, b.obj || coalesce(c.first_corr, '{}'::jsonb))
                       end,
           'time_out', case when a.ended_at is null and tout.obj is null then null
                            else jsonb_build_object('at', a.ended_at)
                                 || coalesce(tout.obj, b.obj || coalesce(c.last_corr, '{}'::jsonb))
                       end,
           'sites',           sl.sites,
           'flag_history',    coalesce(fh.items, '[]'::jsonb),
           'requests',        coalesce(rq.items, '[]'::jsonb)
         ) order by a.started_at, a.attendance_session_id), '[]'::jsonb)
  from   public.attendance_session a
  join   public.attendance_session_status st on st.attendance_session_status_id = a.attendance_session_status_id
  cross join site_list sl
  cross join blank b
  left join ev   ti   on ti.attendance_session_id   = a.attendance_session_id and ti.type_code   = 'time_in'
  left join ev   tout on tout.attendance_session_id = a.attendance_session_id and tout.type_code = 'time_out'
  left join corr c    on c.attendance_session_id    = a.attendance_session_id
  left join fh        on fh.attendance_session_id   = a.attendance_session_id
  left join rq        on rq.attendance_session_id   = a.attendance_session_id
  where  a.enrollment_id = p_enrollment_id;
$$;

revoke execute on function public.attendance_session_details(uuid) from public;
revoke execute on function public.attendance_session_details(uuid) from anon;
revoke execute on function public.attendance_session_details(uuid) from authenticated;

-- ============================================================
-- 3. get_leader_section_dashboard() → table
--    Roster + progress stats for the caller's led section.
--    Uses auth.uid() — no trusted params accepted.
-- ============================================================
create or replace function public.get_leader_section_dashboard()
returns table (
  section_id        uuid,
  section_name      text,
  course_code       text,
  required_hours    int,
  total_students    bigint,
  on_track          bigint,
  at_risk           bigint,
  has_open_session  bigint,
  students          jsonb
)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
declare
  v_section_id       uuid;
  v_active_status_id uuid;
  v_open_status_id   uuid;
  v_closed_status_id uuid;
  v_corrected_status_id uuid;
begin
  select enrollment_status_id         into v_active_status_id from public.enrollment_status         where code = 'active';
  select attendance_session_status_id into v_open_status_id   from public.attendance_session_status where code = 'open';
  select attendance_session_status_id into v_closed_status_id from public.attendance_session_status where code = 'closed';
  select attendance_session_status_id into v_corrected_status_id from public.attendance_session_status where code = 'corrected';

  -- Resolve the one active section the caller leads
  select e.section_id into v_section_id
  from   public.enrollment e
  where  e.student_user_id     = auth.uid()
    and  e.is_student_leader   = true
    and  e.enrollment_status_id = v_active_status_id
  limit 1;

  if v_section_id is null then
    return;  -- caller leads no active section; return empty
  end if;

  return query
  select
    s.section_id,
    public.class_label(s.course_code, au.full_name, t.school_year) as section_name,
    s.course_code,
    s.required_hour_total                                         as required_hours,
    count(e.enrollment_id)                                        as total_students,
    count(e.enrollment_id) filter (
      where coalesce(hrs.minutes_rendered, 0) >= s.required_hour_total * 60 * 0.5
    )                                                             as on_track,
    count(e.enrollment_id) filter (
      where coalesce(hrs.minutes_rendered, 0) < s.required_hour_total * 60 * 0.5
    )                                                             as at_risk,
    count(e.enrollment_id) filter (
      where open_sess.attendance_session_id is not null
    )                                                             as has_open_session,
    jsonb_agg(
      jsonb_build_object(
        'enrollment_id',    e.enrollment_id,
        'name',             u.full_name,
        'student_number',   u.student_number,
        'minutes_rendered', coalesce(hrs.minutes_rendered, 0),
        'pct',              round(
                              coalesce(hrs.minutes_rendered, 0)::numeric
                              / nullif(s.required_hour_total * 60, 0) * 100,
                              1
                            ),
        'has_open_session', open_sess.attendance_session_id is not null,
        'generated_at',     qct.generated_at,
        'scanned_at',       open_sess.started_at
      )
      order by u.full_name
    )                                                             as students
  from        public.section s
  join        public.app_user au on au.app_user_id = s.adviser_user_id
  join        public.term t on t.term_id = s.term_id
  join        public.enrollment e
    on        e.section_id           = s.section_id
    and       e.enrollment_status_id = v_active_status_id
  join        public.app_user u on u.app_user_id = e.student_user_id
  left join lateral (
    select coalesce(sum(sess.duration_minute), 0)::int as minutes_rendered
    from   public.attendance_session sess
    where  sess.enrollment_id               = e.enrollment_id
      and  sess.attendance_session_status_id in (v_closed_status_id, v_corrected_status_id)
  ) hrs on true
  left join lateral (
    select sess.attendance_session_id, sess.started_at
    from   public.attendance_session sess
    where  sess.enrollment_id               = e.enrollment_id
      and  sess.attendance_session_status_id = v_open_status_id
    limit 1
  ) open_sess on true
  left join lateral (
    select qc.generated_at
    from   public.qr_current_token qc
    where  qc.enrollment_id = e.enrollment_id
  ) qct on true
  where s.section_id = v_section_id
  group by s.section_id, au.full_name, s.course_code, s.required_hour_total, t.school_year;
end;
$$;

revoke execute on function public.get_leader_section_dashboard() from public;
revoke execute on function public.get_leader_section_dashboard() from anon;
grant  execute on function public.get_leader_section_dashboard() to authenticated;

-- ============================================================
-- 4. record_attendance_scan — QR scan → time-IN for a student
--
--    Called exclusively via the service-role key from Node server actions.
--    Scanner authz (admin / section adviser / active student leader) is
--    verified in-SQL against the trusted p_recorded_by, since auth.uid() is
--    NULL under the service-role client. This function trusts only the DB
--    token row — never the QR payload's enrollment or section fields. The
--    student's device/location snapshot at generation time comes from
--    qr_current_token.generated_meta (returned by the CAS UPDATE below);
--    p_scan_meta carries the scanner's. The off-site time-in check
--    (offsite_time_in) judges the student's own QR-generation GPS against
--    their site via site_proximity().
--    Location is required (Concern 1, Decision 2): no scanner GPS →
--    'location required'; no student QR-generation GPS → 'qr location missing'.
--    Both refuse the scan (the raise rolls back the nonce consume); no flag is
--    created for a missing location.
--    Daily cutoff (Concern 2 Step 4): after today's cutoff → 'past daily cutoff'
--    (DETAIL = HH24:MI), checked before the location check; stale open sessions
--    are voided before the open-session guard.
-- ============================================================
drop function if exists public.record_attendance_scan(uuid, text, uuid, jsonb, jsonb);

create or replace function public.record_attendance_scan(
  p_enrollment_id  uuid,
  p_nonce          text,
  p_recorded_by    uuid,
  p_scan_meta      jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_type_time_in   uuid;
  v_source_qr      uuid;
  v_status_open    uuid;
  v_session_id     uuid;
  v_effective_at   timestamptz;
  v_section_id     uuid;
  v_meta           jsonb;
  -- fraud-flag rule state
  v_student_user   uuid;
  v_student_name   text;
  v_gen_device     text;
  v_gen_dev_new    boolean;
  v_gen_ip         inet;
  v_gen_devtype    text;
  v_gen_browser    text;
  v_gen_os         text;
  v_gen_lat        numeric;
  v_gen_lng        numeric;
  v_gen_acc        numeric;
  v_scan_lat       numeric;
  v_scan_lng       numeric;
  v_scan_acc       numeric;
  v_manila_day     date;
  v_at             text;
  v_reasons        jsonb := '[]'::jsonb;
  v_prev           record;
  v_matches        jsonb;
  v_dist           numeric;
  v_allowed        numeric;
  v_reason         jsonb;
  v_cutoff         time;
begin
  select attendance_event_type_id     into v_type_time_in from public.attendance_event_type     where code = 'time_in';
  select attendance_event_source_id   into v_source_qr    from public.attendance_event_source   where code = 'qr_scan';
  select attendance_session_status_id into v_status_open  from public.attendance_session_status where code = 'open';

  -- Serialize concurrent time-ins for the same student; resolve student + section.
  select e.student_user_id, e.section_id into v_student_user, v_section_id
  from   public.enrollment e
  where  e.enrollment_id = p_enrollment_id
  for update;

  if v_student_user is null then
    raise exception 'enrollment not found';
  end if;

  -- Authz (moved from the TS-side app_leads_section/app_advises_section RPC
  -- calls — auth.uid() is NULL under the service client, so this keys on the
  -- trusted p_recorded_by from the caller's already-validated session):
  -- admin, the section's adviser, or an active student leader of an active section.
  if not (
    exists (select 1 from public.app_user u
            join   public.role r on r.role_id = u.role_id
            where  u.app_user_id = p_recorded_by and r.code = 'admin')
    or exists (select 1 from public.section s
               where  s.section_id = v_section_id
                 and  s.adviser_user_id = p_recorded_by)
    or exists (select 1
               from   public.enrollment le
               join   public.enrollment_status les on les.enrollment_status_id = le.enrollment_status_id
               join   public.section           ls  on ls.section_id = le.section_id
               join   public.section_status    lss on lss.section_status_id = ls.section_status_id
               where  le.section_id        = v_section_id
                 and  le.student_user_id   = p_recorded_by
                 and  le.is_student_leader = true
                 and  les.code             = 'active'
                 and  lss.code             = 'active')
  ) then
    raise exception 'not authorised to scan for this section';
  end if;

  -- Daily cutoff (Business Rule #1; Concern 2 Step 4): no time-in after today's
  -- cutoff. Checked before the location check (a refused time-in needs no GPS)
  -- and before the CAS consume (the QR isn't burned). DETAIL = the cutoff ("HH24:MI"),
  -- which the app puts in its message.
  select s.daily_cutoff_time into v_cutoff
  from   public.section s
  where  s.section_id = v_section_id;

  if now() > public.section_cutoff_at(now(), v_cutoff) then
    raise exception 'past daily cutoff'
      using detail = to_char(date '2000-01-01' + v_cutoff, 'HH24:MI');
  end if;

  -- Location is required: refuse a scan without the scanner's GPS.
  if (p_scan_meta->>'latitude') is null or (p_scan_meta->>'longitude') is null then
    raise exception 'location required';
  end if;

  select u.full_name into v_student_name
  from   public.app_user u
  where  u.app_user_id = v_student_user;

  -- A session left open on an earlier day (past its own cutoff) is voided first,
  -- so it can't block today's time-in.
  perform public.void_overdue_sessions(p_enrollment_id);

  -- Guard: student must not already have an open session
  if exists (
    select 1 from public.attendance_session
    where  enrollment_id               = p_enrollment_id
      and  attendance_session_status_id = v_status_open
  ) then
    raise exception 'student already has an open attendance session';
  end if;

  -- CAS consume: the single authoritative validity check, plus fetch the
  -- server-stored generation metadata (the QR token itself no longer carries it).
  update public.qr_current_token
  set    is_consumed = true,
         consumed_at = now()
  where  enrollment_id = p_enrollment_id
    and  current_nonce = p_nonce
    and  is_consumed   = false
    and  expires_at    > now()
  returning generated_meta into v_meta;

  if not found then
    raise exception 'QR token is invalid, expired, or already used';
  end if;

  -- Rows written before this deploy have NULL meta: fraud rules R1-R3 below
  -- simply see no data and don't fire (never a false flag, never a blocked scan).
  v_meta := coalesce(v_meta, '{}'::jsonb);

  v_effective_at := now();
  v_at           := to_char(v_effective_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_manila_day   := (v_effective_at at time zone 'Asia/Manila')::date;

  v_gen_device  := nullif(v_meta->>'device_id', '');
  v_gen_dev_new := coalesce((v_meta->>'device_id_is_new')::boolean, false);
  v_gen_ip      := nullif(v_meta->>'ip_address', '')::inet;
  v_gen_devtype := nullif(v_meta->>'device_type', '');
  v_gen_browser := nullif(v_meta->>'browser', '');
  v_gen_os      := nullif(v_meta->>'os', '');
  v_gen_lat     := (v_meta->>'latitude')::numeric;
  v_gen_lng     := (v_meta->>'longitude')::numeric;
  v_gen_acc     := (v_meta->>'accuracy_meter')::numeric;
  v_scan_lat    := (p_scan_meta->>'latitude')::numeric;
  v_scan_lng    := (p_scan_meta->>'longitude')::numeric;
  v_scan_acc    := (p_scan_meta->>'accuracy_meter')::numeric;

  -- Location is required: the QR must carry the student's generation GPS
  -- (generateQrToken always stores it). The raise rolls back the consume above.
  if v_gen_lat is null or v_gen_lng is null then
    raise exception 'qr location missing';
  end if;

  -- ── Fraud rules R1–R3 + the offsite_time_in check run BEFORE inserting the new
  -- event so lookups can't self-match. Advisory only: they add reasons, never abort the scan.
  -- Only QR time-ins (source qr_scan) carry generated_* device meta — the
  -- source filter keeps seeded/manual events from ever matching.

  -- R1 device_changed: generated device differs from this student's previous QR time-in.
  select ae.attendance_event_id,
         ae.generated_device_id,
         ae.generated_ip_address,
         ae.generated_device_type,
         ae.generated_browser,
         ae.generated_os
  into   v_prev
  from   public.attendance_event ae
  join   public.enrollment e2 on e2.enrollment_id = ae.enrollment_id
  where  e2.student_user_id = v_student_user
    and  ae.attendance_event_type_id   = v_type_time_in
    and  ae.attendance_event_source_id = v_source_qr
  order by ae.effective_at desc
  limit 1;

  if found then  -- first-ever QR time-in never flags
    if v_gen_device is not null and not v_gen_dev_new and v_prev.generated_device_id is not null then
      -- both sides have an established device id: compare ids; UA drift alone never flags
      if v_gen_device <> v_prev.generated_device_id then
        v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
          'code', 'device_changed',
          'message', 'QR was generated on a different device than this student''s previous time-in.',
          'at', v_at,
          'meta', jsonb_build_object(
            'matched_by',      'device_id',
            'device_id',       v_gen_device,
            'prev_device_id',  v_prev.generated_device_id,
            'prev_event_id',   v_prev.attendance_event_id,
            'ip_address',      host(v_gen_ip),
            'prev_ip_address', host(v_prev.generated_ip_address))));
      end if;
    elsif (v_gen_devtype, v_gen_browser, v_gen_os) is distinct from
          (v_prev.generated_device_type, v_prev.generated_browser, v_prev.generated_os)
          and coalesce(v_gen_devtype, v_gen_browser, v_gen_os,
                       v_prev.generated_device_type, v_prev.generated_browser, v_prev.generated_os) is not null
    then
      -- fallback when a device id is missing/fresh on either side: coarse fingerprint
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
        'code', 'device_changed',
        'message', 'QR was generated on a different device than this student''s previous time-in.',
        'at', v_at,
        'meta', jsonb_build_object(
          'matched_by',       'fingerprint',
          'device_id_is_new', v_gen_dev_new,
          'prev_event_id',    v_prev.attendance_event_id,
          'ip_address',       host(v_gen_ip),
          'prev_ip_address',  host(v_prev.generated_ip_address))));
    end if;
  end if;

  -- R2 shared_device: same device generated a QR time-in for a DIFFERENT student
  -- today (Asia/Manila). Primary match = stored device ids equal. Heuristic
  -- fallback (only when the generating side has no established id, or the
  -- compared event has none): same IP AND same device_type+browser+os, all non-null.
  select jsonb_agg(jsonb_build_object(
           'session_id',    ae.attendance_session_id,
           'enrollment_id', e2.enrollment_id,
           'student_name',  u2.full_name,
           'matched_by',    case when v_gen_device is not null and ae.generated_device_id = v_gen_device
                                 then 'device_id' else 'ip_fingerprint' end))
  into   v_matches
  from   public.attendance_event ae
  join   public.enrollment e2 on e2.enrollment_id = ae.enrollment_id
  join   public.app_user   u2 on u2.app_user_id   = e2.student_user_id
  where  ae.attendance_event_type_id   = v_type_time_in
    and  ae.attendance_event_source_id = v_source_qr
    and  ae.attendance_session_id is not null
    and  (ae.effective_at at time zone 'Asia/Manila')::date = v_manila_day
    and  e2.student_user_id <> v_student_user   -- same student w/ 2 enrollments never self-matches
    and  (
          (v_gen_device is not null and ae.generated_device_id = v_gen_device)
          or
          ((v_gen_device is null or v_gen_dev_new or ae.generated_device_id is null)
            and v_gen_ip      is not null and ae.generated_ip_address  = v_gen_ip
            and v_gen_devtype is not null and ae.generated_device_type = v_gen_devtype
            and v_gen_browser is not null and ae.generated_browser     = v_gen_browser
            and v_gen_os      is not null and ae.generated_os          = v_gen_os)
        );

  if v_matches is not null then
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
      'code', 'shared_device',
      'message', 'The device that generated this QR also generated a time-in for '
                 || coalesce(v_matches->0->>'student_name', 'another student')
                 || case when jsonb_array_length(v_matches) > 1
                         then ' and ' || (jsonb_array_length(v_matches) - 1)::text || ' other student(s)'
                         else '' end
                 || ' today.',
      'at', v_at,
      'meta', jsonb_build_object(
        'matched_by', v_matches->0->>'matched_by',
        'device_id',  v_gen_device,
        'ip_address', host(v_gen_ip),
        'others',     v_matches)));
  end if;

  -- R3 scan_distance: generated GPS vs scanner GPS further apart than 200 m + both accuracies.
  if v_gen_lat is not null and v_gen_lng is not null
     and v_scan_lat is not null and v_scan_lng is not null then
    v_dist    := public.haversine_m(v_gen_lat, v_gen_lng, v_scan_lat, v_scan_lng);
    v_allowed := 200 + coalesce(v_gen_acc, 0) + coalesce(v_scan_acc, 0);
    if v_dist > v_allowed then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
        'code', 'scan_distance',
        'message', 'QR was generated ~' || round(v_dist)::int
                   || ' m from where it was scanned (allowed ~' || round(v_allowed)::int || ' m).',
        'at', v_at,
        'meta', jsonb_build_object('distance_m', round(v_dist)::int, 'allowed_m', round(v_allowed)::int)));
    end if;
  end if;

  -- offsite_time_in: the student's QR-generation GPS is off their site (assigned
  -- site if set, else any class site). No GPS or no sites → no flag.
  v_reason := public.offsite_flag_reason(
                'time_in', public.site_proximity(p_enrollment_id, v_gen_lat, v_gen_lng), v_at);
  if v_reason is not null then
    v_reasons := v_reasons || jsonb_build_array(v_reason);
  end if;

  -- Open the attendance session (flags included so the CHECK constraint holds)
  insert into public.attendance_session (
    enrollment_id,
    attendance_session_status_id,
    started_at,
    is_flagged,
    flag_reasons
  ) values (
    p_enrollment_id,
    v_status_open,
    v_effective_at,
    jsonb_array_length(v_reasons) > 0,
    v_reasons
  ) returning attendance_session_id into v_session_id;

  -- Append the immutable time-in event.
  -- The qr_nonce unique index is the hard replay backstop; map the violation cleanly.
  begin
    insert into public.attendance_event (
      enrollment_id,
      attendance_session_id,
      attendance_event_type_id,
      attendance_event_source_id,
      effective_at,
      recorded_by_user_id,
      qr_nonce,
      qr_signature,
      generated_at,
      generated_latitude,
      generated_longitude,
      generated_accuracy_meter,
      generated_device_type,
      generated_browser,
      generated_os,
      generated_ip_address,
      generated_device_id,
      scan_latitude,
      scan_longitude,
      scan_accuracy_meter,
      scanner_device_type,
      scanner_browser,
      scanner_os,
      scanner_ip_address,
      scanner_device_id
    ) values (
      p_enrollment_id,
      v_session_id,
      v_type_time_in,
      v_source_qr,
      v_effective_at,
      p_recorded_by,
      p_nonce,
      v_meta->>'signature',
      (v_meta->>'generated_at')::timestamptz,
      v_gen_lat,
      v_gen_lng,
      v_gen_acc,
      v_gen_devtype,
      v_gen_browser,
      v_gen_os,
      v_gen_ip,
      v_gen_device,
      v_scan_lat,
      v_scan_lng,
      v_scan_acc,
      p_scan_meta->>'device_type',
      p_scan_meta->>'browser',
      p_scan_meta->>'os',
      nullif(p_scan_meta->>'ip_address', '')::inet,
      nullif(p_scan_meta->>'device_id', '')
    );
  exception
    when unique_violation then
      raise exception 'QR nonce already recorded — replay detected';
  end;

  -- R2 retro-flag: the matched earlier session(s) of the other student(s).
  -- (attendance_event stays append-only — only the session rows are updated.)
  if v_matches is not null then
    update public.attendance_session s
    set    is_flagged   = true,
           flag_reasons = s.flag_reasons || jsonb_build_array(jsonb_build_object(
             'code', 'shared_device',
             'message', 'The device used for this time-in later generated a QR time-in for '
                        || coalesce(v_student_name, 'another student') || ' today.',
             'at', v_at,
             'meta', jsonb_build_object(
               'matched_by',          m.value->>'matched_by',
               'other_session_id',    v_session_id,
               'other_enrollment_id', p_enrollment_id,
               'device_id',           v_gen_device,
               'ip_address',          host(v_gen_ip))))
    from   jsonb_array_elements(v_matches) m
    where  s.attendance_session_id = (m.value->>'session_id')::uuid;
  end if;

  -- Deliberately no flag info in the return value — the scanner may be the accomplice.
  return jsonb_build_object(
    'event_type',      'time_in',
    'session_id',      v_session_id,
    'effective_at',    v_effective_at,
    'student_name',    v_student_name,
    'student_user_id', v_student_user
  );
end;
$$;

revoke execute on function public.record_attendance_scan(uuid, text, uuid, jsonb) from public;
revoke execute on function public.record_attendance_scan(uuid, text, uuid, jsonb) from anon;
revoke execute on function public.record_attendance_scan(uuid, text, uuid, jsonb) from authenticated;

-- ============================================================
-- 5. record_leader_time_in — leader self-opens their own session
--
--    p_enrollment_id: the leader's own enrollment (not a peer's).
--    p_actor:         the leader's user id (from the validated session).
--    Authz re-verified in SQL: p_actor must own p_enrollment_id with
--    is_student_leader = true and status active.
--    The off-site time-in check (offsite_time_in) judges the leader's own GPS
--    (p_meta) against their site via site_proximity(); advisory only.
--    Location is required (Concern 1, Decision 2): no GPS in p_meta →
--    'location required'; no flag is created for a missing location.
--    Daily cutoff (Concern 2 Step 4): after today's cutoff → 'past daily cutoff'
--    (DETAIL = HH24:MI), checked before the location check; stale open sessions
--    are voided before the open-session guard.
-- ============================================================
create or replace function public.record_leader_time_in(
  p_enrollment_id uuid,
  p_actor         uuid,
  p_meta          jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_type_time_in   uuid;
  v_source_leader  uuid;
  v_status_open    uuid;
  v_active_status  uuid;
  v_session_id     uuid;
  v_effective_at   timestamptz;
  v_at             text;
  v_reasons        jsonb := '[]'::jsonb;
  v_reason         jsonb;
  v_cutoff         time;
begin
  select attendance_event_type_id     into v_type_time_in  from public.attendance_event_type     where code = 'time_in';
  select attendance_event_source_id   into v_source_leader  from public.attendance_event_source   where code = 'self_leader';
  select attendance_session_status_id into v_status_open   from public.attendance_session_status where code = 'open';
  select enrollment_status_id         into v_active_status  from public.enrollment_status          where code = 'active';

  -- Serialize and authz in one step: lock + verify ownership + leader flag
  perform 1
  from   public.enrollment e
  where  e.enrollment_id       = p_enrollment_id
    and  e.student_user_id     = p_actor
    and  e.is_student_leader   = true
    and  e.enrollment_status_id = v_active_status
  for update;

  if not found then
    raise exception 'actor does not own this enrollment or is not an active leader';
  end if;

  -- Daily cutoff (Business Rule #1; Concern 2 Step 4): no time-in after today's
  -- cutoff. Checked before the location check (a refused time-in needs no GPS)
  -- so the leader isn't asked for GPS to hear "closed". DETAIL = the cutoff ("HH24:MI"),
  -- which the app puts in its message.
  select s.daily_cutoff_time into v_cutoff
  from   public.enrollment e
  join   public.section    s on s.section_id = e.section_id
  where  e.enrollment_id = p_enrollment_id;

  if now() > public.section_cutoff_at(now(), v_cutoff) then
    raise exception 'past daily cutoff'
      using detail = to_char(date '2000-01-01' + v_cutoff, 'HH24:MI');
  end if;

  -- Location is required: refuse a time-in without the leader's GPS.
  if (p_meta->>'latitude') is null or (p_meta->>'longitude') is null then
    raise exception 'location required';
  end if;

  -- A session left open on an earlier day (past its own cutoff) is voided first,
  -- so it can't block today's time-in.
  perform public.void_overdue_sessions(p_enrollment_id);

  -- Guard: must not already have an open session on this enrollment
  if exists (
    select 1 from public.attendance_session
    where  enrollment_id               = p_enrollment_id
      and  attendance_session_status_id = v_status_open
  ) then
    raise exception 'already has an open attendance session';
  end if;

  v_effective_at := now();
  v_at           := to_char(v_effective_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  -- offsite_time_in: the leader's own GPS is off their site (assigned site if set,
  -- else any class site). No GPS or no sites → no flag.
  v_reason := public.offsite_flag_reason(
                'time_in',
                public.site_proximity(p_enrollment_id,
                                      (p_meta->>'latitude')::numeric,
                                      (p_meta->>'longitude')::numeric),
                v_at);
  if v_reason is not null then
    v_reasons := v_reasons || jsonb_build_array(v_reason);
  end if;

  -- Flags included so the CHECK constraint (is_flagged = reasons non-empty) holds.
  insert into public.attendance_session (
    enrollment_id,
    attendance_session_status_id,
    started_at,
    is_flagged,
    flag_reasons
  ) values (
    p_enrollment_id,
    v_status_open,
    v_effective_at,
    jsonb_array_length(v_reasons) > 0,
    v_reasons
  ) returning attendance_session_id into v_session_id;

  insert into public.attendance_event (
    enrollment_id,
    attendance_session_id,
    attendance_event_type_id,
    attendance_event_source_id,
    effective_at,
    recorded_by_user_id,
    scan_latitude,
    scan_longitude,
    scan_accuracy_meter,
    scanner_device_type,
    scanner_browser,
    scanner_os,
    scanner_ip_address,
    scanner_device_id
  ) values (
    p_enrollment_id,
    v_session_id,
    v_type_time_in,
    v_source_leader,
    v_effective_at,
    p_actor,
    (p_meta->>'latitude')::numeric,
    (p_meta->>'longitude')::numeric,
    (p_meta->>'accuracy_meter')::numeric,
    p_meta->>'device_type',
    p_meta->>'browser',
    p_meta->>'os',
    nullif(p_meta->>'ip_address', '')::inet,
    nullif(p_meta->>'device_id', '')
  );

  return jsonb_build_object(
    'event_type',   'time_in',
    'session_id',   v_session_id,
    'effective_at', v_effective_at
  );
end;
$$;

revoke execute on function public.record_leader_time_in(uuid, uuid, jsonb) from public;
revoke execute on function public.record_leader_time_in(uuid, uuid, jsonb) from anon;
revoke execute on function public.record_leader_time_in(uuid, uuid, jsonb) from authenticated;

-- ============================================================
-- 6. record_self_time_out — student or leader closes their own open session
--
--    p_source_code: 'self_student' or 'self_leader'
--    Authz per source:
--      self_student → p_actor must own the enrollment (any enrolled student)
--      self_leader  → p_actor must own the enrollment AND be an active leader
--    CAS close: UPDATE ... WHERE status = open; 0 rows → no open session.
--    Location is required (Concern 1, Decision 2): no GPS in p_meta →
--    'location required'; no flag is created for a missing location.
--    Past the session's daily cutoff (Concern 2 Step 4) → the session is voided
--    and returned as {event_type:'voided', session_id, cutoff_at}; checked
--    before the location check.
-- ============================================================
create or replace function public.record_self_time_out(
  p_enrollment_id uuid,
  p_actor         uuid,
  p_source_code   text,
  p_meta          jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_type_time_out  uuid;
  v_type_time_in   uuid;
  v_source_id      uuid;
  v_status_open    uuid;
  v_status_closed  uuid;
  v_active_status  uuid;
  v_session_id     uuid;
  v_open_session   uuid;
  v_effective_at   timestamptz;
  v_rows_closed    int;
  v_lat            numeric;
  v_lng            numeric;
  v_at             text;
  v_reasons        jsonb := '[]'::jsonb;
  v_reason         jsonb;
  v_actor_device   text;
  v_actor_dev_new  boolean;
  v_actor_devtype  text;
  v_actor_browser  text;
  v_actor_os       text;
  v_tin            record;
  v_cutoff_at      timestamptz;
begin
  if p_source_code not in ('self_student', 'self_leader') then
    raise exception 'invalid source code: %', p_source_code;
  end if;

  select attendance_event_type_id     into v_type_time_out  from public.attendance_event_type     where code = 'time_out';
  select attendance_event_type_id     into v_type_time_in   from public.attendance_event_type     where code = 'time_in';
  select attendance_event_source_id   into v_source_id      from public.attendance_event_source   where code = p_source_code;
  select attendance_session_status_id into v_status_open    from public.attendance_session_status where code = 'open';
  select attendance_session_status_id into v_status_closed  from public.attendance_session_status where code = 'closed';
  select enrollment_status_id         into v_active_status  from public.enrollment_status          where code = 'active';

  -- Authz + lock: verify actor owns this enrollment (+ leader flag if self_leader)
  if p_source_code = 'self_student' then
    perform 1
    from   public.enrollment e
    where  e.enrollment_id   = p_enrollment_id
      and  e.student_user_id = p_actor
    for update;
  else
    perform 1
    from   public.enrollment e
    where  e.enrollment_id       = p_enrollment_id
      and  e.student_user_id     = p_actor
      and  e.is_student_leader   = true
      and  e.enrollment_status_id = v_active_status
    for update;
  end if;

  if not found then
    raise exception 'actor is not authorised to close this enrollment';
  end if;

  -- Resolve the open session up front so the flag rules can reference it, and
  -- the instant its class's cutoff falls on the Manila day it started (Business
  -- Rule #1).
  select att.attendance_session_id,
         public.section_cutoff_at(att.started_at, s.daily_cutoff_time)
    into v_open_session, v_cutoff_at
  from   public.attendance_session att
  join   public.enrollment e on e.enrollment_id = att.enrollment_id
  join   public.section    s on s.section_id   = e.section_id
  where  att.enrollment_id                = p_enrollment_id
    and  att.attendance_session_status_id = v_status_open
  order by att.started_at desc
  limit 1;

  if v_open_session is null then
    raise exception 'no open attendance session found for this enrollment';
  end if;

  -- Past its cutoff (Concern 2 Step 4): a late time-out is not credited; the
  -- session is voided (0 hours) like the cron would. Checked before the location
  -- check (a void needs no GPS). RETURNED, not raised: a raise would roll the
  -- void back.
  if now() > v_cutoff_at then
    perform public.void_overdue_sessions(p_enrollment_id);
    return jsonb_build_object(
      'event_type', 'voided',
      'session_id', v_open_session,
      'cutoff_at',  v_cutoff_at);
  end if;

  -- Location is required: refuse a time-out without the actor's GPS.
  if (p_meta->>'latitude') is null or (p_meta->>'longitude') is null then
    raise exception 'location required';
  end if;

  v_effective_at := now();
  v_at           := to_char(v_effective_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

  -- offsite_time_out (Business Rule #2): the reported GPS point is off the student's
  -- site (assigned site if set, else any class site — see site_proximity). Advisory
  -- only — the session still closes and counts. No GPS or no sites → no flag.
  v_lat := (p_meta->>'latitude')::numeric;
  v_lng := (p_meta->>'longitude')::numeric;
  v_reason := public.offsite_flag_reason(
                'time_out', public.site_proximity(p_enrollment_id, v_lat, v_lng), v_at);
  if v_reason is not null then
    v_reasons := v_reasons || jsonb_build_array(v_reason);
  end if;

  -- R4 timeout_device_mismatch: the time-out actor's device differs from the device
  -- that OPENED the session (generated_device_id for QR time-ins, scanner_device_id
  -- for leader self time-ins). Catches "friend times me out after I leave early".
  v_actor_device  := nullif(p_meta->>'device_id', '');
  v_actor_dev_new := coalesce((p_meta->>'device_id_is_new')::boolean, false);
  v_actor_devtype := nullif(p_meta->>'device_type', '');
  v_actor_browser := nullif(p_meta->>'browser', '');
  v_actor_os      := nullif(p_meta->>'os', '');

  select ae.attendance_event_id,
         coalesce(ae.generated_device_id,   ae.scanner_device_id)   as ref_device,
         coalesce(ae.generated_device_type, ae.scanner_device_type) as ref_devtype,
         coalesce(ae.generated_browser,     ae.scanner_browser)     as ref_browser,
         coalesce(ae.generated_os,          ae.scanner_os)          as ref_os
  into   v_tin
  from   public.attendance_event ae
  where  ae.attendance_session_id    = v_open_session
    and  ae.attendance_event_type_id = v_type_time_in
  order by ae.recorded_at desc
  limit 1;

  if found then  -- sessions without a time-in event (manual adds) are skipped
    if v_actor_device is not null and not v_actor_dev_new and v_tin.ref_device is not null then
      if v_actor_device <> v_tin.ref_device then
        v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
          'code', 'timeout_device_mismatch',
          'message', 'Timed out from a different device than the one used at time-in.',
          'at', v_at,
          'meta', jsonb_build_object(
            'matched_by',        'device_id',
            'actor_device_id',   v_actor_device,
            'time_in_device_id', v_tin.ref_device,
            'time_in_event_id',  v_tin.attendance_event_id,
            'ip_address',        nullif(p_meta->>'ip_address', ''))));
      end if;
    elsif (v_actor_devtype, v_actor_browser, v_actor_os) is distinct from
          (v_tin.ref_devtype, v_tin.ref_browser, v_tin.ref_os)
          and coalesce(v_actor_devtype, v_actor_browser, v_actor_os,
                       v_tin.ref_devtype, v_tin.ref_browser, v_tin.ref_os) is not null
    then
      v_reasons := v_reasons || jsonb_build_array(jsonb_build_object(
        'code', 'timeout_device_mismatch',
        'message', 'Timed out from a different device than the one used at time-in.',
        'at', v_at,
        'meta', jsonb_build_object(
          'matched_by',       'fingerprint',
          'device_id_is_new', v_actor_dev_new,
          'time_in_event_id', v_tin.attendance_event_id,
          'ip_address',       nullif(p_meta->>'ip_address', ''))));
    end if;
  end if;

  -- CAS close: status predicate keeps the race guard.
  update public.attendance_session
  set    attendance_session_status_id = v_status_closed,
         ended_at                     = v_effective_at,
         is_flagged                   = is_flagged or (jsonb_array_length(v_reasons) > 0),
         flag_reasons                 = flag_reasons || v_reasons
  where  attendance_session_id        = v_open_session
    and  attendance_session_status_id = v_status_open
  returning attendance_session_id into v_session_id;

  get diagnostics v_rows_closed = row_count;
  if v_rows_closed = 0 then
    raise exception 'no open attendance session found for this enrollment';
  end if;

  insert into public.attendance_event (
    enrollment_id,
    attendance_session_id,
    attendance_event_type_id,
    attendance_event_source_id,
    effective_at,
    recorded_by_user_id,
    scan_latitude,
    scan_longitude,
    scan_accuracy_meter,
    scanner_device_type,
    scanner_browser,
    scanner_os,
    scanner_ip_address,
    scanner_device_id
  ) values (
    p_enrollment_id,
    v_session_id,
    v_type_time_out,
    v_source_id,
    v_effective_at,
    p_actor,
    v_lat,
    v_lng,
    (p_meta->>'accuracy_meter')::numeric,
    p_meta->>'device_type',
    p_meta->>'browser',
    p_meta->>'os',
    nullif(p_meta->>'ip_address', '')::inet,
    v_actor_device
  );

  return jsonb_build_object(
    'event_type',   'time_out',
    'session_id',   v_session_id,
    'effective_at', v_effective_at
  );
end;
$$;

revoke execute on function public.record_self_time_out(uuid, uuid, text, jsonb) from public;
revoke execute on function public.record_self_time_out(uuid, uuid, text, jsonb) from anon;
revoke execute on function public.record_self_time_out(uuid, uuid, text, jsonb) from authenticated;

-- ============================================================
-- 7. Adviser / admin dashboard read RPCs
--    (Originally created ad hoc in the SQL editor; captured here.)
--
--    Security model — mirrors get_leader_section_dashboard above:
--      * SECURITY DEFINER + caller guard: the caller must be the
--        adviser themselves (auth.uid() = p_adviser_user_id) or an
--        admin. Without this, these were callable by anon with ANY
--        adviser id, leaking every section's roster + PII.
--      * SET search_path = public, pg_temp.
--      * EXECUTE revoked from anon/public, granted to authenticated.
--      * Lookup IDs resolved by code (no hardcoded UUIDs).
-- ============================================================

-- get_adviser_dashboard_data — roster + completion stats per section
--
-- ⚠️ SUPERSEDED BY 0008_appeal_status_pending.sql: that later migration drops
-- and recreates this function with a different signature (adds `is_active` and
-- `term_start_date`, and removes the synthetic "All Active Classes" row). The
-- definition below is the ORIGINAL and is intentionally left as-is for history,
-- but the LIVE/effective shape is the 0008 one — `app/facilitator/dashboard`
-- reads `is_active` / `term_start_date`. Do not reason about this function from
-- the body below; edit the 0008 copy instead.
create or replace function public.get_adviser_dashboard_data(p_adviser_user_id uuid)
returns table(
  section_id uuid, section_name text, total integer, pending integer,
  completed integer, completion_pct numeric, on_track integer,
  at_risk integer, students jsonb
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_name text;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s dashboard';
  end if;

  select full_name into v_adviser_name from app_user where app_user_id = p_adviser_user_id;

  return query
  with student_minutes as (
    select
      e.enrollment_id,
      e.section_id,
      coalesce(sum(att.duration_minute), 0) as total_minutes
    from enrollment e
    left join attendance_session att
      on att.enrollment_id = e.enrollment_id
      and att.attendance_session_status_id not in (
            select attendance_session_status_id from attendance_session_status
            where code in ('voided', 'open')
          )
    where e.enrollment_status_id in (
            select enrollment_status_id from enrollment_status where code in ('active', 'completed')
          )
    group by e.enrollment_id, e.section_id
  ),
  section_stats as (
    select
      s.section_id,
      public.class_label(s.course_code, v_adviser_name, t.school_year) as section_name,
      t.is_active as term_is_active,
      s.required_hour_total,
      count(sm.enrollment_id)::integer as total,
      count(sm.enrollment_id) filter (where sm.total_minutes::numeric >= s.required_hour_total*60)::integer as completed,
      count(sm.enrollment_id) filter (where ((now()::date - t.start_date)::numeric/nullif((t.end_date - t.start_date), 0)*100 - (sm.total_minutes::numeric/nullif(s.required_hour_total*60, 0)*100) <= 20))::integer as on_track,
      count(sm.enrollment_id) filter (where ((now()::date - t.start_date)::numeric/nullif((t.end_date - t.start_date), 0)*100 - (sm.total_minutes::numeric/nullif(s.required_hour_total*60, 0)*100) > 20))::integer as at_risk,
      jsonb_agg(json_build_object('name', u.full_name, 'pct', least(round(sm.total_minutes::numeric/nullif(s.required_hour_total*60, 0)*100), 100))) as students
    from section s
    join student_minutes sm on sm.section_id = s.section_id
    join term t on t.term_id = s.term_id
    join enrollment e on e.section_id = s.section_id and e.enrollment_id = sm.enrollment_id
    join app_user u on u.app_user_id = e.student_user_id
    where s.adviser_user_id = p_adviser_user_id
      and e.enrollment_status_id in (
            select enrollment_status_id from enrollment_status where code in ('active', 'completed')
          )
    group by s.section_id, s.course_code, s.required_hour_total, t.school_year, t.is_active
  ),
  pending_appeals as (
    select
      e.section_id,
      count(*)::integer as pending
    from appeal appe
    join enrollment e on e.enrollment_id = appe.enrollment_id
    join section s on s.section_id = e.section_id
    join term t on t.term_id = s.term_id
    where appe.appeal_status_id in (
            select appeal_status_id from appeal_status where code in ('pending', 'under_review')
          )
      and t.is_active = true
      and s.adviser_user_id = p_adviser_user_id
      and e.enrollment_status_id = (
            select enrollment_status_id from enrollment_status where code = 'active'
          )
    group by e.section_id
  ),
  all_classes as (
    select
      null::uuid as section_id,
      'All Classes'::text as section_name,
      (select sum(ss.total) from section_stats ss)::integer as total,
      (select coalesce(sum(pa.pending), 0) from pending_appeals pa)::integer as pending,
      (select sum(ss.completed) from section_stats ss)::integer as completed,
      least(round((select sum(ss.completed)::numeric from section_stats ss) / nullif((select sum(ss.total) from section_stats ss), 0) * 100, 2), 100) as completion_pct,
      (select sum(ss.on_track) from section_stats ss)::integer as on_track,
      (select sum(ss.at_risk) from section_stats ss)::integer as at_risk,
      (select jsonb_agg(student) from section_stats ss2, lateral jsonb_array_elements(ss2.students) as student) as students
  ),
  all_active_classes as (
    select
      null::uuid as section_id,
      'All Active Classes'::text as section_name,
      (select coalesce(sum(ss.total), 0) from section_stats ss where ss.term_is_active)::integer as total,
      (select coalesce(sum(pa.pending), 0) from pending_appeals pa)::integer as pending,
      (select coalesce(sum(ss.completed), 0) from section_stats ss where ss.term_is_active)::integer as completed,
      least(round((select sum(ss.completed)::numeric from section_stats ss where ss.term_is_active) / nullif((select sum(ss.total) from section_stats ss where ss.term_is_active), 0) * 100, 2), 100) as completion_pct,
      (select coalesce(sum(ss.on_track), 0) from section_stats ss where ss.term_is_active)::integer as on_track,
      (select coalesce(sum(ss.at_risk), 0) from section_stats ss where ss.term_is_active)::integer as at_risk,
      (select jsonb_agg(student) from section_stats ss2, lateral jsonb_array_elements(ss2.students) as student where ss2.term_is_active) as students
  )
  select
    ss.section_id,
    ss.section_name,
    ss.total,
    coalesce(pa.pending, 0) as pending,
    ss.completed,
    least(round((ss.completed::numeric/nullif(ss.total,0)*100), 2), 100) as completion_pct,
    ss.on_track,
    ss.at_risk,
    ss.students
  from section_stats ss
  left join pending_appeals pa on pa.section_id = ss.section_id
  union all
  select * from all_classes
  union all
  select * from all_active_classes;
end;
$function$;

-- get_sections — active-term sections for an adviser
create or replace function public.get_sections(p_adviser_user_id uuid)
returns table(id uuid, name text)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_name text;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s sections';
  end if;

  select full_name into v_adviser_name from app_user where app_user_id = p_adviser_user_id;

  return query
  select s.section_id, public.class_label(s.course_code, v_adviser_name, t.school_year)
  from section s
  join term t on t.term_id = s.term_id
  where s.adviser_user_id = p_adviser_user_id
  order by t.start_date desc;
end;
$function$;

-- get_adviser_recent_activity — last 7 days of audit activity for the adviser
--
-- Reconciled 2026-07 against live drift: the deployed function had been
-- hand-edited to return a human-readable "X mins/hours/days ago" string
-- (created_at_hours) instead of this migration's raw created_at timestamptz —
-- app/facilitator/dashboard/page.tsx reads `item.created_at_hours`, so the
-- live shape is the one the app actually needs. That hand-edit also dropped
-- the auth.uid() guard below (any signed-in user could read any adviser's
-- activity feed) and the pinned search_path. This version keeps the live
-- return shape and formatting logic, restores the guard, and pins search_path.
create or replace function public.get_adviser_recent_activity(p_adviser_user_id uuid)
returns table(summary text, created_at_hours text)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s activity';
  end if;

  return query
  select
    ar.summary,
    case
      when extract(epoch from (now() - ar.created_at)) < 3600 then
        floor(extract(epoch from (now() - ar.created_at)) / 60)::text ||
        case
          when floor(extract(epoch from (now() - ar.created_at)) / 60) = 1 then ' min ago'
          else ' mins ago'
        end
      when extract(epoch from (now() - ar.created_at)) > 86400 then
        floor(extract(epoch from (now() - ar.created_at)) / 86400)::text ||
        case
          when floor(extract(epoch from (now() - ar.created_at)) / 86400) = 1 then ' day ago'
          else ' days ago'
        end
      else
        floor(extract(epoch from (now() - ar.created_at)) / 3600)::text ||
        case
          when floor(extract(epoch from (now() - ar.created_at)) / 3600) = 1 then ' hour ago'
          else ' hours ago'
        end
    end as created_at_hours
  from public.audit_log_readable ar
  join app_user au on au.app_user_id = ar.app_user_id
  where ar.created_at >= now() - interval '7 days'
    and au.app_user_id = p_adviser_user_id;
end;
$function$;

-- ------------------------------------------------------------
-- Facilitator "My Students" / dashboard drift RPCs (Rows 108 + 109).
--   get_active_sem, get_students_stats, get_my_students,
--   update_attendance_session.
--   Originally created ad hoc in the SQL editor and left anon-executable
--   with a client-trusted p_adviser_user_id (IDOR). Captured here with the
--   same hardening as the adviser RPCs above: caller guard
--   (auth.uid() = p_adviser_user_id OR app_is_admin()), pinned search_path,
--   lookup IDs resolved by code (no hardcoded UUIDs), and EXECUTE revoked
--   from anon/public + granted to authenticated (see loop below).
--   get_my_students returns sais_id for the facilitator roster (Row 115).
-- ------------------------------------------------------------

-- get_active_sem — active-term end date + "days left" per adviser section
--
-- Reconciled 2026-07 against live drift: the deployed function had grown two
-- extra return columns (holidays, deadlines — jsonb arrays consumed by the
-- Calendar component on app/facilitator/dashboard/page.tsx) and an
-- `and t.is_active = true` filter that this migration never had. The guard
-- itself was already present live; only search_path was missing there. This
-- version keeps the live return shape/filter and pins search_path.
-- 2026-12-11: "days left" counts from today in Manila (the DB clock zone is UTC).
create or replace function public.get_active_sem(p_adviser_user_id uuid)
returns table(
  section_id uuid, section_name text, sem_end_date date, remaining_days text,
  holidays jsonb, deadlines jsonb
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_name text;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s active term';
  end if;

  select full_name into v_adviser_name from app_user where app_user_id = p_adviser_user_id;

  return query
  select
    s.section_id,
    public.class_label(s.course_code, v_adviser_name, t.school_year) as section_name,
    t.end_date as sem_end_date,
    case
      when (t.end_date - (now() at time zone 'Asia/Manila')::date) <= 0 then 'Semester ended'
      else
        (t.end_date - (now() at time zone 'Asia/Manila')::date)::text ||
        case
          when (t.end_date - (now() at time zone 'Asia/Manila')::date) = 1 then ' day left'
          else ' days left'
        end
    end as remaining_days,
    coalesce(
      (select jsonb_agg(jsonb_build_object('name', h.name, 'date', h.holiday_date) order by h.holiday_date)
       from holiday h
       where h.term_id = t.term_id),
      '[]'::jsonb
    ) as holidays,
    coalesce(
      (select jsonb_agg(jsonb_build_object('name', 'Deadline of ' || f.title, 'date', f.due_date) order by f.due_date)
       from form_requirement f
       where f.section_id = s.section_id),
      '[]'::jsonb
    ) as deadlines
  from section s
  join term t on t.term_id = s.term_id
  where s.adviser_user_id = p_adviser_user_id
    and t.is_active = true;
end;
$function$;

-- get_students_stats — per-section completion + pending-request counts
-- 'pending' is the live open-appeal code; 'open' kept as a superset so a
-- fresh migration DB (which seeds 'open') counts the same appeals. See the
-- appeal_status seed drift note.
-- Captured from live 2026-12-13: In Progress = some hours but not done, the same
-- rule as My Students' list filter.
create or replace function public.get_students_stats(p_adviser_user_id uuid)
returns table(section_id uuid, section_name text, total integer, completed integer, in_progress integer, pending_request integer)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_name text;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s student stats';
  end if;

  select full_name into v_adviser_name from app_user where app_user_id = p_adviser_user_id;

  return query
  with student_minutes as (
    select
      e.enrollment_id,
      e.section_id,
      coalesce(sum(att.duration_minute), 0) as total_minutes
    from enrollment e
    left join attendance_session att
      on att.enrollment_id = e.enrollment_id
      and att.attendance_session_status_id not in (
            select attendance_session_status_id from attendance_session_status
            where code in ('voided', 'open', 'under_appeal')
          )
    where e.enrollment_status_id = (
            select enrollment_status_id from enrollment_status where code = 'active'
          )
    group by e.enrollment_id, e.section_id
  ),
  pending_requests as (
    select
      e.section_id,
      count(*)::integer as pending
    from appeal appe
    join enrollment e on e.enrollment_id = appe.enrollment_id
    where appe.appeal_status_id in (
            select appeal_status_id from appeal_status
            where code in ('pending', 'open', 'under_review')
          )
    group by e.section_id
  ),
  section_stats as (
    select
      s.section_id,
      public.class_label(s.course_code, v_adviser_name, t.school_year) as section_name,
      count(sm.enrollment_id)::integer as total,
      count(sm.enrollment_id) filter (where sm.total_minutes::numeric >= s.required_hour_total * 60)::integer as completed,
      count(sm.enrollment_id) filter (where sm.total_minutes::numeric > 0 and sm.total_minutes::numeric < s.required_hour_total * 60)::integer as in_progress,
      coalesce(max(pa.pending), 0)::integer as pending_request
    from section s
    join student_minutes sm on sm.section_id = s.section_id
    join term t on t.term_id = s.term_id
    left join pending_requests pa on pa.section_id = s.section_id
    where s.adviser_user_id = p_adviser_user_id
      and t.is_active = true
    group by s.section_id, s.course_code, t.school_year
  ),
  all_sections as (
    select
      null::uuid as section_id,
      'All Sections'::text as section_name,
      coalesce(sum(ss.total), 0)::integer as total,
      coalesce(sum(ss.completed), 0)::integer as completed,
      coalesce(sum(ss.in_progress), 0)::integer as in_progress,
      coalesce(sum(ss.pending_request), 0)::integer as pending_request
    from section_stats ss
  )
  select * from all_sections
  union all
  select * from section_stats;
end;
$function$;

-- get_my_students — roster with logged hours, status, sessions, SAIS ID
-- Reconciled 2026-07-12: the live definition (no auth guard, hardcoded lookup
-- UUIDs, bare course_code, missing enrollment_id/is_student_leader/
-- completion_percentage/section_geofence_id, and student_sessions that dropped
-- voided/open sessions) had drifted from this file. This version restores the
-- columns the facilitator My Students page actually consumes (enrollment_id,
-- is_student_leader, completion_percentage, section_geofence_id, and the full
-- session object incl. statusId/status/isFlagged/flagReasons/locations/geofence).
--
-- Rebuilt 2026-12-10 (Concern 1, Step 4). Live had drifted again (a hand-applied
-- older copy: no auth guard, anon-executable, no pinned search_path, hardcoded
-- lookup UUIDs, student_email but no student_avatar_url); this file had the guard
-- but not student_email. Now:
--   • guard + pinned search_path + code-based lookups; EXECUTE for authenticated only
--   • returns BOTH student_email and student_avatar_url (the page uses both)
--   • section_name = the bare course code (e.g. "NSTP 2 CWTS"), as live showed —
--     Charles's decision 2026-12-10: My Students' CSV export calls this column
--     "Course Code" and names the file after it, so class_label() is not used here
--   • sessions are built from attendance_session_details(), keeping every key the
--     page reads (id, date, timeIn, timeOut, hours, statusId, status, isFlagged,
--     flagReasons) and adding voidReason, resolutionNote,
--     timeInDetail, timeOutDetail and sites. The three detail keys are passed
--     through in attendance_session_details' own (snake_case) shape — TS types in
--     lib/attendance/session-detail.ts. Staff data (device ids, IPs, scanner): this
--     RPC is facilitator/admin-only (guard above).
--   • Concern 1 Step 9 (2026-12-11): also flagHistory (cleared flags, with the
--     clearer's name) and requests (appeals linked to the session), both straight
--     from attendance_session_details, for the facilitator's Session details pop-up
--     (lib/attendance/staff-session.ts). Additive jsonb keys: no drop needed.
--   • 2026-12-12 (Concern 1, Step 15): the legacy session keys locations + geofence
--     (raw event GPS and the assigned site, read only by the removed
--     components/shared/Map.tsx) are gone; timeInDetail / timeOutDetail / sites
--     carry the same data. Same return type, so applied live with create or replace.
-- create or replace cannot change a return type, so adding a column requires a
-- drop before recreating.
drop function if exists public.get_my_students(uuid);

create or replace function public.get_my_students(p_adviser_user_id uuid)
returns table(
  section_id uuid, section_name text, enrollment_id uuid, student_name text,
  student_avatar_url text,
  is_student_leader boolean, student_number text, student_email text, sais_id numeric,
  section_geofence_id uuid, site_location text, program text, classification text,
  status text, hours_logged numeric, total_hours integer,
  completion_percentage numeric, sessions jsonb
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $function$
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s students';
  end if;

  return query
  with student_minutes as (
    select
      e.enrollment_id,
      coalesce(sum(att.duration_minute), 0) as total_minutes
    from enrollment e
    left join attendance_session att
      on att.enrollment_id = e.enrollment_id
      and att.attendance_session_status_id not in (
            select attendance_session_status_id from attendance_session_status
            where code in ('voided', 'open')
          )
    where e.enrollment_status_id = (
            select enrollment_status_id from enrollment_status where code = 'active'
          )
    group by e.enrollment_id
  )
  select
    s.section_id,
    s.course_code as section_name,
    e.enrollment_id as enrollment_id,
    u.full_name as student_name,
    u.avatar_url as student_avatar_url,
    e.is_student_leader as is_student_leader,
    u.student_number as student_number,
    u.email::text as student_email,
    u.sais_id::numeric as sais_id,
    g.section_geofence_id as section_geofence_id,
    g.label as site_location,
    p.name as program,
    sc.name as classification,
    case
      when round(coalesce(sm.total_minutes, 0) / 60.0, 2) >= s.required_hour_total then 'Completed'
      when round(coalesce(sm.total_minutes, 0) / 60.0, 2) > 0 then 'In Progress'
      else 'Not Started'
    end as status,
    round(coalesce(sm.total_minutes, 0) / 60.0, 2) as hours_logged,
    s.required_hour_total as total_hours,
    least(round((coalesce(sm.total_minutes, 0) / 60.0) / nullif(s.required_hour_total, 0) * 100, 2), 100) as completion_percentage,
    ss.sessions
  from section s
    join term t on t.term_id = s.term_id
    join enrollment e on e.section_id = s.section_id
    left join student_minutes sm on sm.enrollment_id = e.enrollment_id
    cross join lateral (
      -- One element per session, oldest first (attendance_session_details' order).
      select coalesce(jsonb_agg(
               jsonb_build_object(
                 'id',          d->'session_id',
                 'date',        to_char(a.started_at at time zone 'Asia/Manila', 'Mon DD, YYYY'),
                 'timeIn',      to_char(a.started_at at time zone 'Asia/Manila', 'HH12:MI AM'),
                 'timeOut',     to_char(a.ended_at   at time zone 'Asia/Manila', 'HH12:MI AM'),
                 'hours',       d->'hours',
                 'statusId',    d->'status_id',
                 'status',      d->'status',
                 'isFlagged',   d->'is_flagged',
                 'flagReasons', d->'flag_reasons',
                 'voidReason',     d->'void_reason',
                 'resolutionNote', d->'resolution_note',
                 'timeInDetail',   d->'time_in',
                 'timeOutDetail',  d->'time_out',
                 'sites',          d->'sites',
                 'flagHistory',    d->'flag_history',
                 'requests',       d->'requests'
               )
               order by x.ord
             ), '[]'::jsonb) as sessions
      from jsonb_array_elements(public.attendance_session_details(e.enrollment_id))
             with ordinality as x(d, ord)
      join attendance_session a on a.attendance_session_id = (x.d->>'session_id')::uuid
    ) ss
    join app_user u on u.app_user_id = e.student_user_id
    left join section_geofence g on g.section_geofence_id = e.assigned_geofence_id
    left join program p on p.program_id = e.program_id
    left join student_classification sc on sc.student_classification_id = e.student_classification_id
  where s.adviser_user_id = p_adviser_user_id
    and s.section_status_id = (
          select section_status_id from section_status where code = 'active'
        )
    and t.is_active = true
    and e.enrollment_status_id = (
          select enrollment_status_id from enrollment_status where code = 'active'
        )
  order by u.full_name;
end;
$function$;

-- The old 5-arg update_attendance_session overload (no correction-event write) is dead:
-- both callers use the 7-arg form. Dropped 2026-07-10 (Business Rule #5).
drop function if exists public.update_attendance_session(uuid, uuid, date, time, time);

-- Drop the dead 6-arg update overload (unused; the Edit Session UI always sends void_reason).
drop function if exists public.update_attendance_session(uuid, uuid, date, time, time, uuid);

-- update_attendance_session (7-arg) — the overload the Edit Session UI actually calls
-- (status id + void reason). Reconciled from a live-only ad-hoc definition that had NO
-- caller guard (trusted p_adviser_user_id -> IDOR) and no pinned search_path. Now guarded
-- and search_path-pinned, and it writes an append-only correction/adviser_manual event so
-- every time edit leaves an audit trail (Business Rule #5).
create or replace function public.update_attendance_session(
  p_attendance_session_id uuid,
  p_adviser_user_id uuid,
  p_session_date date,
  p_time_in time without time zone,
  p_time_out time without time zone,
  p_attendance_session_status_id uuid,
  p_void_reason text
)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_enrollment_id   uuid;
  v_event_source_id uuid;
  v_event_type_id   uuid;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to edit this session';
  end if;

  select att.enrollment_id into v_enrollment_id
  from attendance_session att
  join enrollment e on e.enrollment_id = att.enrollment_id
  join section s on s.section_id = e.section_id
  where att.attendance_session_id = p_attendance_session_id
    and s.adviser_user_id = p_adviser_user_id;

  if v_enrollment_id is null then
    raise exception 'Not authorized to edit this session';
  end if;

  if not exists (
    select 1 from attendance_session_status
    where attendance_session_status_id = p_attendance_session_status_id
      and code in ('open', 'closed', 'voided', 'corrected')
  ) then
    raise exception 'invalid attendance session status';
  end if;

  -- Same rule as the Add/Edit Session form. Both times sit on p_session_date, so
  -- the session can't cross midnight either (attendance_session_same_manila_day).
  if p_time_out <= p_time_in then
    raise exception 'time out must be after time in';
  end if;

  update attendance_session
  set
    started_at = (p_session_date + p_time_in) at time zone 'Asia/Manila',
    ended_at = (p_session_date + p_time_out) at time zone 'Asia/Manila',
    attendance_session_status_id = p_attendance_session_status_id,
    void_reason = p_void_reason
  where attendance_session_id = p_attendance_session_id;

  select attt.attendance_event_type_id into v_event_type_id
  from attendance_event_type attt where attt.code = 'correction' limit 1;
  select atte.attendance_event_source_id into v_event_source_id
  from attendance_event_source atte where atte.code = 'adviser_manual' limit 1;

  insert into attendance_event (
    enrollment_id, attendance_session_id, attendance_event_type_id,
    attendance_event_source_id, effective_at, recorded_by_user_id
  )
  values (
    v_enrollment_id, p_attendance_session_id, v_event_type_id,
    v_event_source_id, now(), auth.uid()
  );
end;
$function$;

-- update_student_role — toggle is_student_leader for a student in the caller's section.
--
-- update_student_role — Make / Remove class leader (toggle) with an optional
-- "Valid Until" (p_leader_role_expires_at; kept only when the student BECOMES
-- a leader, cleared on removal; revert-expired-leaders cron ends it).
-- 2026-12-13 (Concern 2 Step 7): live had grown the 3rd parameter but lost
-- the caller guard and pinned search_path, and anon could execute it (anyone
-- with the anon key could toggle any enrollment). Guard restored. Callers:
-- app/facilitator/my-students/page.tsx (own uid), and
-- lib/admin/student-requests-actions.ts (admin, passes via app_is_admin()).
drop function if exists public.update_student_role(uuid, uuid);
create or replace function public.update_student_role(
  p_adviser_user_id uuid,
  p_enrollment_id uuid,
  p_leader_role_expires_at date default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_updated_id uuid;
begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to update student roles for this adviser';
  end if;

  if p_enrollment_id is null then
    raise exception 'Student not in database';
  end if;

  if p_adviser_user_id is null then
    raise exception 'Adviser not identified';
  end if;

  update enrollment e
  set is_student_leader = not e.is_student_leader,
      leader_role_expires_at = case
        when not e.is_student_leader then p_leader_role_expires_at
        else null
      end
  from section sec
  where e.enrollment_id = p_enrollment_id
    and e.section_id = sec.section_id
    and sec.adviser_user_id = p_adviser_user_id
  returning e.enrollment_id into v_updated_id;

  if v_updated_id is null then
    raise exception 'Enrollment not found or you are not authorized to edit this student';
  end if;
end;
$function$;

-- Lock down the RPC surface: authenticated only (the guard enforces row scope).
do $$
declare fn text;
begin
  foreach fn in array array[
    'public.get_adviser_dashboard_data(uuid)',
    'public.get_sections(uuid)',
    'public.get_adviser_recent_activity(uuid)',
    'public.get_active_sem(uuid)',
    'public.get_students_stats(uuid)',
    'public.get_my_students(uuid)',
    'public.update_attendance_session(uuid, uuid, date, time, time, uuid, text)',
    'public.update_student_role(uuid, uuid, date)'
  ] loop
    execute format('revoke execute on function %s from public;', fn);
    execute format('revoke execute on function %s from anon;', fn);
    execute format('grant  execute on function %s to authenticated;', fn);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Realtime: attendance_session is NOT in the supabase_realtime publication
-- (Concern 2 Step 6, decided 2026-12-13). Students get the minimal
-- 'session_changed' signal (trg_attendance_session_student_signal); facilitators
-- get trigger broadcasts on adviser:<uid> (broadcast_attendance_session_change).
-- postgres_changes on this table would send each student their raw rows,
-- staff-only flag text included. Idempotent.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'attendance_session'
  ) then
    alter publication supabase_realtime drop table public.attendance_session;
  end if;
end $$;

-- appeal stays in supabase_realtime: components/student/RequestsView.tsx listens
-- with postgres_changes (RLS-scoped to the student's own requests). No other
-- table is published: facilitators get trigger broadcasts on adviser:<uid>.
-- (enrollment / form_requirement / form_submission were removed 2026-12-13.)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'appeal'
     ) then
    alter publication supabase_realtime add table public.appeal;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Attendance corrections/manual-add + daily auto-void.
-- These two functions previously existed ONLY on the live DB (schema drift) and
-- were written against the drifted session-status codes. Captured here and
-- reconciled to the canonical lifecycle (open/closed/voided/corrected).
-- ---------------------------------------------------------------------------

-- create_attendance_session — facilitator manually adds a completed session
-- (e.g. overnight work auto-voided at cutoff, or a forgotten re-login after a break).
-- Modelled append-only: a new session + a correction event sourced adviser_manual.
-- Returns the new attendance_session_id so callers (e.g. approving a "missing session"
-- request) can link the created session back to the request.
drop function if exists public.create_attendance_session(uuid, date, time, time);
create or replace function public.create_attendance_session(
  p_enrollment_id uuid,
  p_session_date date,
  p_time_in time without time zone,
  p_time_out time without time zone
)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_status_id       uuid;
  v_event_source_id uuid;
  v_event_type_id   uuid;
  v_new_session_id  uuid;
begin
  -- Authorization: only the enrollment's section adviser or an admin may add a session.
  if not exists (
    select 1
    from enrollment e
    join section s on s.section_id = e.section_id
    where e.enrollment_id = p_enrollment_id
      and (s.adviser_user_id = auth.uid() or public.app_is_admin())
  ) then
    raise exception 'not authorized to add a session for this enrollment';
  end if;

  -- Same rule as the Add/Edit Session form. Both times sit on p_session_date, so
  -- the session can't cross midnight either (attendance_session_same_manila_day).
  if p_time_out <= p_time_in then
    raise exception 'time out must be after time in';
  end if;

  select atts.attendance_session_status_id into v_status_id
  from attendance_session_status atts where atts.code = 'closed' limit 1;
  if v_status_id is null then
    raise exception 'Status code "closed" not found.';
  end if;

  select atte.attendance_event_source_id into v_event_source_id
  from attendance_event_source atte where atte.code = 'adviser_manual' limit 1;
  if v_event_source_id is null then
    raise exception 'Event source "adviser_manual" not found.';
  end if;

  select attt.attendance_event_type_id into v_event_type_id
  from attendance_event_type attt where attt.code = 'correction' limit 1;

  insert into attendance_session (
    enrollment_id, started_at, ended_at, attendance_session_status_id
  )
  values (
    p_enrollment_id,
    (p_session_date + p_time_in)  at time zone 'Asia/Manila',
    (p_session_date + p_time_out) at time zone 'Asia/Manila',
    v_status_id
  )
  returning attendance_session_id into v_new_session_id;

  insert into attendance_event (
    enrollment_id, attendance_session_id, attendance_event_type_id,
    attendance_event_source_id, effective_at, recorded_by_user_id
  )
  values (
    p_enrollment_id, v_new_session_id, v_event_type_id, v_event_source_id, now(), auth.uid()
  );

  return v_new_session_id;
end;
$function$;

-- automatic_cut_off_sessions — the pg_cron job's entry point (job
-- 'automatic-cut-off-sessions', every minute, scheduled below). The void itself
-- lives in void_overdue_sessions() (top of this file), which the attendance RPCs
-- also call. Keeps `returns void` so the cron command and signature never change.
create or replace function public.automatic_cut_off_sessions()
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $function$
begin
  perform public.void_overdue_sessions();
end;
$function$;

-- void_section_overdue_sessions — void_overdue_sessions() for every enrollment of
-- one class (Concern 2 Step 3). Runs right after a cutoff change, so sessions the
-- new cutoff makes overdue are voided at once instead of at the next minute's cron run.
-- Service role only (set_section_daily_cutoff, admin updateSection). Returns the count.
create or replace function public.void_section_overdue_sessions(p_section_id uuid)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_enrollment_id uuid;
  v_total         integer := 0;
begin
  for v_enrollment_id in
    select distinct att.enrollment_id
    from   attendance_session att
    join   enrollment e on e.enrollment_id = att.enrollment_id
    join   attendance_session_status st
           on st.attendance_session_status_id = att.attendance_session_status_id
    where  e.section_id = p_section_id
      and  st.code = 'open'
  loop
    v_total := v_total + public.void_overdue_sessions(v_enrollment_id);
  end loop;
  return v_total;
end;
$function$;

-- set_section_daily_cutoff — the class's facilitator (or an admin) changes its daily
-- cutoff from Profile & Settings → Class settings (Concern 2 Step 3; Decisions 2–4).
-- Called through the user-context client, so auth.uid() is the editor and
-- trg_audit_section_update names them in the audit log. Active classes only.
-- Then voids the sessions the new cutoff makes overdue (the editor confirmed this
-- in the warning pop-up). Returns how many sessions were voided.
create or replace function public.set_section_daily_cutoff(p_section_id uuid, p_cutoff time)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_old_cutoff  time;
  v_status_code text;
begin
  if not coalesce(public.app_advises_section(p_section_id), false) then
    raise exception 'not authorized to change this class''s cutoff';
  end if;
  if p_cutoff is null or p_cutoff >= time '24:00' then
    raise exception 'invalid daily cutoff';
  end if;

  select s.daily_cutoff_time, ss.code
    into v_old_cutoff, v_status_code
  from   section s
  join   section_status ss on ss.section_status_id = s.section_status_id
  where  s.section_id = p_section_id
  for update of s;

  if not found then
    raise exception 'class not found';
  end if;
  if v_status_code <> 'active' then
    raise exception 'class is not active';
  end if;

  -- An unchanged value writes nothing, so no audit row.
  if v_old_cutoff is distinct from p_cutoff then
    update section set daily_cutoff_time = p_cutoff where section_id = p_section_id;
  end if;

  return public.void_section_overdue_sessions(p_section_id);
end;
$function$;

-- notify_section_cutoff_change: when a class's daily cutoff changes (facilitator
-- Class settings or admin Edit Class), signal each of its students on their private
-- `attendance-user:<uid>` channel, event 'cutoff_changed' (Concern 2 Step 4
-- follow-up). An open Attendance page or QR pop-up then re-reads today's cutoff
-- at once instead of on the next reload. Empty payload: the page re-reads
-- everything itself. Receiving is limited to the user's own topic by
-- "attendance signal: receive own". realtime.send() only warns on failure, so the
-- cutoff save never fails because of it. Trigger function only (no grants).
create or replace function public.notify_section_cutoff_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_student_user_id uuid;
begin
  for v_student_user_id in
    select distinct e.student_user_id
    from   enrollment e
    join   enrollment_status es on es.enrollment_status_id = e.enrollment_status_id
    where  e.section_id = new.section_id
      and  es.code = 'active'
  loop
    perform realtime.send('{}'::jsonb, 'cutoff_changed',
                          'attendance-user:' || v_student_user_id::text, true);
  end loop;
  return null;
end;
$function$;

-- Lock down these functions' execute surface.
revoke execute on function public.create_attendance_session(uuid, date, time, time) from public;
revoke execute on function public.create_attendance_session(uuid, date, time, time) from anon;
grant  execute on function public.create_attendance_session(uuid, date, time, time) to authenticated;
revoke execute on function public.automatic_cut_off_sessions() from public;
revoke execute on function public.automatic_cut_off_sessions() from anon;
revoke execute on function public.automatic_cut_off_sessions() from authenticated;
revoke execute on function public.void_section_overdue_sessions(uuid) from public;
revoke execute on function public.void_section_overdue_sessions(uuid) from anon;
revoke execute on function public.void_section_overdue_sessions(uuid) from authenticated;
revoke execute on function public.set_section_daily_cutoff(uuid, time) from public;
revoke execute on function public.set_section_daily_cutoff(uuid, time) from anon;
grant  execute on function public.set_section_daily_cutoff(uuid, time) to authenticated;
revoke execute on function public.notify_section_cutoff_change() from public;
revoke execute on function public.notify_section_cutoff_change() from anon, authenticated;

-- Fires only on a real change of the cutoff (the admin form always re-sends it).
create or replace trigger trg_section_cutoff_signal
  after update of daily_cutoff_time on public.section
  for each row
  when (old.daily_cutoff_time is distinct from new.daily_cutoff_time)
  execute function public.notify_section_cutoff_change();

-- notify_student_session_change: tell the student their attendance changed
-- (Concern 2 Step 6). Sends 'session_changed' on their private
-- `attendance-user:<uid>` channel when a session is created or its status, times
-- or flags change: a QR/self time-in, a time-out, the cutoff void (cron or late
-- time-out), a facilitator edit or add, a flag added or cleared. The Attendance
-- page and the dashboard QR pop-up re-read their status from the server.
-- Payload is student-safe only: {session_id, status}. Never flag_reasons/meta,
-- which are staff text (CLAUDE.md, Business Rule #2). Replaces the page's
-- postgres_changes subscription, which delivered the raw row and depended on
-- Realtime's CDC poller (it failed at a cutoff on 2026-12-13). Broadcast-from-DB
-- uses a separate pipeline. realtime.send() only warns on failure, so an
-- attendance write never fails because of it. Receiving is limited to the user's
-- own topic ("attendance signal: receive own" + the restrictive policy).
create or replace function public.notify_student_session_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $function$
declare
  v_student_user_id uuid;
  v_status          text;
begin
  if tg_op = 'UPDATE'
     and new.attendance_session_status_id is not distinct from old.attendance_session_status_id
     and new.started_at   is not distinct from old.started_at
     and new.ended_at     is not distinct from old.ended_at
     and new.flag_reasons is not distinct from old.flag_reasons then
    return null;  -- e.g. merge_class_into re-parenting enrollment_id: nothing the student sees
  end if;

  select e.student_user_id into v_student_user_id
  from   enrollment e
  where  e.enrollment_id = new.enrollment_id;
  if v_student_user_id is null then
    return null;
  end if;

  select st.code into v_status
  from   attendance_session_status st
  where  st.attendance_session_status_id = new.attendance_session_status_id;

  perform realtime.send(
    jsonb_build_object('session_id', new.attendance_session_id, 'status', v_status),
    'session_changed',
    'attendance-user:' || v_student_user_id::text,
    true);
  return null;
end;
$function$;

revoke execute on function public.notify_student_session_change() from public;
revoke execute on function public.notify_student_session_change() from anon, authenticated;

create or replace trigger trg_attendance_session_student_signal
  after insert or update of attendance_session_status_id, started_at, ended_at, flag_reasons
  on public.attendance_session
  for each row
  execute function public.notify_student_session_change();

-- sync_active_term — daily 00:00 Manila (cron sync-active-term-daily): makes the
-- term whose start/end covers today (Manila) the active one. Captured from live
-- 2026-12-13.
create or replace function public.sync_active_term()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_matching_term_id uuid;
begin
  select term_id
    into v_matching_term_id
    from public.term
   where start_date is not null
     and end_date is not null
     and v_today between start_date and end_date
   order by start_date desc
   limit 1;

  if v_matching_term_id is null then
    return;
  end if;

  if exists (
    select 1 from public.term
     where term_id = v_matching_term_id and is_active = true
  ) then
    return;
  end if;

  update public.term set is_active = false where is_active = true;
  update public.term set is_active = true  where term_id = v_matching_term_id;
end;
$function$;
revoke execute on function public.sync_active_term() from public, anon, authenticated;

-- pg_cron jobs (Concern 2 Step 5). Idempotent: cron.schedule() upserts by job name.
-- * automatic-cut-off-sessions: every minute, so an open session is voided within a
--   second of its class's daily cutoff (Business Rule #1). Cron fires at :00 and
--   cutoffs are whole minutes. Use the 5-field syntax, not '60 seconds' (interval
--   schedules aren't aligned to :00). An idle run costs ~5 ms (index on session
--   status). The condition is "past the cutoff", so a missed run (DB restart) is
--   caught by the next one.
-- * purge-cron-run-details: pg_cron never prunes cron.job_run_details, and the
--   per-minute job adds 1,440 rows a day. Daily at 03:30 Manila (19:30 UTC): the
--   per-minute job's succeeded runs older than 2 days, everything else (failures,
--   daily jobs) older than 30 days.
-- * sync-active-term-daily: 00:00 Manila (16:00 UTC), select sync_active_term().
-- * revert-expired-leaders: 00:01 Manila (16:01 UTC). Ends the leader role of
--   enrollments whose Valid Until is before today (Manila). Captured from live
--   2026-12-13; live ran it at 08:01 Manila against the UTC date.
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('automatic-cut-off-sessions', '* * * * *',
                          'select public.automatic_cut_off_sessions();');
    perform cron.schedule('purge-cron-run-details', '30 19 * * *', $cmd$
      delete from cron.job_run_details d
       where coalesce(d.end_time, d.start_time) < now() - interval '30 days'
          or (d.status = 'succeeded'
              and d.jobid = (select jobid from cron.job where jobname = 'automatic-cut-off-sessions')
              and coalesce(d.end_time, d.start_time) < now() - interval '2 days');
    $cmd$);
    perform cron.schedule('sync-active-term-daily', '0 16 * * *',
                          'select public.sync_active_term();');
    perform cron.schedule('revert-expired-leaders', '1 16 * * *', $cmd$
      update public.enrollment
         set is_student_leader = false,
             leader_role_expires_at = null
       where leader_role_expires_at is not null
         and leader_role_expires_at < (now() at time zone 'Asia/Manila')::date;
    $cmd$);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Realtime Broadcast authorization: private channels are owner-only.
-- There are two kinds of private channel, each named after the one user who
-- may listen on it:
--   * `attendance-user:<uid>`: the student's signal channel.
--     trg_attendance_session_student_signal sends "session_changed" and
--     trg_section_cutoff_signal sends "cutoff_changed" (security-definer triggers).
--   * `adviser:<uid>`: the facilitator's live-update channel
--     (lib/hooks/broadcastListener.ts). The broadcast_* triggers below feed it
--     full appeal / attendance_session / enrollment / form rows. That is staff
--     data: flag text with device ids, IPs and other students' names.
-- Each kind has a permissive policy that lets a user receive on their own
-- topic. A RESTRICTIVE policy is ANDed with every permissive one and allows
-- only the user's own topics. So no open policy, even one added by hand, can
-- let a user listen on someone else's channel. The live DB had such a policy
-- ("Authenticated users can receive broadcasts", using (true)), found
-- 2026-12-13. Under the restrictive policy it does nothing, and this block
-- drops it.
-- A new kind of private channel needs its own receive policy AND a new line in
-- the restrictive policy; otherwise Realtime refuses to subscribe
-- ("Unauthorized").
-- Messages are sent by the service role or by security-definer triggers, both
-- of which bypass RLS. There is no INSERT policy, so clients can't send on
-- private channels. Idempotent.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "Authenticated users can receive broadcasts" on realtime.messages;

    drop policy if exists "attendance signal: receive own" on realtime.messages;
    create policy "attendance signal: receive own"
      on realtime.messages
      for select
      to authenticated
      using (
        extension = 'broadcast'
        and topic = 'attendance-user:' || (select auth.uid())::text
      );

    drop policy if exists "adviser channel: receive own" on realtime.messages;
    create policy "adviser channel: receive own"
      on realtime.messages
      for select
      to authenticated
      using (
        extension = 'broadcast'
        and topic = 'adviser:' || (select auth.uid())::text
      );

    drop policy if exists "private channels: own topic only" on realtime.messages;
    create policy "private channels: own topic only"
      on realtime.messages
      as restrictive
      for select
      to authenticated
      using (
        topic = 'adviser:' || (select auth.uid())::text
        or topic = 'attendance-user:' || (select auth.uid())::text
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Live-drift capture, 2026-07: these Realtime broadcast triggers and two
-- small trigger/helper functions existed on the DB with no migration file
-- backing them at all (found via a Supabase security-advisor pass flagging
-- "Function Search Path Mutable"). Bodies captured verbatim via
-- pg_get_functiondef; the only change here is pinning search_path so the
-- functions cannot be redirected by a session-level search_path change —
-- no behavioral difference otherwise.
-- ---------------------------------------------------------------------------

create or replace function public.broadcast_appeal_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_user_id uuid;
begin
  select s.adviser_user_id
  into v_adviser_user_id
  from public.enrollment e
  join public.section s on s.section_id = e.section_id
  where e.enrollment_id = coalesce(new.enrollment_id, old.enrollment_id);

  if v_adviser_user_id is not null then
    perform realtime.broadcast_changes(
      'adviser:' || v_adviser_user_id::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
  end if;

  return null;
end;
$function$;

create or replace function public.broadcast_attendance_session_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_user_id uuid;
begin
  select s.adviser_user_id
  into v_adviser_user_id
  from public.enrollment e
  join public.section s on s.section_id = e.section_id
  where e.enrollment_id = coalesce(new.enrollment_id, old.enrollment_id);

  if v_adviser_user_id is not null then
    perform realtime.broadcast_changes(
      'adviser:' || v_adviser_user_id::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
  end if;

  return null;
end;
$function$;

create or replace function public.broadcast_enrollment_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_user_id uuid;
begin
  select s.adviser_user_id
  into v_adviser_user_id
  from public.section s
  where s.section_id = coalesce(new.section_id, old.section_id);

  if v_adviser_user_id is not null then
    perform realtime.broadcast_changes(
      'adviser:' || v_adviser_user_id::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
  end if;

  return null;
end;
$function$;

create or replace function public.broadcast_section_reassignment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  -- Only fire the reassignment broadcast when the adviser actually changed
  if TG_OP = 'UPDATE' and new.adviser_user_id is distinct from old.adviser_user_id then
    perform realtime.broadcast_changes(
      'adviser:' || old.adviser_user_id::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
    perform realtime.broadcast_changes(
      'adviser:' || new.adviser_user_id::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
  elsif TG_OP in ('INSERT', 'DELETE') then
    perform realtime.broadcast_changes(
      'adviser:' || coalesce(new.adviser_user_id, old.adviser_user_id)::text,
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
    );
  end if;

  return null;
end;
$function$;

create or replace function public.broadcast_form_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_adviser_user_id uuid;
begin
  if TG_TABLE_NAME = 'form_requirement' then
    select s.adviser_user_id into v_adviser_user_id
    from section s
    where s.section_id = coalesce(NEW.section_id, OLD.section_id);

  elsif TG_TABLE_NAME = 'form_submission' then
    select s.adviser_user_id into v_adviser_user_id
    from enrollment e
    join section s on s.section_id = e.section_id
    where e.enrollment_id = coalesce(NEW.enrollment_id, OLD.enrollment_id);
  end if;

  if v_adviser_user_id is null then
    return coalesce(NEW, OLD);
  end if;

  perform realtime.send(
    jsonb_build_object(
      'operation',  TG_OP,
      'table',      TG_TABLE_NAME,
      'schema',     TG_TABLE_SCHEMA,
      'record',     case when TG_OP = 'DELETE' then null else to_jsonb(NEW) end,
      'old_record', case when TG_OP = 'INSERT' then null else to_jsonb(OLD) end
    ),
    TG_OP,
    'adviser:' || v_adviser_user_id::text,
    true
  );

  return coalesce(NEW, OLD);
end;
$function$;

create or replace function public.enforce_max_appeal_attachments()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_count integer;
  v_max constant integer := 1;
begin
  select count(*) into v_count
  from appeal_attachment
  where appeal_id = new.appeal_id;

  if v_count >= v_max then
    raise exception 'An appeal can have at most % attachments', v_max;
  end if;

  return new;
end;
$function$;

create or replace function public.get_section_term_range(p_section_id uuid)
returns table(start_date date, end_date date)
language sql
stable
set search_path = public, pg_temp
as $function$
  select t.start_date, t.end_date
  from public.section s
  join public.term t on t.term_id = s.term_id
  where s.section_id = p_section_id
    and t.is_active = true;
$function$;

-- These triggers are never meant to be called directly via REST/RPC — revoke
-- from PUBLIC (the default grant on function creation) as well as anon and
-- authenticated. NOTE: revoking from anon/authenticated alone is NOT enough;
-- functions grant EXECUTE to PUBLIC by default, and anon/authenticated only
-- inherit through that PUBLIC grant, so PUBLIC itself must be revoked too.
revoke execute on function public.broadcast_appeal_change() from public;
revoke execute on function public.broadcast_appeal_change() from anon, authenticated;
revoke execute on function public.broadcast_attendance_session_change() from public;
revoke execute on function public.broadcast_attendance_session_change() from anon, authenticated;
revoke execute on function public.broadcast_enrollment_change() from public;
revoke execute on function public.broadcast_enrollment_change() from anon, authenticated;
revoke execute on function public.broadcast_form_changes() from public;
revoke execute on function public.broadcast_form_changes() from anon, authenticated;
revoke execute on function public.broadcast_section_reassignment() from public;
revoke execute on function public.broadcast_section_reassignment() from anon, authenticated;

-- Trigger bindings for the functions above (existed live only until 2026-12-13).
create or replace trigger handle_appeal_broadcast
  after insert or update or delete on public.appeal
  for each row execute function public.broadcast_appeal_change();
create or replace trigger handle_attendance_session_broadcast
  after insert or update or delete on public.attendance_session
  for each row execute function public.broadcast_attendance_session_change();
create or replace trigger handle_enrollment_broadcast
  after insert or update or delete on public.enrollment
  for each row execute function public.broadcast_enrollment_change();
create or replace trigger handle_section_broadcast
  after insert or update or delete on public.section
  for each row execute function public.broadcast_section_reassignment();
-- form_requirement_broadcast / form_submission_broadcast: in 0006 (tables are created there).
create or replace trigger trg_enforce_max_appeal_attachments
  before insert on public.appeal_attachment
  for each row execute function public.enforce_max_appeal_attachments();

-- Only logged-in pages call this (Requests, My Students).
revoke execute on function public.get_section_term_range(uuid) from public, anon;
grant  execute on function public.get_section_term_range(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_summary: facilitator Group Summary aggregation, grouped per
-- section_geofence "group". Captured from the live DB on 2026-07-22 — this
-- function had existed ONLY on the live project (schema drift). The migration
-- previously just granted/revoked it, so a from-migrations build (a) broke the
-- Group Summary page (PGRST202 function does not exist) and (b) errored on the
-- revoke lines below. Defined here so migrations match live. Keep in sync with
-- live; do not hand-edit the body without re-checking the live definition.
-- 2026-12-11: "this week" (Monday 00:00 onward) and term progress use the Manila
-- day, not the DB's UTC one.
-- ---------------------------------------------------------------------------
create or replace function public.get_summary(p_adviser_user_id uuid)
 returns table(id uuid, name text, "totalStudents" integer, completed integer, "inProgress" integer, "notStarted" integer, "avgHours" integer, "totalHours" integer, "completionPct" integer, "atRisk" integer, "filesSubmitted" integer, "formsCompletionRate" integer, "editRequests" integer, "gpsCompliance" integer, "avgAttendanceRate" integer, students jsonb)
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$begin
  if not (p_adviser_user_id = auth.uid() or public.app_is_admin()) then
    raise exception 'not authorized to read this adviser''s dashboard';
  end if;

  return query
  with student_minutes as (
    select
      e.enrollment_id,
      e.section_id,
      e.assigned_geofence_id,
      coalesce(sum(att.duration_minute), 0) as total_minutes
    from enrollment e
    left join attendance_session att
      on att.enrollment_id = e.enrollment_id
      and att.attendance_session_status_id not in (
            select attendance_session_status_id
            from attendance_session_status
            where code in ('open', 'voided')
          )
    where e.enrollment_status_id in (
            select enrollment_status_id
            from enrollment_status
            where code in ('active', 'completed')
          )
    group by e.enrollment_id, e.section_id, e.assigned_geofence_id
  ),
  student_forms as (
    select
      fs.enrollment_id,
      count(*) filter (
        where fss.code = 'approved'   -- TODO: confirm actual "completed" status code
      )::integer as forms_completed,
      count(fr.form_requirement_id)::integer as forms_required
    from enrollment e
    join section s on s.section_id = e.section_id
    join form_requirement fr
      on fr.section_id = s.section_id
      and fr.is_active = true
      and not exists (
        select 1 from form_requirement_exclusion fre
        where fre.section_id = s.section_id
          and fre.form_requirement_id = fr.form_requirement_id
      )
    left join form_submission fs
      on fs.enrollment_id = e.enrollment_id
      and fs.form_requirement_id = fr.form_requirement_id
    left join form_submission_status fss
      on fss.form_submission_status_id = fs.form_submission_status_id
    group by fs.enrollment_id, e.enrollment_id
  ),
  student_files as (
    select
      fs.enrollment_id,
      count(*)::integer as files_submitted
    from form_submission fs
    group by fs.enrollment_id
  ),
  student_gps as (
    select
      att.enrollment_id,
      count(*)::integer as total_sessions,
      count(*) filter (where att.is_flagged = false)::integer as compliant_sessions
    from attendance_session att
    group by att.enrollment_id
  ),
  student_appeals as (
    select
      appe.enrollment_id,
      count(*)::integer as edit_requests
    from appeal appe
    where appe.appeal_status_id in (
            select appeal_status_id from appeal_status where code in ('pending', 'under_review')
          )
      -- TODO: filter by appeal_type_id if edit requests are a distinct type
    group by appe.enrollment_id
  ),
  student_weekly_scan as (
    select distinct ae.enrollment_id
    from attendance_event ae
    where ae.effective_at >= (date_trunc('week', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
      and ae.effective_at < (date_trunc('week', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila') + interval '7 days'
  ),
  group_students as (
    select
      sm.assigned_geofence_id,
      s.required_hour_total,
      u.full_name,
      sm.total_minutes,
      s.term_id,
      e.enrollment_id,
      coalesce(sf.forms_completed, 0) as forms_completed,
      coalesce(sf.forms_required, 0) as forms_required,
      coalesce(sfi.files_submitted, 0) as files_submitted,
      coalesce(sg.total_sessions, 0) as total_sessions,
      coalesce(sg.compliant_sessions, 0) as compliant_sessions,
      coalesce(sa.edit_requests, 0) as edit_requests,
      (sws.enrollment_id is not null) as scanned_this_week,
      case
        when sm.total_minutes::numeric >= s.required_hour_total * 60 then 'Completed'
        when sm.total_minutes = 0 then 'Not Started'
        else 'In Progress'
      end as status,
      (
        (((now() at time zone 'Asia/Manila')::date - t.start_date)::numeric / nullif((t.end_date - t.start_date), 0) * 100)
        - (sm.total_minutes::numeric / nullif(s.required_hour_total * 60, 0) * 100)
      ) > 20 as is_at_risk
    from student_minutes sm
    join section s on s.section_id = sm.section_id
    join enrollment e on e.enrollment_id = sm.enrollment_id
    join app_user u on u.app_user_id = e.student_user_id
    join term t on t.term_id = s.term_id
    left join student_forms sf on sf.enrollment_id = e.enrollment_id
    left join student_files sfi on sfi.enrollment_id = e.enrollment_id
    left join student_gps sg on sg.enrollment_id = e.enrollment_id
    left join student_appeals sa on sa.enrollment_id = e.enrollment_id
    left join student_weekly_scan sws on sws.enrollment_id = e.enrollment_id
    where s.adviser_user_id = p_adviser_user_id
  ),
  group_stats as (
    select
      gs.assigned_geofence_id,
      g.label as group_name,
      count(gs.full_name)::integer as total,
      count(gs.full_name) filter (where gs.status = 'Completed')::integer as completed,
      count(gs.full_name) filter (where gs.status = 'In Progress')::integer as in_progress,
      count(gs.full_name) filter (where gs.status = 'Not Started')::integer as not_started,
      count(gs.full_name) filter (where gs.is_at_risk)::integer as at_risk,
      round(avg(gs.total_minutes) / 60.0)::integer as avg_hours,
      max(gs.required_hour_total) as total_hours,
      round(
        count(gs.full_name) filter (where gs.status = 'Completed')::numeric
        / nullif(count(gs.full_name), 0) * 100
      )::integer as completion_pct,
      sum(gs.files_submitted)::integer as files_submitted,
      round(
        sum(gs.forms_completed)::numeric / nullif(sum(gs.forms_required), 0) * 100
      )::integer as forms_completion_rate,
      sum(gs.edit_requests)::integer as edit_requests,
      round(
        avg(
          case when gs.total_sessions > 0
               then gs.compliant_sessions::numeric / gs.total_sessions * 100
               else null
          end
        )
      )::integer as gps_compliance,
      round(
        count(gs.enrollment_id) filter (where gs.scanned_this_week)::numeric
        / nullif(count(gs.enrollment_id), 0) * 100
      )::integer as avg_attendance_rate,
      jsonb_agg(json_build_object(
        'name', gs.full_name,
        'hoursLogged', round(gs.total_minutes / 60.0),
        'totalHours', gs.required_hour_total,
        'status', gs.status,
        'isAtRisk', gs.is_at_risk
      )) as students
    from group_students gs
    join section_geofence g on g.section_geofence_id = gs.assigned_geofence_id
    group by gs.assigned_geofence_id, g.label
  )
  select
    gst.assigned_geofence_id as id,
    gst.group_name as name,
    gst.total as "totalStudents",
    gst.completed as completed,
    gst.in_progress as "inProgress",
    gst.not_started as "notStarted",
    gst.avg_hours as "avgHours",
    gst.total_hours as "totalHours",
    coalesce(gst.completion_pct, 0) as "completionPct",
    gst.at_risk as "atRisk",
    gst.files_submitted as "filesSubmitted",
    coalesce(gst.forms_completion_rate, 0) as "formsCompletionRate",
    gst.edit_requests as "editRequests",
    gst.gps_compliance as "gpsCompliance",
    gst.avg_attendance_rate as "avgAttendanceRate",
    gst.students as students
  from group_stats gst;
end;$function$;

-- get_summary: authenticated-only (self-guards via auth.uid()), matching the
-- pattern already used for the other adviser RPCs above.
revoke execute on function public.get_summary(uuid) from public;
revoke execute on function public.get_summary(uuid) from anon;
grant execute on function public.get_summary(uuid) to authenticated;
