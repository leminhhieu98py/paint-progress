-- 0048: Vật tư -- history imports (spec 2026-12-05-vattu §7 PRJ-4, §9 RCV-2,
-- §11 ISS-5, §12 AST-2, §21; contract §3.3).
--
-- Linh's old sheets brought in once, after go-live: FACT_Request (purchase
-- requests with their deliveries), FACT_CapPhat (issues) and DIM_MMTB (the
-- CCDC/MMTB register). Every row they write is `historical` (R-HIST): it
-- counts in the project figures, charts and trace, never in physical stock,
-- so none of these functions writes vt_movements. Physical stock starts from
-- the opening stock (0046).
--
-- Apply order for the 3.0.0 release:
--   0043 -> admin-users redeploy -> 0044 -> 0045-0049 -> app.
-- 0048 needs the tables and helpers of 0045 (vt_match_person, vt_check_day,
-- vt_lock_materials, vt_assert_no_negative), the helpers of 0046 (vt_json_*,
-- vt_check_qty; its functions also set up the probe), vt_json_ids (0047) and
-- piping_is_iso_date (0038).
--
-- ---------------------------------------------------------------------------
-- Common to the three functions
-- ---------------------------------------------------------------------------
--   * Who (§1, C11, CR-8): request and issue history are admin only (42501
--     'Chỉ admin được thực hiện thao tác này'); the asset register is admin
--     or Thủ kho (42501 'Chỉ admin hoặc Thủ kho được thực hiện thao tác
--     này'), and a Thủ kho can neither create an employee nor an old project.
--   * security definer, search_path = public, pg_temp, one overload; revoked
--     from public and anon, executable by authenticated. Argument and jsonb
--     field names are the ones src/lib/vattuApi/history.ts sends.
--   * The client previews; the function re-validates every row and raises
--     'Dòng N: ...' (P0001) on the first failure, N = the sheet row (CR-9).
--     Each call is one transaction, so a refusal writes nothing.
--   * Unknown project codes (C17, R-OLDPROJ): p.projects = [{code,
--     project_id}], every code the preview could not find; project_id null =
--     "Tạo dự án cũ (Ngưng)": projects(name = code, code = code, active =
--     false), or the project of that code when one exists by now. A row's
--     project_code resolves to the project of that code (case-insensitive)
--     first, then to the map; else 'Dòng N: mã dự án X chưa được xử lý'.
--   * People (B2/B3): rows carry names (and DIM_MMTB a Mã nhân viên).
--     vt_match_person finds the employee (whole name, or the part after
--     ' - '), else an active account of that name; an exact name wins over a
--     ' - ' match; still more than one -> 'Dòng N: tên "X" khớp nhiều
--     người'. With a code (Mã nhân viên, or the name's own '<code> - '
--     head), an employee '<other code> - <name>' is someone else
--     (R-PERSONCODE). No match: the admin's import creates the
--     employee; a Thủ kho's is refused (CR-8). Each distinct person is
--     resolved once per call (vt_import_person's cache).
--   * One import of a kind at a time (vt_import_lock, after the caller
--     check); the asset import then locks its materials (B22).
--   * Idempotent (CR-10): an existing request number, an identical
--     historical issue, an existing Mã quản lý is skipped, so running the
--     same file again writes nothing new.
--   * One vt_import_log row per call (kinds request_history, issue_history,
--     asset_history); its summary is the client's p_summary plus the counts.
--   * Dates are 'YYYY-MM-DD' and never in the future (vt_check_day), except a
--     need-by date and a Hạn trả; quantities > 0 with 2 decimals at most;
--     more than 20 000 lines or rows -> 'File vượt quá 20 000 dòng'.
--
-- What changes for a deployed app: nothing until the 3.0.0 app calls these.
-- Purely additive: new functions only; no table, policy or existing function
-- changes.

-- ---------------------------------------------------------------------------
-- 1. Internal helpers
-- ---------------------------------------------------------------------------
-- Security invoker with a pinned search_path, revoked from every client role
-- (section 5): they run as the owner inside the definer functions.

-- One import of a kind at a time (two admins confirming the same file would
-- otherwise both pass the CR-10 checks): a transaction-level advisory lock
-- per kind, taken right after the caller check. The only advisory lock of
-- this file; vt_lock_materials comes after it, never before.
create or replace function vt_import_lock(p_kind text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtext('vt_import'), hashtext(p_kind));
end;
$$;

-- The project codes of a history import (C17, R-OLDPROJ, CR-8):
-- {lower(code): project id} of every project, then of every code of
-- p_projects that names none: a chosen project must exist; null creates the
-- old project, admin only. `created` counts the old projects created. Built
-- once per call, so resolving a row is a lookup (vt_history_project).
create or replace function vt_history_project_map(p_projects jsonb, out map jsonb, out created int)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  e      record;
  v_code text;
  v_id   uuid;
begin
  created := 0;
  -- Several codes equal but for case: the first by code, then id (as PRJ-4).
  select coalesce(jsonb_object_agg(s.k, s.id), '{}'::jsonb) into map
  from (
    select distinct on (lower(btrim(pr.code))) lower(btrim(pr.code)) as k, pr.id
    from projects pr
    order by lower(btrim(pr.code)), pr.code, pr.id
  ) s;
  if p_projects is null or jsonb_typeof(p_projects) = 'null' then
    return;
  end if;
  if jsonb_typeof(p_projects) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ (projects)';
  end if;
  for e in select x.j from jsonb_array_elements(p_projects) with ordinality as x(j, ord) order by x.ord loop
    if jsonb_typeof(e.j) <> 'object' then
      raise exception 'Dữ liệu không hợp lệ (projects)';
    end if;
    v_code := vt_json_text(e.j, 'code');
    if v_code is null then
      raise exception 'Dữ liệu không hợp lệ (projects)';
    end if;
    v_id := vt_json_uuid(e.j, 'project_id', null);
    -- A code that names a project by now keeps it; a code twice keeps the first.
    if map ? lower(v_code) then
      continue;
    end if;
    if v_id is not null then
      perform 1 from projects pr where pr.id = v_id;
      if not found then
        raise exception 'Không tìm thấy dự án đã chọn cho mã %', v_code;
      end if;
    elsif not is_admin() then
      raise exception 'Chỉ admin được tạo dự án cũ (%)', v_code;
    else
      insert into projects (name, code, active) values (v_code, v_code, false)
      returning id into v_id;
      created := created + 1;
    end if;
    map := map || jsonb_build_object(lower(v_code), v_id);
  end loop;
end;
$$;

-- The project a row names (by its code, case-insensitively, in the map of
-- vt_history_project_map); null for no code.
create or replace function vt_history_project(p_map jsonb, p_code text, p_prefix text)
returns uuid
language plpgsql
immutable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_code is null then
    return null;
  end if;
  v_id := (p_map ->> lower(p_code))::uuid;
  if v_id is null then
    raise exception '%mã dự án % chưa được xử lý', coalesce(p_prefix, ''), p_code;
  end if;
  return v_id;
end;
$$;

-- A person a history row names (B2/B3, AST-2): p_code is DIM_MMTB's "Mã nhân
-- viên" (the employee kept as '<code> - Name'), p_name the name; both null =
-- nobody. p_state is the caller's per-call cache, '{}' at first: "people"
-- (every pair resolved so far, so each distinct person costs one lookup) and
-- "codes" ({lower(code): [{id, name}]} of the employees named '<code> - …',
-- built at the first code). In order:
--   1. the code: the one employee '<code> - …'; with no name, also the
--      employee whose whole name is the code;
--   2. the name (vt_match_person: employees, else accounts; an exact name
--      wins over a ' - ' match). With a code -- p_code, else the '<code> - '
--      head of p_name (Mn-1) -- an employee named '<other code> - <name>'
--      is someone else (ruling R-PERSONCODE);
--   3. none: the admin creates the employee '<code> - <name>' (or whichever
--      is given) and `created` is true; anyone else is refused (CR-8).
create or replace function vt_import_person(
  p_code    text,
  p_name    text,
  p_prefix  text,
  inout p_state jsonb,
  out employee_id uuid,
  out profile_id uuid,
  out name text,
  out created boolean
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  prefix  text := coalesce(p_prefix, '');
  v_code  text := nullif(btrim(normalize(p_code, NFC)), '');
  v_name  text := nullif(btrim(normalize(p_name, NFC)), '');
  v_key   text;
  v_tag   text;
  v_hit   jsonb;
  v_hits  jsonb;
  v_new   text;
  v_at    int;
  n       int;
  n_exact int;
begin
  created := false;
  if v_code is null and v_name is null then
    return;
  end if;
  p_state := coalesce(p_state, '{}'::jsonb);
  if not (p_state ? 'people') then
    p_state := p_state || jsonb_build_object('people', '{}'::jsonb);
  end if;
  v_key := coalesce(lower(v_code), '') || '|' || coalesce(lower(v_name), '');
  v_hit := p_state -> 'people' -> v_key;
  if v_hit is not null then
    employee_id := (v_hit ->> 'employee_id')::uuid;
    profile_id := (v_hit ->> 'profile_id')::uuid;
    name := v_hit ->> 'name';
    return;
  end if;

  if v_code is not null then
    if not (p_state ? 'codes') then
      select coalesce(jsonb_object_agg(s.k, s.v), '{}'::jsonb) into v_hits
      from (
        select lower(left(t.n, strpos(t.n, ' - ') - 1)) as k,
               jsonb_agg(jsonb_build_object('id', t.id, 'name', t.full_name) order by t.full_name, t.id) as v
        from (select e.id, e.full_name, btrim(normalize(e.full_name, NFC)) as n from employees e) t
        where strpos(t.n, ' - ') > 1
        group by 1
      ) s;
      p_state := p_state || jsonb_build_object('codes', v_hits);
    end if;
    v_hits := p_state -> 'codes' -> lower(v_code);
    n := coalesce(jsonb_array_length(v_hits), 0);
    if n > 1 then
      raise exception '%mã nhân viên % khớp nhiều người', prefix, v_code;
    end if;
    if n = 1 then
      employee_id := (v_hits -> 0 ->> 'id')::uuid;
      name := v_hits -> 0 ->> 'name';
    elsif v_name is null then
      -- The code alone may be an employee's whole name (employees_name_key).
      select e.id, e.full_name into employee_id, name
      from employees e where lower(btrim(e.full_name)) = lower(v_code);
    end if;
  end if;

  if employee_id is null and v_name is not null then
    -- The code a person carries: the Mã nhân viên, else the '<code> - ' head
    -- of the name itself ('MC2 - X' is not the stored 'MC1 - X', Mn-1).
    v_tag := coalesce(v_code, case when strpos(v_name, ' - ') > 1 then left(v_name, strpos(v_name, ' - ') - 1) end);
    -- One call, exact names first.
    select coalesce(jsonb_agg(jsonb_build_object(
             'kind', m.kind, 'id', m.id, 'name', m.name,
             'exact', lower(btrim(normalize(m.name, NFC))) = lower(v_name))
             order by (lower(btrim(normalize(m.name, NFC))) = lower(v_name)) desc, m.name, m.id), '[]'::jsonb)
    into v_hits
    from vt_match_person(v_name) m
    where v_tag is null
       or strpos(btrim(normalize(m.name, NFC)), ' - ') <= 1
       or lower(left(btrim(normalize(m.name, NFC)), strpos(btrim(normalize(m.name, NFC)), ' - ') - 1))
          = lower(v_tag);
    select count(*), count(*) filter (where (h.j ->> 'exact')::boolean) into n, n_exact
    from jsonb_array_elements(v_hits) as h(j);
    if n_exact > 1 or (n_exact = 0 and n > 1) then
      raise exception '%tên "%" khớp nhiều người', prefix, v_name;
    end if;
    if n = 1 or n_exact = 1 then
      if v_hits -> 0 ->> 'kind' = 'employee' then
        employee_id := (v_hits -> 0 ->> 'id')::uuid;
      else
        profile_id := (v_hits -> 0 ->> 'id')::uuid;
      end if;
      name := v_hits -> 0 ->> 'name';
    end if;
  end if;

  if employee_id is null and profile_id is null then
    if not is_admin() then
      raise exception '%người % chưa có trong Nhân lực', prefix, coalesce(v_name, v_code);
    end if;
    v_new := case when v_code is not null and v_name is not null then v_code || ' - ' || v_name
                  else coalesce(v_name, v_code) end;
    begin
      insert into employees (full_name) values (v_new) returning id into employee_id;
    exception
      -- A locked account keeps its name (0037): no employee may take it.
      when sqlstate 'PPDUP' then
        raise exception '%tên "%" trùng tên một tài khoản đang khoá', prefix, v_new;
      when unique_violation then
        raise exception '%tên "%" đã có trong Nhân lực', prefix, v_new;
    end;
    name := v_new;
    created := true;
    -- Later rows of this call find the new employee by its code too.
    v_at := strpos(v_new, ' - ');
    if v_at > 1 and p_state ? 'codes' then
      p_state := jsonb_set(p_state, array['codes', lower(left(v_new, v_at - 1))],
                           coalesce(p_state -> 'codes' -> lower(left(v_new, v_at - 1)), '[]'::jsonb)
                           || jsonb_build_array(jsonb_build_object('id', employee_id, 'name', v_new)));
    end if;
  end if;
  p_state := jsonb_set(p_state, array['people', v_key],
                       jsonb_build_object('employee_id', employee_id, 'profile_id', profile_id, 'name', name));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Lịch sử đề xuất (§9 RCV-2, B14, B15, B31, C19, CR-6, CR-10)
-- ---------------------------------------------------------------------------

-- vt_import_request_history(p jsonb, p_file_name text, p_summary jsonb)
-- returns jsonb
--   p = {projects, close_lines, requests:[{number, project_code,
--   request_date, lines:[{row, material_id, unit, qty, need_by, ycxk_no,
--   note, deliveries:[{row, delivered_on, qty, warehouse_id}]}]}]}. The
--   client has merged a material repeated in a request (B14). A number that
--   exists (number_key, B15) skips its whole request (CR-10); a number twice
--   in the payload is refused. Writes historical requests, lines (seq = file
--   order, need_by optional, closed = close_lines, B31) and deliveries
--   (warehouse optional: "Vị trí lưu trữ", CR-3). Unit = the catalogue unit
--   case-insensitively (C19). Returns {log_id, requests, lines, deliveries,
--   skipped_numbers, projects_created}.
create or replace function vt_import_request_history(p jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_requests jsonb;
  v_close    boolean;
  v_map      jsonb;
  n_prj      int;
  n_rows     int;
  rq         record;
  ln         record;
  dl         record;
  prefix     text;
  v_number   text;
  v_prj      uuid;
  v_date     date;
  v_lines    jsonb;
  v_dels     jsonb;
  v_req      uuid;
  v_line     uuid;
  v_mats     uuid[];
  v_mat      uuid;
  mat        vt_materials%rowtype;
  v_unit     text;
  v_qty      numeric;
  v_day      date;
  v_wh       uuid;
  v_skipped  jsonb := '[]'::jsonb;
  n_req      int := 0;
  n_lines    int := 0;
  n_dels     int := 0;
  v_log      uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_requests := p -> 'requests';
  if v_requests is null or jsonb_typeof(v_requests) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_close := vt_json_bool(p, 'close_lines', null);
  if v_close is null then
    raise exception 'Dữ liệu không hợp lệ (close_lines)';
  end if;
  perform vt_import_lock('request_history');
  if (select count(*) from jsonb_path_query(v_requests, 'lax $[*].lines[*]')) > 20000
     or (select count(*) from jsonb_path_query(v_requests, 'lax $[*].lines[*].deliveries[*]')) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  -- The sheet rows behind the payload: a line's first row and each delivery's.
  select count(distinct s.r) into n_rows
  from (select jsonb_path_query(v_requests, 'lax $[*].lines[*].row') as r
        union all
        select jsonb_path_query(v_requests, 'lax $[*].lines[*].deliveries[*].row')) s;

  select x.map, x.created into v_map, n_prj from vt_history_project_map(p -> 'projects') as x;

  for rq in
    select e.j, e.ord,
           row_number() over (
             partition by lower(regexp_replace(vt_json_text(e.j, 'number'), '\s+', ' ', 'g'))
             order by e.ord) as rank
    from jsonb_array_elements(v_requests) with ordinality as e(j, ord)
    order by e.ord
  loop
    -- A request has no row of its own: its messages name its first line's.
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(rq.j -> 'lines' -> 0 -> 'row') = 'number'
                                       then rq.j -> 'lines' -> 0 ->> 'row' end,
                                  rq.ord::text) || ': ';
    if jsonb_typeof(rq.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_number := vt_json_text(rq.j, 'number');
    if v_number is null then
      raise exception '%Thiếu số phiếu', prefix;
    end if;
    if rq.rank > 1 then
      raise exception '%Phiếu % lặp lại trong file', prefix, v_number;
    end if;
    -- CR-10: an existing number is skipped whole, unread.
    if exists (select 1 from vt_requests t
               where t.number_key = lower(regexp_replace(v_number, '\s+', ' ', 'g'))) then
      v_skipped := v_skipped || to_jsonb(v_number);
      continue;
    end if;
    v_prj := vt_history_project(v_map, vt_json_text(rq.j, 'project_code'), prefix);
    if v_prj is null then
      raise exception '%Thiếu mã dự án', prefix;
    end if;
    v_date := vt_json_day(rq.j, 'request_date', prefix);
    perform vt_check_day(v_date, prefix, false);
    v_lines := rq.j -> 'lines';
    if v_lines is null or jsonb_typeof(v_lines) <> 'array' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    if jsonb_array_length(v_lines) = 0 then
      raise exception '%Phiếu cần ít nhất một dòng', prefix;
    end if;

    insert into vt_requests (number, project_id, request_date, historical)
    values (v_number, v_prj, v_date, true)
    returning id into v_req;
    n_req := n_req + 1;
    v_mats := '{}';

    for ln in
      select x.j, x.ord from jsonb_array_elements(v_lines) with ordinality as x(j, ord) order by x.ord
    loop
      prefix := 'Dòng ' || coalesce(case when jsonb_typeof(ln.j -> 'row') = 'number' then ln.j ->> 'row' end,
                                    ln.ord::text) || ': ';
      if jsonb_typeof(ln.j) <> 'object' then
        raise exception '%Dữ liệu không hợp lệ', prefix;
      end if;
      v_mat := vt_json_uuid(ln.j, 'material_id', prefix);
      if v_mat is null then
        raise exception '%Thiếu vật tư', prefix;
      end if;
      select * into mat from vt_materials m where m.id = v_mat;
      if not found then
        raise exception '%Không tìm thấy vật tư', prefix;
      end if;
      if v_mat = any (v_mats) then
        raise exception '%Mã % lặp trong phiếu %', prefix, mat.code, v_number;
      end if;
      v_mats := v_mats || v_mat;
      v_unit := vt_json_text(ln.j, 'unit');
      if v_unit is null or lower(v_unit) <> lower(normalize(mat.unit, NFC)) then
        raise exception '%đơn vị % khác danh mục (%)', prefix, coalesce(v_unit, ''), mat.unit;
      end if;
      v_qty := vt_json_num(ln.j, 'qty', prefix);
      perform vt_check_qty(v_qty, prefix, false);
      v_dels := ln.j -> 'deliveries';
      if v_dels is null or jsonb_typeof(v_dels) = 'null' then
        v_dels := '[]'::jsonb;
      end if;
      if jsonb_typeof(v_dels) <> 'array' then
        raise exception '%Dữ liệu không hợp lệ', prefix;
      end if;

      insert into vt_request_lines (request_id, material_id, seq, qty, need_by, closed, closed_at, ycxk_no, note,
                                    historical)
      values (v_req, v_mat, ln.ord, v_qty, vt_json_day(ln.j, 'need_by', prefix), v_close,
              case when v_close then now() end, vt_json_text(ln.j, 'ycxk_no'), vt_json_text(ln.j, 'note'), true)
      returning id into v_line;
      n_lines := n_lines + 1;

      for dl in
        select x.j, x.ord from jsonb_array_elements(v_dels) with ordinality as x(j, ord) order by x.ord
      loop
        prefix := 'Dòng ' || coalesce(case when jsonb_typeof(dl.j -> 'row') = 'number' then dl.j ->> 'row' end,
                                      ln.ord::text) || ': ';
        if jsonb_typeof(dl.j) <> 'object' then
          raise exception '%Dữ liệu không hợp lệ', prefix;
        end if;
        v_day := vt_json_day(dl.j, 'delivered_on', prefix);
        perform vt_check_day(v_day, prefix, false);
        v_qty := vt_json_num(dl.j, 'qty', prefix);
        perform vt_check_qty(v_qty, prefix, false);
        v_wh := vt_json_uuid(dl.j, 'warehouse_id', prefix);
        if v_wh is not null then
          perform 1 from vt_warehouses w where w.id = v_wh;
          if not found then
            raise exception '%Không tìm thấy kho', prefix;
          end if;
        end if;
        insert into vt_deliveries (line_id, delivered_on, qty, warehouse_id, historical)
        values (v_line, v_day, v_qty, v_wh, true);
        n_dels := n_dels + 1;
      end loop;
    end loop;
  end loop;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('request_history', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'close_lines', v_close, 'requests', n_req, 'lines', n_lines, 'deliveries', n_dels,
            'skipped_numbers', v_skipped, 'projects_created', n_prj))
  returning id into v_log;
  return jsonb_build_object('log_id', v_log, 'requests', n_req, 'lines', n_lines, 'deliveries', n_dels,
                            'skipped_numbers', v_skipped, 'projects_created', n_prj);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Lịch sử cấp phát (§11 ISS-5, B5/B6, B10, CR-10)
-- ---------------------------------------------------------------------------

-- vt_import_issue_history(p jsonb, p_file_name text, p_summary jsonb)
-- returns jsonb
--   p = {projects, issues:[{project_code, issued_on, requester_name,
--   issuer_name, receiver_name, lines:[{row, material_id, unit, qty}]}]}, one
--   issue per (project, day, three names) as the client grouped them. The
--   three people are optional; unknown names become employees. A live
--   historical issue from before this call -- not an asset's B11 issue --
--   with the same project, day, three people (name snapshots,
--   case-insensitive) and the same multiset of (material, qty) is skipped
--   (CR-10). Lines: historical, no
--   warehouse, stock or movement (B10); CCDC/MMTB as quantity lines;
--   outside_budget as a live issue (B5/B6). Returns {log_id, issues, lines,
--   skipped, employees_created, projects_created}.
create or replace function vt_import_issue_history(p jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_issues   jsonb;
  v_map      jsonb;
  n_prj      int;
  n_rows     int;
  s          record;
  ln         record;
  v_head     text;
  prefix     text;
  v_prj      uuid;
  v_day      date;
  v_lines    jsonb;
  v_mat      uuid;
  mat        vt_materials%rowtype;
  v_unit     text;
  v_qty      numeric;
  a_mat      uuid[];
  a_qty      numeric[];
  v_sig      text;
  v_sigs     jsonb;
  req_emp    uuid;
  req_prof   uuid;
  req_name   text;
  iss_emp    uuid;
  iss_prof   uuid;
  iss_name   text;
  rcv_emp    uuid;
  rcv_prof   uuid;
  rcv_name   text;
  v_created  boolean;
  v_people   text[] := '{}';
  v_state    jsonb := '{}'::jsonb;
  v_issue    uuid;
  n          int;
  n_issues   int := 0;
  n_lines    int := 0;
  n_skipped  int := 0;
  v_log      uuid;
begin
  if not is_admin() then
    raise exception 'Chỉ admin được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_issues := p -> 'issues';
  if v_issues is null or jsonb_typeof(v_issues) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  if (select count(*) from jsonb_path_query(v_issues, 'lax $[*].lines[*]')) > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  perform vt_import_lock('issue_history');
  select count(distinct x.r) into n_rows from jsonb_path_query(v_issues, 'lax $[*].lines[*].row') as x(r);

  select x.map, x.created into v_map, n_prj from vt_history_project_map(p -> 'projects') as x;
  -- CR-10, read once: the signature of every live historical issue -- project,
  -- day, the three name snapshots (case-insensitive), its (material, qty)
  -- multiset -- that is not an asset's B11 issue (M-2). Issues this call
  -- writes are not in it, so two equal groups of one file are both kept.
  select coalesce(jsonb_object_agg(g.k, true), '{}'::jsonb) into v_sigs
  from (
    select distinct jsonb_build_array(
             i.project_id, i.issued_on, lower(i.requester_name), lower(i.issuer_name), lower(i.receiver_name),
             (select string_agg(l.material_id::text || ':' || trim_scale(l.qty)::text, ','
                                order by l.material_id, l.qty)
              from vt_issue_lines l where l.issue_id = i.id and not l.cancelled))::text as k
    from vt_issues i
    where i.historical and not i.cancelled
      and not exists (select 1 from vt_issue_lines la where la.issue_id = i.id and la.asset_id is not null)
  ) g;

  for s in
    select x.j, x.ord from jsonb_array_elements(v_issues) with ordinality as x(j, ord) order by x.ord
  loop
    -- An issue has no row of its own: its messages name its first line's.
    v_head := 'Dòng ' || coalesce(case when jsonb_typeof(s.j -> 'lines' -> 0 -> 'row') = 'number'
                                       then s.j -> 'lines' -> 0 ->> 'row' end,
                                  s.ord::text) || ': ';
    if jsonb_typeof(s.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', v_head;
    end if;
    v_prj := vt_history_project(v_map, vt_json_text(s.j, 'project_code'), v_head);
    if v_prj is null then
      raise exception '%Thiếu mã dự án', v_head;
    end if;
    v_day := vt_json_day(s.j, 'issued_on', v_head);
    perform vt_check_day(v_day, v_head, false);
    v_lines := s.j -> 'lines';
    if v_lines is null or jsonb_typeof(v_lines) <> 'array' then
      raise exception '%Dữ liệu không hợp lệ', v_head;
    end if;
    if jsonb_array_length(v_lines) = 0 then
      raise exception '%Phiếu cần ít nhất một dòng', v_head;
    end if;

    a_mat := '{}';
    a_qty := '{}';
    for ln in
      select x.j, x.ord from jsonb_array_elements(v_lines) with ordinality as x(j, ord) order by x.ord
    loop
      prefix := 'Dòng ' || coalesce(case when jsonb_typeof(ln.j -> 'row') = 'number' then ln.j ->> 'row' end,
                                    ln.ord::text) || ': ';
      if jsonb_typeof(ln.j) <> 'object' then
        raise exception '%Dữ liệu không hợp lệ', prefix;
      end if;
      v_mat := vt_json_uuid(ln.j, 'material_id', prefix);
      if v_mat is null then
        raise exception '%Thiếu vật tư', prefix;
      end if;
      select * into mat from vt_materials m where m.id = v_mat;
      if not found then
        raise exception '%Không tìm thấy vật tư', prefix;
      end if;
      v_unit := vt_json_text(ln.j, 'unit');
      if v_unit is null or lower(v_unit) <> lower(normalize(mat.unit, NFC)) then
        raise exception '%đơn vị % khác danh mục (%)', prefix, coalesce(v_unit, ''), mat.unit;
      end if;
      v_qty := vt_json_num(ln.j, 'qty', prefix);
      perform vt_check_qty(v_qty, prefix, false);
      a_mat := a_mat || v_mat;
      a_qty := a_qty || v_qty;
    end loop;

    select x.p_state, x.employee_id, x.profile_id, x.name, x.created
    into v_state, req_emp, req_prof, req_name, v_created
    from vt_import_person(null, vt_json_text(s.j, 'requester_name'), v_head, v_state) as x;
    if v_created then
      v_people := v_people || req_name;
    end if;
    select x.p_state, x.employee_id, x.profile_id, x.name, x.created
    into v_state, iss_emp, iss_prof, iss_name, v_created
    from vt_import_person(null, vt_json_text(s.j, 'issuer_name'), v_head, v_state) as x;
    if v_created then
      v_people := v_people || iss_name;
    end if;
    select x.p_state, x.employee_id, x.profile_id, x.name, x.created
    into v_state, rcv_emp, rcv_prof, rcv_name, v_created
    from vt_import_person(null, vt_json_text(s.j, 'receiver_name'), v_head, v_state) as x;
    if v_created then
      v_people := v_people || rcv_name;
    end if;

    -- CR-10: the same issue imported before this call is skipped.
    v_sig := jsonb_build_array(
      v_prj, v_day, lower(req_name), lower(iss_name), lower(rcv_name),
      (select string_agg(u.m::text || ':' || trim_scale(u.q)::text, ',' order by u.m, u.q)
       from unnest(a_mat, a_qty) as u(m, q)))::text;
    if v_sigs ? v_sig then
      n_skipped := n_skipped + 1;
      continue;
    end if;

    insert into vt_issues (project_id, issued_on,
                           requester_employee_id, requester_profile_id, requester_name,
                           issuer_employee_id, issuer_profile_id, issuer_name,
                           receiver_employee_id, receiver_profile_id, receiver_name, historical)
    values (v_prj, v_day, req_emp, req_prof, req_name, iss_emp, iss_prof, iss_name,
            rcv_emp, rcv_prof, rcv_name, true)
    returning id into v_issue;
    n_issues := n_issues + 1;
    insert into vt_issue_lines (issue_id, seq, material_id, qty, outside_budget, historical)
    select v_issue, u.ord, u.m, u.q,
           not exists (select 1 from vt_budget_lines b
                       where b.project_id = v_prj and b.material_id = u.m and b.removed_at is null and b.qty > 0),
           true
    from unnest(a_mat, a_qty) with ordinality as u(m, q, ord);
    get diagnostics n = row_count;
    n_lines := n_lines + n;
  end loop;

  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('issue_history', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'issues', n_issues, 'lines', n_lines, 'skipped', n_skipped,
            'employees_created', to_jsonb(v_people), 'projects_created', n_prj))
  returning id into v_log;
  return jsonb_build_object('log_id', v_log, 'issues', n_issues, 'lines', n_lines, 'skipped', n_skipped,
                            'employees_created', to_jsonb(v_people), 'projects_created', n_prj);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Tài sản (§12 AST-2, B8, B11, C11, CR-8, CR-10, R-MMTBDUE)
-- ---------------------------------------------------------------------------

-- vt_import_assets(p jsonb, p_file_name text, p_summary jsonb) returns jsonb
--   p = {projects, rows:[{row, mgmt_code, material_id, name, full_name,
--   model, maker, unit, team, dept, remark, project_code, kx_warehouse_id,
--   received_on, returned_on, return_due_on, holder_code, holder_name,
--   place_warehouse_id}]}. Admin or Thủ kho (C11, CR-8). An existing Mã quản
--   lý is skipped (CR-10); twice in the file is refused. Mã VTTB optional
--   (B8), else a CCDC/MMTB material; a missing name / unit takes the
--   material's. Where the asset ends:
--     * kx_warehouse_id ("Dự án" names a KX… warehouse) -> in stock there;
--     * else returned_on -> in stock at place_warehouse_id, else KXDVTH;
--     * else issued to the holder (vt_import_person on holder_code /
--       holder_name; created by the admin only), on the row's project (none
--       when blank), due back on return_due_on (R-MMTBDUE); with neither
--       holder nor project -> 'Dòng N: thiếu người nhận và dự án' (M-4).
--   An in-stock asset keeps no project, holder or Hạn trả. Historical events:
--   'register' on coalesce(received_on, today); 'issue' on received_on when
--   the asset was out (issued, or returned) -- a KX row's Ngày nhận is the
--   day the warehouse got it, so it registers only; 'return' on returned_on
--   into the warehouse. B11: an issued asset with a material and a project
--   gets a historical issue line (qty 1, its asset), one historical issue per
--   (project, coalesce(received_on, today), holder) of this call, the holder
--   as receiver. No movements (R-HIST); assets in stock change the material's
--   stock, so the materials are locked first (B22). Returns {log_id, added,
--   skipped, in_stock, issued, employees_created, projects_created}.
create or replace function vt_import_assets(p jsonb, p_file_name text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows     jsonb;
  v_all_mats uuid[];
  v_map      jsonb;
  n_prj      int;
  n_rows     int;
  v_kxdvth   uuid;
  v_today    date := vt_today();
  r          record;
  prefix     text;
  v_code     text;
  v_mat      uuid;
  v_grp      text;
  v_mname    text;
  v_munit    text;
  v_name     text;
  v_recv     date;
  v_ret      date;
  v_due      date;
  v_kx       uuid;
  v_place    uuid;
  v_prj      uuid;
  v_hcode    text;
  v_hname    text;
  v_person   text;
  h_emp      uuid;
  h_prof     uuid;
  h_name     text;
  v_created  boolean;
  v_status   text;
  v_wh       uuid;
  v_active   boolean;
  v_asset    uuid;
  v_key      text;
  v_groups   jsonb := '{}'::jsonb;
  v_issue    uuid;
  v_line     uuid;
  v_people   text[] := '{}';
  v_state    jsonb := '{}'::jsonb;
  n_added    int := 0;
  n_skipped  int := 0;
  n_stock    int := 0;
  n_issued   int := 0;
  v_log      uuid;
begin
  if not vt_is_writer() then
    raise exception 'Chỉ admin hoặc Thủ kho được thực hiện thao tác này' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object'
     or (p_summary is not null and jsonb_typeof(p_summary) <> 'object') then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  v_rows := p -> 'rows';
  if v_rows is null or jsonb_typeof(v_rows) <> 'array' then
    raise exception 'Dữ liệu không hợp lệ';
  end if;
  n_rows := jsonb_array_length(v_rows);
  if n_rows > 20000 then
    raise exception 'File vượt quá 20 000 dòng';
  end if;
  perform vt_import_lock('asset_history');
  v_all_mats := vt_json_ids(v_rows, 'material_id');
  perform vt_lock_materials(v_all_mats);

  select x.map, x.created into v_map, n_prj from vt_history_project_map(p -> 'projects') as x;
  select w.id into v_kxdvth from vt_warehouses w where lower(btrim(w.name)) = 'kxdvth';

  for r in
    select e.j, e.ord,
           row_number() over (partition by lower(vt_json_text(e.j, 'mgmt_code')) order by e.ord) as rank
    from jsonb_array_elements(v_rows) with ordinality as e(j, ord)
    order by e.ord
  loop
    prefix := 'Dòng ' || coalesce(case when jsonb_typeof(r.j -> 'row') = 'number' then r.j ->> 'row' end,
                                  r.ord::text) || ': ';
    if jsonb_typeof(r.j) <> 'object' then
      raise exception '%Dữ liệu không hợp lệ', prefix;
    end if;
    v_code := vt_json_text(r.j, 'mgmt_code');
    if v_code is null then
      raise exception '%Thiếu mã quản lý', prefix;
    end if;
    if r.rank > 1 then
      raise exception '%Mã quản lý % lặp lại trong file', prefix, v_code;
    end if;
    -- CR-10: an existing Mã quản lý is skipped, unread.
    if exists (select 1 from vt_assets a where lower(a.mgmt_code) = lower(v_code)) then
      n_skipped := n_skipped + 1;
      continue;
    end if;

    v_mat := vt_json_uuid(r.j, 'material_id', prefix);
    v_mname := null;
    v_munit := null;
    if v_mat is not null then
      select m.grp, m.name, m.unit into v_grp, v_mname, v_munit from vt_materials m where m.id = v_mat;
      if not found then
        raise exception '%Không tìm thấy vật tư', prefix;
      end if;
      if not vt_is_asset_group(v_grp) then
        raise exception '%Mã VTTB không phải CCDC/MMTB', prefix;
      end if;
    end if;
    v_name := coalesce(vt_json_text(r.j, 'name'), v_mname);
    if v_name is null then
      raise exception '%Thiếu tên tài sản', prefix;
    end if;
    v_recv := vt_json_day(r.j, 'received_on', prefix);
    if v_recv is not null then
      perform vt_check_day(v_recv, prefix, false);
    end if;
    v_ret := vt_json_day(r.j, 'returned_on', prefix);
    if v_ret is not null then
      perform vt_check_day(v_ret, prefix, false);
      if v_ret < v_recv then
        raise exception '%Ngày trả trước ngày nhận', prefix;
      end if;
    end if;
    v_due := vt_json_day(r.j, 'return_due_on', prefix);
    v_kx := vt_json_uuid(r.j, 'kx_warehouse_id', prefix);
    v_place := vt_json_uuid(r.j, 'place_warehouse_id', prefix);
    v_prj := vt_history_project(v_map, vt_json_text(r.j, 'project_code'), prefix);
    v_hcode := vt_json_text(r.j, 'holder_code');
    v_hname := vt_json_text(r.j, 'holder_name');
    v_person := case when v_hcode is not null and v_hname is not null then v_hcode || ' - ' || v_hname
                     else coalesce(v_hname, v_hcode) end;
    h_emp := null;
    h_prof := null;
    h_name := null;

    if v_kx is not null or v_ret is not null then
      v_status := 'in_stock';
      v_wh := coalesce(v_kx, v_place, v_kxdvth);
      if v_wh is null then
        raise exception '%Không tìm thấy kho KXDVTH', prefix;
      end if;
      select w.active into v_active from vt_warehouses w where w.id = v_wh;
      if not found then
        raise exception '%Không tìm thấy kho', prefix;
      end if;
      if not v_active then
        raise exception '%Kho đã ngưng sử dụng', prefix;
      end if;
    else
      v_status := 'issued';
      v_wh := null;
      -- M-4 ruling: an issued asset names its holder or its project.
      if v_hcode is null and v_hname is null and v_prj is null then
        raise exception '%thiếu người nhận và dự án', prefix;
      end if;
      select x.p_state, x.employee_id, x.profile_id, x.name, x.created
      into v_state, h_emp, h_prof, h_name, v_created
      from vt_import_person(v_hcode, v_hname, prefix, v_state) as x;
      if v_created then
        v_people := v_people || h_name;
      end if;
      v_person := h_name;
      if v_due < v_recv then
        raise exception '%Hạn trả trước ngày nhận', prefix;
      end if;
    end if;

    insert into vt_assets (mgmt_code, material_id, name, full_name, model, maker, unit, team, dept, remark,
                           status, warehouse_id, holder_employee_id, holder_profile_id, holder_name,
                           return_due_on, project_id)
    values (v_code, v_mat, v_name, vt_json_text(r.j, 'full_name'), vt_json_text(r.j, 'model'),
            vt_json_text(r.j, 'maker'), coalesce(vt_json_text(r.j, 'unit'), v_munit), vt_json_text(r.j, 'team'),
            vt_json_text(r.j, 'dept'), vt_json_text(r.j, 'remark'), v_status, v_wh, h_emp, h_prof, h_name,
            case when v_status = 'issued' then v_due end, case when v_status = 'issued' then v_prj end)
    returning id into v_asset;
    n_added := n_added + 1;
    insert into vt_asset_events (asset_id, kind, event_on, warehouse_id, historical)
    values (v_asset, 'register', coalesce(v_recv, v_today),
            case when v_status = 'in_stock' and v_ret is null then v_wh end, true);

    v_line := null;
    if v_status = 'issued' then
      n_issued := n_issued + 1;
      -- B11: the issue this asset went out on, so I and T stay consistent.
      if v_mat is not null and v_prj is not null then
        v_key := v_prj::text || '|' || coalesce(v_recv, v_today)::text || '|' || coalesce(h_emp::text, '')
                 || '|' || coalesce(h_prof::text, '') || '|' || coalesce(lower(h_name), '');
        v_issue := (v_groups ->> v_key)::uuid;
        if v_issue is null then
          insert into vt_issues (project_id, issued_on, receiver_employee_id, receiver_profile_id, receiver_name,
                                 historical)
          values (v_prj, coalesce(v_recv, v_today), h_emp, h_prof, h_name, true)
          returning id into v_issue;
          v_groups := v_groups || jsonb_build_object(v_key, v_issue);
        end if;
        insert into vt_issue_lines (issue_id, seq, material_id, qty, asset_id, outside_budget, historical)
        values (v_issue,
                (select coalesce(max(l.seq), 0) + 1 from vt_issue_lines l where l.issue_id = v_issue),
                v_mat, 1, v_asset,
                not exists (select 1 from vt_budget_lines b
                            where b.project_id = v_prj and b.material_id = v_mat and b.removed_at is null
                              and b.qty > 0),
                true)
        returning id into v_line;
      end if;
    else
      n_stock := n_stock + 1;
    end if;
    if v_recv is not null and not (v_kx is not null and v_ret is null) then
      insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, ref_issue_line_id, historical)
      values (v_asset, 'issue', v_recv, v_prj, v_person, v_line, true);
    end if;
    if v_ret is not null then
      insert into vt_asset_events (asset_id, kind, event_on, project_id, person_name, warehouse_id, historical)
      values (v_asset, 'return', v_ret, v_prj, v_person, v_wh, true);
    end if;
  end loop;

  perform vt_assert_no_negative(v_all_mats, 'Không đủ tồn');
  insert into vt_import_log (kind, file_name, row_count, summary)
  values ('asset_history', coalesce(btrim(p_file_name), ''), n_rows,
          coalesce(p_summary, '{}'::jsonb) || jsonb_build_object(
            'rows', n_rows, 'added', n_added, 'skipped', n_skipped, 'in_stock', n_stock, 'issued', n_issued,
            'employees_created', to_jsonb(v_people), 'projects_created', n_prj))
  returning id into v_log;
  return jsonb_build_object('log_id', v_log, 'added', n_added, 'skipped', n_skipped, 'in_stock', n_stock,
                            'issued', n_issued, 'employees_created', to_jsonb(v_people),
                            'projects_created', n_prj);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------
-- Functions are executable by PUBLIC unless told otherwise (0022, 0028).
revoke all on function vt_import_lock(text) from public, anon, authenticated;
revoke all on function vt_history_project_map(jsonb) from public, anon, authenticated;
revoke all on function vt_history_project(jsonb, text, text) from public, anon, authenticated;
revoke all on function vt_import_person(text, text, text, jsonb) from public, anon, authenticated;

revoke all on function vt_import_request_history(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_request_history(jsonb, text, jsonb) to authenticated;
revoke all on function vt_import_issue_history(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_issue_history(jsonb, text, jsonb) to authenticated;
revoke all on function vt_import_assets(jsonb, text, jsonb) from public, anon;
grant execute on function vt_import_assets(jsonb, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Prove it
-- ---------------------------------------------------------------------------
do $$
declare
  n           int;
  f           text;
  rpcs        text[] := array['vt_import_request_history', 'vt_import_issue_history', 'vt_import_assets'];
  rpc_sigs    text[] := array[
    'public.vt_import_request_history(jsonb, text, jsonb)', 'public.vt_import_issue_history(jsonb, text, jsonb)',
    'public.vt_import_assets(jsonb, text, jsonb)'];
  helpers     text[] := array['vt_import_lock', 'vt_history_project_map', 'vt_history_project',
                              'vt_import_person'];
  helper_sigs text[] := array[
    'public.vt_import_lock(text)', 'public.vt_history_project_map(jsonb)',
    'public.vt_history_project(jsonb, text, text)', 'public.vt_import_person(text, text, text, jsonb)'];
  admin_id    uuid;
  sk_id       uuid;
  acc_id      uuid;
  emp_id      uuid;
  emp_code_id uuid;
  emp_k       uuid;
  emp_d       uuid;
  emp_m       uuid;
  new_emp     uuid;
  suffix      text := replace(gen_random_uuid()::text, '-', '');
  today       date := vt_today();
  msg         text;
  res         jsonb;
  p1          jsonb;
  p2          jsonb;
  p3          jsonb;
  wh          uuid;
  kxdvth      uuid;
  mq          uuid;
  ma          uuid;
  prj         uuid;
  prj_old     uuid;
  rq1         uuid;
  lq1         uuid;
  iss1        uuid;
  a1          uuid;
  a2          uuid;
  a3          uuid;
  a4          uuid;
  a5          uuid;
  l3          uuid;
begin
  -- The three client functions: one overload each, security definer,
  -- pinned, not executable by anon, executable by authenticated.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs)
    and prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 3 then
    raise exception '0048: % of the 3 functions are a pinned security definer', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs);
  if n <> 3 then
    raise exception '0048: expected exactly 3 function overloads, found %', n;
  end if;
  foreach f in array rpc_sigs loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0048: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0048: authenticated cannot execute %', f;
    end if;
  end loop;

  -- The four helpers: invoker, pinned, one overload, nobody else's.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers)
    and not prosecdef and proconfig @> array['search_path=public, pg_temp'];
  if n <> 4 then
    raise exception '0048: % of the 4 helpers are a pinned security invoker', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (helpers);
  if n <> 4 then
    raise exception '0048: expected exactly 4 helper overloads, found %', n;
  end if;
  foreach f in array helper_sigs loop
    if has_function_privilege('anon', f, 'execute')
       or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0048: anon or authenticated can execute internal %', f;
    end if;
  end loop;

  -- Caller checks (§1, C11, CR-8), 42501: two admin-only, one writer.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname in ('vt_import_request_history', 'vt_import_issue_history')
    and prosrc like '%if not is_admin() then%'
    and prosrc like '%Chỉ admin được thực hiện thao tác này%'
    and prosrc like '%errcode = ''42501''%';
  if n <> 2 then
    raise exception '0048: % of the 2 admin functions check is_admin() with 42501', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'vt_import_assets'
    and prosrc like '%if not vt_is_writer() then%'
    and prosrc like '%Chỉ admin hoặc Thủ kho được thực hiện thao tác này%'
    and prosrc like '%errcode = ''42501''%';
  if n <> 1 then
    raise exception '0048: vt_import_assets does not check vt_is_writer() with 42501';
  end if;

  -- R-HIST: nothing here writes the stock ledger. The one advisory lock is
  -- vt_import_lock's, taken by each import for its own kind (M-1). B22: the
  -- asset import, which puts assets in stock, locks through
  -- vt_lock_materials and asserts.
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = any (rpcs || helpers)
    and (prosrc like '%vt_movements%' or (prosrc like '%pg_advisory%' and proname <> 'vt_import_lock'));
  if n <> 0 then
    raise exception '0048: % functions touch vt_movements or take an advisory lock directly', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace
    and ((proname = 'vt_import_request_history' and prosrc like '%vt_import_lock(''request_history'')%')
      or (proname = 'vt_import_issue_history' and prosrc like '%vt_import_lock(''issue_history'')%')
      or (proname = 'vt_import_assets' and prosrc like '%vt_import_lock(''asset_history'')%'));
  if n <> 3 then
    raise exception '0048: % of the 3 imports take their kind''s vt_import_lock', n;
  end if;
  select count(*) into n from pg_proc
  where pronamespace = 'public'::regnamespace and proname = 'vt_import_assets'
    and prosrc like '%vt_lock_materials(%' and prosrc like '%vt_assert_no_negative(%';
  if n <> 1 then
    raise exception '0048: vt_import_assets does not lock and assert';
  end if;

  -- And really refuse: a migration session has no caller.
  begin
    perform vt_import_request_history('{}'::jsonb, '', '{}'::jsonb);
    raise exception '0048: vt_import_request_history ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_issue_history('{}'::jsonb, '', '{}'::jsonb);
    raise exception '0048: vt_import_issue_history ran with no caller';
  exception when insufficient_privilege then null;
  end;
  begin
    perform vt_import_assets('{}'::jsonb, '', '{}'::jsonb);
    raise exception '0048: vt_import_assets ran with no caller';
  exception when insufficient_privilege then null;
  end;

  -- Behaviour on probe rows that are rolled back (VTPRB below), acting as an
  -- admin and as a Thủ kho. The callers are the oldest active admin and
  -- storekeeper profiles, or -- on a database without one -- a probe auth
  -- user and profile created and rolled back here; the account a name
  -- matches (B3) is always a probe one. request.jwt.claims is set
  -- transaction-locally inside the probe's subtransaction, so the rollback
  -- unsets it too.
  begin
    select pr.id into admin_id from profiles pr
    where pr.role = 'admin' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if admin_id is null then
      admin_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0048_probe_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (admin_id, '__0048_probe_' || suffix, '0048 probe ' || suffix, 'admin', true);
    end if;
    select pr.id into sk_id from profiles pr
    where pr.role = 'storekeeper' and pr.active
    order by pr.created_at, pr.id
    limit 1;
    if sk_id is null then
      sk_id := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email)
      values (sk_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
              '__0048_probe_kho_' || suffix || '@app.local');
      insert into profiles (id, username, full_name, role, active)
      values (sk_id, '__0048_probe_kho_' || suffix, '0048 probe thủ kho ' || suffix, 'storekeeper', true);
    end if;
    acc_id := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email)
    values (acc_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            '__0048_probe_acc_' || suffix || '@app.local');
    insert into profiles (id, username, full_name, role, active)
    values (acc_id, '__0048_probe_acc_' || suffix, 'P48 Tài khoản ' || suffix, 'viewer', true);
    insert into employees (full_name) values ('P48 Nhân viên ' || suffix) returning id into emp_id;
    insert into employees (full_name) values ('P48C' || suffix || ' - Probe mã') returning id into emp_code_id;
    insert into employees (full_name) values ('P48K' || suffix) returning id into emp_k;
    insert into employees (full_name) values ('P48D' || suffix || ' - Trùng tên ' || suffix) returning id into emp_d;
    insert into employees (full_name) values ('P48M1' || suffix || ' - Mn ' || suffix) returning id into emp_m;

    -- As the admin: the master rows the imports name (0046).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    if not is_admin() then
      raise exception '0048: the probe cannot act as an admin';
    end if;
    select w.id into kxdvth from vt_warehouses w where lower(btrim(w.name)) = 'kxdvth' and w.active;
    if kxdvth is null then
      raise exception '0048: the seeded warehouse KXDVTH is missing or stopped';
    end if;
    wh := vt_save_warehouse(null, 'Probe kho 0048 ' || suffix, true);
    mq := vt_save_material(jsonb_build_object(
      'code', 'P48Q-' || suffix, 'name', 'Probe vật tư', 'grp', 'VTTH', 'unit', 'Cái', 'active', true));
    ma := vt_save_material(jsonb_build_object(
      'code', 'P48A-' || suffix, 'name', 'Probe CCDC', 'grp', 'CCDC', 'unit', 'Cái', 'active', true));
    prj := vt_create_project(jsonb_build_object('name', 'Probe dự án 0048 ' || suffix, 'code', 'P48-' || suffix));
    perform vt_update_budget_line(prj, mq, 100, null);

    -- Lịch sử đề xuất (RCV-2): a known code in another case, an unknown one
    -- mapped to "Tạo dự án cũ", Đóng các dòng lịch sử on (B31).
    p1 := jsonb_build_object(
      'projects', jsonb_build_array(jsonb_build_object('code', 'P48OLD-' || suffix, 'project_id', null)),
      'close_lines', true,
      'requests', jsonb_build_array(
        jsonb_build_object(
          'number', 'P48-R1-' || suffix, 'project_code', 'p48-' || suffix,
          'request_date', to_char(today - 10, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(
            jsonb_build_object(
              'row', 2, 'material_id', mq, 'unit', 'cái', 'qty', 10, 'need_by', null, 'ycxk_no', 'YC-1',
              'note', null,
              'deliveries', jsonb_build_array(
                jsonb_build_object('row', 2, 'delivered_on', to_char(today - 5, 'YYYY-MM-DD'), 'qty', 4,
                                   'warehouse_id', wh),
                jsonb_build_object('row', 3, 'delivered_on', to_char(today - 4, 'YYYY-MM-DD'), 'qty', 6,
                                   'warehouse_id', null))),
            jsonb_build_object(
              'row', 4, 'material_id', ma, 'unit', 'Cái', 'qty', 2, 'need_by', to_char(today + 5, 'YYYY-MM-DD'),
              'ycxk_no', null, 'note', ' Ghi chú ', 'deliveries', jsonb_build_array()))),
        jsonb_build_object(
          'number', 'P48-R2-' || suffix, 'project_code', 'P48OLD-' || suffix,
          'request_date', to_char(today - 20, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(
            jsonb_build_object(
              'row', 5, 'material_id', mq, 'unit', 'Cái', 'qty', 1.5, 'need_by', null, 'ycxk_no', null,
              'note', null, 'deliveries', jsonb_build_array())))));
    res := vt_import_request_history(p1, 'fact_request.xlsx', '{"probe": true}'::jsonb);
    select pr.id into prj_old from projects pr
    where pr.code = 'P48OLD-' || suffix and pr.name = pr.code and not pr.active;
    select r.id into rq1 from vt_requests r
    where r.number = 'P48-R1-' || suffix and r.project_id = prj and r.request_date = today - 10 and r.historical;
    select l.id into lq1 from vt_request_lines l
    where l.request_id = rq1 and l.material_id = mq and l.seq = 1 and l.qty = 10 and l.need_by is null
      and l.ycxk_no = 'YC-1' and l.closed and l.closed_at is not null and l.historical;
    if (res ->> 'requests')::int <> 2 or (res ->> 'lines')::int <> 3 or (res ->> 'deliveries')::int <> 2
       or (res ->> 'projects_created')::int <> 1 or res -> 'skipped_numbers' <> '[]'::jsonb
       or prj_old is null or rq1 is null or lq1 is null
       or not exists (
         select 1 from vt_request_lines l
         where l.request_id = rq1 and l.material_id = ma and l.seq = 2 and l.need_by = today + 5
           and l.note = 'Ghi chú' and l.closed and l.historical)
       or (select count(*) from vt_deliveries d
           where d.line_id = lq1 and d.historical and not d.cancelled) <> 2
       or not exists (
         select 1 from vt_deliveries d where d.line_id = lq1 and d.qty = 4 and d.delivered_on = today - 5
           and d.warehouse_id = wh)
       or not exists (
         select 1 from vt_deliveries d where d.line_id = lq1 and d.qty = 6 and d.warehouse_id is null)
       or not exists (
         select 1 from vt_requests r join vt_request_lines l on l.request_id = r.id
         where r.number = 'P48-R2-' || suffix and r.project_id = prj_old and r.historical
           and l.qty = 1.5 and l.closed and l.historical)
       or not exists (
         select 1 from vt_import_log g
         where g.id = (res ->> 'log_id')::uuid and g.kind = 'request_history' and g.row_count = 4
           and g.file_name = 'fact_request.xlsx' and g.summary ->> 'probe' = 'true'
           and (g.summary ->> 'requests')::int = 2) then
      raise exception '0048: vt_import_request_history did not write the history (%)', res;
    end if;

    -- Đóng các dòng lịch sử off; a number already there (any spacing, any
    -- case) is skipped (B15, CR-10).
    res := vt_import_request_history(jsonb_build_object(
      'projects', '[]'::jsonb, 'close_lines', false,
      'requests', jsonb_build_array(
        jsonb_build_object(
          'number', ' p48-r1-' || suffix || ' ', 'project_code', 'P48-' || suffix,
          'request_date', to_char(today - 10, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object(
            'row', 2, 'material_id', mq, 'unit', 'Cái', 'qty', 99, 'deliveries', jsonb_build_array()))),
        jsonb_build_object(
          'number', 'P48-R3-' || suffix, 'project_code', 'P48-' || suffix,
          'request_date', to_char(today - 1, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object(
            'row', 6, 'material_id', mq, 'unit', 'Cái', 'qty', 3, 'deliveries', jsonb_build_array()))))),
      'f2.xlsx', null);
    if (res ->> 'requests')::int <> 1 or (res ->> 'lines')::int <> 1
       or res -> 'skipped_numbers' <> jsonb_build_array('p48-r1-' || suffix)
       or not exists (
         select 1 from vt_requests r join vt_request_lines l on l.request_id = r.id
         where r.number = 'P48-R3-' || suffix and r.historical and not l.closed and l.closed_at is null
           and l.historical)
       or exists (select 1 from vt_request_lines l where l.request_id = rq1 and l.qty = 99) then
      raise exception '0048: vt_import_request_history close_lines off / skip (%)', res;
    end if;

    -- Refused whole: an unmapped code, a date that is not ISO, a unit that
    -- is not the catalogue's (C19).
    msg := null;
    begin
      perform vt_import_request_history(jsonb_build_object(
        'projects', '[]'::jsonb, 'close_lines', true,
        'requests', jsonb_build_array(jsonb_build_object(
          'number', 'P48-R4-' || suffix, 'project_code', 'P48NONE-' || suffix,
          'request_date', to_char(today - 1, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object(
            'row', 7, 'material_id', mq, 'unit', 'Cái', 'qty', 1, 'deliveries', jsonb_build_array()))))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 7: mã dự án P48NONE-' || suffix || ' chưa được xử lý' then
      raise exception '0048: vt_import_request_history took an unmapped project code (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_import_request_history(jsonb_build_object(
        'projects', '[]'::jsonb, 'close_lines', true,
        'requests', jsonb_build_array(jsonb_build_object(
          'number', 'P48-R5-' || suffix, 'project_code', 'P48-' || suffix,
          'request_date', to_char(today - 1, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object(
            'row', 8, 'material_id', mq, 'unit', 'Cái', 'qty', 1,
            'deliveries', jsonb_build_array(jsonb_build_object(
              'row', 8, 'delivered_on', '05/12/2026', 'qty', 1, 'warehouse_id', null))))))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 8: ngày không hợp lệ (05/12/2026)' then
      raise exception '0048: vt_import_request_history took a text date (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_import_request_history(jsonb_build_object(
        'projects', '[]'::jsonb, 'close_lines', true,
        'requests', jsonb_build_array(jsonb_build_object(
          'number', 'P48-R6-' || suffix, 'project_code', 'P48-' || suffix,
          'request_date', to_char(today - 1, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object(
            'row', 9, 'material_id', mq, 'unit', 'kg', 'qty', 1, 'deliveries', jsonb_build_array()))))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 9: đơn vị kg khác danh mục (Cái)' then
      raise exception '0048: vt_import_request_history took another unit (%)', msg;
    end if;
    if exists (select 1 from vt_requests r
               where r.number in ('P48-R4-' || suffix, 'P48-R5-' || suffix, 'P48-R6-' || suffix)) then
      raise exception '0048: a refused request history import wrote a request';
    end if;

    -- The same file again writes nothing (CR-10).
    res := vt_import_request_history(p1, 'fact_request.xlsx', null);
    if (res ->> 'requests')::int <> 0 or (res ->> 'lines')::int <> 0 or (res ->> 'deliveries')::int <> 0
       or (res ->> 'projects_created')::int <> 0 or jsonb_array_length(res -> 'skipped_numbers') <> 2
       or (select count(*) from vt_requests r where r.number like 'P48-R_-' || suffix) <> 3
       or (select count(*) from projects pr where lower(pr.code) = lower('P48OLD-' || suffix)) <> 1 then
      raise exception '0048: re-running the request history wrote again (%)', res;
    end if;

    -- Lịch sử cấp phát (ISS-5): an employee by the part after ' - ', an
    -- account (B3), a new employee reused by the next issue, a code mapped
    -- to an existing project, a CCDC quantity line.
    p2 := jsonb_build_object(
      'projects', jsonb_build_array(jsonb_build_object('code', 'P48MAP-' || suffix, 'project_id', prj)),
      'issues', jsonb_build_array(
        jsonb_build_object(
          'project_code', 'P48-' || suffix, 'issued_on', to_char(today - 3, 'YYYY-MM-DD'),
          'requester_name', 'MC48 - P48 Nhân viên ' || suffix, 'issuer_name', 'p48 tài khoản ' || suffix,
          'receiver_name', 'P48 Người mới ' || suffix,
          'lines', jsonb_build_array(
            jsonb_build_object('row', 2, 'material_id', mq, 'unit', 'Cái', 'qty', 3),
            jsonb_build_object('row', 3, 'material_id', ma, 'unit', 'cái', 'qty', 1))),
        jsonb_build_object(
          'project_code', 'P48MAP-' || suffix, 'issued_on', to_char(today - 2, 'YYYY-MM-DD'),
          'requester_name', null, 'issuer_name', null, 'receiver_name', ' p48 người mới ' || suffix,
          'lines', jsonb_build_array(
            jsonb_build_object('row', 4, 'material_id', mq, 'unit', 'Cái', 'qty', 1.5)))));
    res := vt_import_issue_history(p2, 'fact_capphat.xlsx', '{}'::jsonb);
    select e.id into new_emp from employees e where e.full_name = 'P48 Người mới ' || suffix;
    select i.id into iss1 from vt_issues i
    where i.project_id = prj and i.issued_on = today - 3 and i.historical and not i.cancelled
      and i.requester_employee_id = emp_id and i.requester_profile_id is null
      and i.requester_name = 'P48 Nhân viên ' || suffix
      and i.issuer_profile_id = acc_id and i.issuer_employee_id is null
      and i.issuer_name = 'P48 Tài khoản ' || suffix
      and i.receiver_employee_id = new_emp;
    if (res ->> 'issues')::int <> 2 or (res ->> 'lines')::int <> 3 or (res ->> 'skipped')::int <> 0
       or res -> 'employees_created' <> jsonb_build_array('P48 Người mới ' || suffix)
       or (res ->> 'projects_created')::int <> 0
       or new_emp is null or iss1 is null
       or not exists (
         select 1 from vt_issue_lines l
         where l.issue_id = iss1 and l.seq = 1 and l.material_id = mq and l.qty = 3 and not l.outside_budget
           and l.historical and l.warehouse_id is null and l.stock_before is null and l.stock_after is null)
       or not exists (
         select 1 from vt_issue_lines l
         where l.issue_id = iss1 and l.seq = 2 and l.material_id = ma and l.qty = 1 and l.outside_budget
           and l.asset_id is null and l.historical)
       or not exists (
         select 1 from vt_issues i join vt_issue_lines l on l.issue_id = i.id
         where i.project_id = prj and i.issued_on = today - 2 and i.historical
           and i.requester_name is null and i.issuer_name is null
           and i.receiver_employee_id = new_emp and i.receiver_name = 'P48 Người mới ' || suffix
           and l.qty = 1.5 and l.historical)
       or not exists (
         select 1 from vt_import_log g
         where g.id = (res ->> 'log_id')::uuid and g.kind = 'issue_history' and g.row_count = 3
           and g.file_name = 'fact_capphat.xlsx') then
      raise exception '0048: vt_import_issue_history did not write the history (%)', res;
    end if;
    msg := null;
    begin
      perform vt_import_issue_history(jsonb_build_object(
        'projects', '[]'::jsonb,
        'issues', jsonb_build_array(jsonb_build_object(
          'project_code', 'P48-' || suffix, 'issued_on', to_char(today + 1, 'YYYY-MM-DD'),
          'lines', jsonb_build_array(jsonb_build_object('row', 5, 'material_id', mq, 'unit', 'Cái', 'qty', 1))))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 5: Không nhập được ngày trong tương lai ('
                            || to_char(today + 1, 'DD/MM/YYYY') || ')' then
      raise exception '0048: vt_import_issue_history took a future day (%)', msg;
    end if;
    res := vt_import_issue_history(p2, 'fact_capphat.xlsx', null);
    if (res ->> 'issues')::int <> 0 or (res ->> 'lines')::int <> 0 or (res ->> 'skipped')::int <> 2
       or res -> 'employees_created' <> '[]'::jsonb
       or (select count(*) from vt_issues i where i.project_id = prj and i.historical) <> 2
       or (select count(*) from employees e where lower(e.full_name) = lower('P48 Người mới ' || suffix)) <> 1 then
      raise exception '0048: re-running the issue history wrote again (%)', res;
    end if;

    -- Tài sản (AST-2) as the admin: KX -> that warehouse; returned -> KXDVTH;
    -- issued with a Hạn trả to a new holder (created '<code> - <name>'),
    -- to a holder by Mã nhân viên, and again to the new holder the same day
    -- (one B11 issue).
    p3 := jsonb_build_object(
      'projects', '[]'::jsonb,
      'rows', jsonb_build_array(
        jsonb_build_object(
          'row', 2, 'mgmt_code', 'P48-A1-' || suffix, 'material_id', ma, 'name', 'Probe máy 1',
          'kx_warehouse_id', wh, 'received_on', to_char(today - 30, 'YYYY-MM-DD')),
        jsonb_build_object(
          'row', 3, 'mgmt_code', 'P48-A2-' || suffix, 'material_id', null, 'name', 'Probe máy cũ',
          'project_code', 'p48old-' || suffix, 'received_on', to_char(today - 30, 'YYYY-MM-DD'),
          'returned_on', to_char(today - 1, 'YYYY-MM-DD'), 'holder_code', 'MC48',
          'holder_name', 'Ai đó ' || suffix),
        jsonb_build_object(
          'row', 4, 'mgmt_code', 'P48-A3-' || suffix, 'material_id', ma, 'name', 'Probe máy 3',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 7, 'YYYY-MM-DD'),
          'return_due_on', to_char(today + 30, 'YYYY-MM-DD'), 'holder_code', 'MC48N' || suffix,
          'holder_name', 'P48 Thợ ' || suffix),
        jsonb_build_object(
          'row', 5, 'mgmt_code', 'P48-A4-' || suffix, 'material_id', ma, 'name', 'Probe máy 4',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 7, 'YYYY-MM-DD'),
          'holder_code', 'p48c' || suffix, 'holder_name', 'Tên khác ' || suffix),
        jsonb_build_object(
          'row', 6, 'mgmt_code', 'P48-A5-' || suffix, 'material_id', ma, 'name', 'Probe máy 5',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 7, 'YYYY-MM-DD'),
          'holder_code', 'MC48N' || suffix, 'holder_name', 'P48 Thợ ' || suffix)));
    res := vt_import_assets(p3, 'dim_mmtb.xlsx', '{}'::jsonb);
    select a.id into a1 from vt_assets a where a.mgmt_code = 'P48-A1-' || suffix;
    select a.id into a2 from vt_assets a where a.mgmt_code = 'P48-A2-' || suffix;
    select a.id into a3 from vt_assets a where a.mgmt_code = 'P48-A3-' || suffix;
    select a.id into a4 from vt_assets a where a.mgmt_code = 'P48-A4-' || suffix;
    select a.id into a5 from vt_assets a where a.mgmt_code = 'P48-A5-' || suffix;
    select l.id into l3 from vt_issue_lines l where l.asset_id = a3 and l.historical and l.qty = 1;
    if (res ->> 'added')::int <> 5 or (res ->> 'skipped')::int <> 0 or (res ->> 'in_stock')::int <> 2
       or (res ->> 'issued')::int <> 3 or (res ->> 'projects_created')::int <> 0
       or res -> 'employees_created' <> jsonb_build_array('MC48N' || suffix || ' - P48 Thợ ' || suffix)
       or not exists (
         select 1 from vt_assets a
         where a.id = a1 and a.status = 'in_stock' and a.warehouse_id = wh and a.project_id is null
           and a.holder_name is null and a.unit = 'Cái')
       or (select count(*) from vt_asset_events e where e.asset_id = a1) <> 1
       or not exists (
         select 1 from vt_asset_events e
         where e.asset_id = a1 and e.kind = 'register' and e.event_on = today - 30 and e.warehouse_id = wh
           and e.historical)
       or not exists (
         select 1 from vt_assets a
         where a.id = a2 and a.status = 'in_stock' and a.warehouse_id = kxdvth and a.material_id is null
           and a.project_id is null and a.holder_name is null and a.return_due_on is null)
       or (select count(*) from vt_asset_events e where e.asset_id = a2 and e.historical) <> 3
       or not exists (
         select 1 from vt_asset_events e
         where e.asset_id = a2 and e.kind = 'issue' and e.event_on = today - 30 and e.project_id = prj_old
           and e.person_name = 'MC48 - Ai đó ' || suffix)
       or not exists (
         select 1 from vt_asset_events e
         where e.asset_id = a2 and e.kind = 'return' and e.event_on = today - 1 and e.warehouse_id = kxdvth)
       or exists (select 1 from employees e where e.full_name like '%Ai đó ' || suffix)
       or not exists (
         select 1 from vt_assets a join employees e on e.id = a.holder_employee_id
         where a.id = a3 and a.status = 'issued' and a.warehouse_id is null and a.project_id = prj
           and a.return_due_on = today + 30 and e.full_name = 'MC48N' || suffix || ' - P48 Thợ ' || suffix
           and a.holder_name = e.full_name)
       or l3 is null
       or not exists (
         select 1 from vt_asset_events e
         where e.asset_id = a3 and e.kind = 'issue' and e.event_on = today - 7 and e.ref_issue_line_id = l3)
       or not exists (
         select 1 from vt_assets a where a.id = a4 and a.status = 'issued' and a.holder_employee_id = emp_code_id)
       or not exists (
         select 1 from vt_issue_lines l3x join vt_issue_lines l5 on l5.issue_id = l3x.issue_id
           join vt_issues i on i.id = l3x.issue_id
         where l3x.id = l3 and l5.asset_id = a5 and l5.seq = 2 and l3x.seq = 1 and i.historical
           and i.project_id = prj and i.issued_on = today - 7 and i.requester_name is null
           and i.issuer_name is null and i.receiver_name = 'MC48N' || suffix || ' - P48 Thợ ' || suffix)
       or exists (
         select 1 from vt_issue_lines l4 join vt_issue_lines l3x on l3x.issue_id = l4.issue_id
         where l4.asset_id = a4 and l3x.id = l3)
       or not exists (
         select 1 from vt_import_log g
         where g.id = (res ->> 'log_id')::uuid and g.kind = 'asset_history' and g.row_count = 5) then
      raise exception '0048: vt_import_assets did not register the assets (%)', res;
    end if;
    res := vt_import_assets(p3, 'dim_mmtb.xlsx', null);
    if (res ->> 'added')::int <> 0 or (res ->> 'skipped')::int <> 5
       or res -> 'employees_created' <> '[]'::jsonb
       or (select count(*) from vt_assets a where a.mgmt_code like 'P48-A_-' || suffix) <> 5
       or (select count(*) from vt_issue_lines l where l.asset_id in (a3, a4, a5)) <> 3 then
      raise exception '0048: re-running the asset import wrote again (%)', res;
    end if;

    -- A Mã nhân viên alone that is an employee's whole name; a name whose
    -- employee carries another code is someone else (R-PERSONCODE).
    res := vt_import_assets(jsonb_build_object(
      'projects', '[]'::jsonb,
      'rows', jsonb_build_array(
        jsonb_build_object(
          'row', 2, 'mgmt_code', 'P48-B1-' || suffix, 'material_id', ma, 'name', 'Probe máy B1',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 2, 'YYYY-MM-DD'),
          'holder_code', 'p48k' || suffix, 'holder_name', null),
        jsonb_build_object(
          'row', 3, 'mgmt_code', 'P48-B2-' || suffix, 'material_id', ma, 'name', 'Probe máy B2',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 2, 'YYYY-MM-DD'),
          'holder_code', 'P48E' || suffix, 'holder_name', 'Trùng tên ' || suffix))),
      'dim_mmtb_b.xlsx', null);
    if (res ->> 'added')::int <> 2 or (res ->> 'issued')::int <> 2
       or res -> 'employees_created' <> jsonb_build_array('P48E' || suffix || ' - Trùng tên ' || suffix)
       or not exists (
         select 1 from vt_assets a where a.mgmt_code = 'P48-B1-' || suffix and a.holder_employee_id = emp_k
           and a.holder_name = 'P48K' || suffix)
       or not exists (
         select 1 from vt_assets a join employees e on e.id = a.holder_employee_id
         where a.mgmt_code = 'P48-B2-' || suffix and e.id <> emp_d
           and e.full_name = 'P48E' || suffix || ' - Trùng tên ' || suffix) then
      raise exception '0048: vt_import_assets matched a holder by code wrongly (%)', res;
    end if;
    -- M-4 ruling: an issued row needs a holder or a project.
    msg := null;
    begin
      perform vt_import_assets(jsonb_build_object(
        'projects', '[]'::jsonb,
        'rows', jsonb_build_array(jsonb_build_object(
          'row', 4, 'mgmt_code', 'P48-B3-' || suffix, 'material_id', ma, 'name', 'Probe máy B3',
          'received_on', to_char(today - 1, 'YYYY-MM-DD')))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 4: thiếu người nhận và dự án' then
      raise exception '0048: vt_import_assets issued an asset to nobody on no project (%)', msg;
    end if;
    -- M-2: an asset's B11 issue does not make an equal FACT_CapPhat group a
    -- re-run (A3 and A5: prj, today - 7, the new holder, two lines (CCDC, 1)).
    res := vt_import_issue_history(jsonb_build_object(
      'projects', '[]'::jsonb,
      'issues', jsonb_build_array(jsonb_build_object(
        'project_code', 'P48-' || suffix, 'issued_on', to_char(today - 7, 'YYYY-MM-DD'),
        'requester_name', null, 'issuer_name', null,
        'receiver_name', 'MC48N' || suffix || ' - P48 Thợ ' || suffix,
        'lines', jsonb_build_array(
          jsonb_build_object('row', 2, 'material_id', ma, 'unit', 'Cái', 'qty', 1),
          jsonb_build_object('row', 3, 'material_id', ma, 'unit', 'Cái', 'qty', 1))))),
      'fact_capphat_2.xlsx', null);
    if (res ->> 'issues')::int <> 1 or (res ->> 'skipped')::int <> 0
       or res -> 'employees_created' <> '[]'::jsonb then
      raise exception '0048: vt_import_issue_history took an asset issue for a re-run (%)', res;
    end if;
    -- Mn-1: a name 'MC2 - X' is not the stored 'MC1 - X'; a bare 'X' still is.
    res := vt_import_issue_history(jsonb_build_object(
      'projects', '[]'::jsonb,
      'issues', jsonb_build_array(jsonb_build_object(
        'project_code', 'P48-' || suffix, 'issued_on', to_char(today - 1, 'YYYY-MM-DD'),
        'requester_name', 'Mn ' || suffix, 'issuer_name', null,
        'receiver_name', 'P48M2' || suffix || ' - Mn ' || suffix,
        'lines', jsonb_build_array(jsonb_build_object('row', 2, 'material_id', mq, 'unit', 'Cái', 'qty', 1))))),
      'fact_capphat_3.xlsx', null);
    if (res ->> 'issues')::int <> 1
       or res -> 'employees_created' <> jsonb_build_array('P48M2' || suffix || ' - Mn ' || suffix)
       or not exists (
         select 1 from vt_issues i
         where i.project_id = prj and i.issued_on = today - 1 and i.historical
           and i.requester_employee_id = emp_m and i.receiver_employee_id <> emp_m
           and i.receiver_name = 'P48M2' || suffix || ' - Mn ' || suffix) then
      raise exception '0048: vt_import_issue_history matched a name with another code (%)', res;
    end if;

    -- R-HIST: no history row reached the stock ledger.
    if exists (select 1 from vt_movements v where v.material_id in (mq, ma)) then
      raise exception '0048: a history import wrote a stock movement';
    end if;

    -- As the Thủ kho: no history of requests or issues; assets only with
    -- people and projects that exist (C11, CR-8).
    perform set_config('request.jwt.claims',
                       json_build_object('sub', sk_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', sk_id::text, true);
    if is_admin() or not vt_is_writer() then
      raise exception '0048: the probe cannot act as a storekeeper';
    end if;
    begin
      perform vt_import_request_history(p1, 'x.xlsx', null);
      raise exception '0048: a storekeeper imported request history';
    exception when insufficient_privilege then null;
    end;
    begin
      perform vt_import_issue_history(p2, 'x.xlsx', null);
      raise exception '0048: a storekeeper imported issue history';
    exception when insufficient_privilege then null;
    end;
    msg := null;
    begin
      perform vt_import_assets(jsonb_build_object(
        'projects', '[]'::jsonb,
        'rows', jsonb_build_array(jsonb_build_object(
          'row', 2, 'mgmt_code', 'P48-A6-' || suffix, 'material_id', ma, 'name', 'Probe máy 6',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 1, 'YYYY-MM-DD'),
          'holder_name', 'P48 Không ai ' || suffix))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Dòng 2: người P48 Không ai ' || suffix || ' chưa có trong Nhân lực' then
      raise exception '0048: a storekeeper import created a holder (%)', msg;
    end if;
    msg := null;
    begin
      perform vt_import_assets(jsonb_build_object(
        'projects', jsonb_build_array(jsonb_build_object('code', 'P48SK-' || suffix, 'project_id', null)),
        'rows', jsonb_build_array(jsonb_build_object(
          'row', 2, 'mgmt_code', 'P48-A6-' || suffix, 'material_id', ma, 'name', 'Probe máy 6',
          'project_code', 'P48SK-' || suffix, 'received_on', to_char(today - 1, 'YYYY-MM-DD'),
          'holder_name', 'P48 Nhân viên ' || suffix))),
        'x.xlsx', null);
    exception when raise_exception then msg := sqlerrm;
    end;
    if msg is distinct from 'Chỉ admin được tạo dự án cũ (P48SK-' || suffix || ')' then
      raise exception '0048: a storekeeper import created an old project (%)', msg;
    end if;
    res := vt_import_assets(jsonb_build_object(
      'projects', '[]'::jsonb,
      'rows', jsonb_build_array(
        jsonb_build_object(
          'row', 2, 'mgmt_code', 'P48-A6-' || suffix, 'material_id', ma, 'name', 'Probe máy 6',
          'kx_warehouse_id', wh),
        jsonb_build_object(
          'row', 3, 'mgmt_code', 'P48-A7-' || suffix, 'material_id', ma, 'name', 'Probe máy 7',
          'project_code', 'P48-' || suffix, 'received_on', to_char(today - 1, 'YYYY-MM-DD'),
          'holder_name', 'P48 Nhân viên ' || suffix),
        jsonb_build_object(
          'row', 4, 'mgmt_code', 'p48-a1-' || suffix, 'material_id', ma, 'name', 'Probe máy 1'))),
      'kho.xlsx', null);
    if (res ->> 'added')::int <> 2 or (res ->> 'skipped')::int <> 1 or (res ->> 'in_stock')::int <> 1
       or (res ->> 'issued')::int <> 1 or res -> 'employees_created' <> '[]'::jsonb
       or not exists (
         select 1 from vt_assets a
         where a.mgmt_code = 'P48-A7-' || suffix and a.status = 'issued' and a.holder_employee_id = emp_id
           and a.created_by = sk_id)
       or exists (select 1 from projects pr where lower(pr.code) = lower('P48SK-' || suffix)) then
      raise exception '0048: a storekeeper could not import new assets (%)', res;
    end if;

    raise exception using errcode = 'VTPRB', message = '0048 probe rolled back';
  exception when sqlstate 'VTPRB' then
    null;
  end;
  if auth.uid() is not null then
    raise exception '0048: the probe caller outlived its rollback';
  end if;
end $$;
