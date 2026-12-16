-- =========================================================================
-- FieldForce Hub Migration: 202611230001_full_operational_modules.sql
-- Skema lengkap untuk seluruh modul operasional:
-- Leave/Cuti, SKP Otomatis, Program Tracker, Expenses, Pelanggaran,
-- Master SKU (59 produk), Holidays, City->TS Mapping, Sell Out, Notifications
-- =========================================================================

grant usage on schema public to anon, authenticated;

-- -------------------------------------------------------------------------
-- 1. LEAVE REQUESTS (Cuti, SKD, Tukar Off, Adjustment, Pembatalan)
-- -------------------------------------------------------------------------
alter table if exists public.leave_requests drop constraint if exists leave_requests_user_id_fkey;
alter table if exists public.leave_requests drop constraint if exists leave_requests_division_code_fkey;
alter table if exists public.leave_requests drop constraint if exists leave_requests_area_code_fkey;
alter table if exists public.leave_requests drop constraint if exists leave_requests_fc_approver_id_fkey;
alter table if exists public.leave_requests alter column user_id drop not null;

alter table if exists public.leave_requests
  add column if not exists user_code text,
  add column if not exists employee_name text,
  add column if not exists user_role text,
  add column if not exists days integer default 1,
  add column if not exists swap_target_date date,
  add column if not exists leave_balance_deducted boolean default false,
  add column if not exists status_label text;

alter table if exists public.leave_requests enable row level security;
drop policy if exists "leave allow all access" on public.leave_requests;
create policy "leave allow all access" on public.leave_requests
  for all to anon, authenticated using (true) with check (true);

-- -------------------------------------------------------------------------
-- 2. SKP DOCUMENTS (SKP Otomatis & Tambah Toko Program)
-- -------------------------------------------------------------------------
alter table if exists public.skp_documents drop constraint if exists skp_documents_ts_user_id_fkey;
alter table if exists public.skp_documents drop constraint if exists skp_documents_salesman_user_id_fkey;
alter table if exists public.skp_documents drop constraint if exists skp_documents_division_code_fkey;
alter table if exists public.skp_documents drop constraint if exists skp_documents_area_code_fkey;
alter table if exists public.skp_documents drop constraint if exists skp_documents_created_by_fkey;
alter table if exists public.skp_documents alter column created_by drop not null;

alter table if exists public.skp_documents
  add column if not exists ts_code text,
  add column if not exists ts_name text,
  add column if not exists salesman_code text,
  add column if not exists salesman_name text,
  add column if not exists selected_skus jsonb default '[]'::jsonb,
  add column if not exists is_additional_store boolean default false,
  add column if not exists program_status text,
  add column if not exists not_running_reason text,
  add column if not exists fc_verified boolean default false,
  add column if not exists claim_status text default 'Belum',
  add column if not exists claim_amount numeric(14,2),
  add column if not exists signed_skp_proof text,
  add column if not exists ts_signed_at timestamptz,
  add column if not exists ts_signature text,
  add column if not exists created_by_name text;

alter table if exists public.skp_documents enable row level security;
drop policy if exists "skp allow all access" on public.skp_documents;
create policy "skp allow all access" on public.skp_documents
  for all to anon, authenticated using (true) with check (true);

-- -------------------------------------------------------------------------
-- 3. PROGRAM TRACKER TASKS & SUBMISSIONS
-- -------------------------------------------------------------------------
create table if not exists public.program_tracker_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  program_type text not null,
  period_start date,
  period_end date,
  budget_amount numeric(14,2) default 0,
  city text not null,
  ts_name text,
  target_store text not null,
  target_roles jsonb default '["MD","MDPS","Salesman"]'::jsonb,
  created_by_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.program_tracker_submissions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.program_tracker_tasks(id) on delete set null,
  store_name text not null,
  city text not null,
  program_type text not null,
  owner_code text,
  owner_name text not null,
  owner_role text,
  notes text not null,
  photo_paths jsonb default '[]'::jsonb,
  status text not null default 'Menunggu Verifikasi',
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.program_tracker_tasks enable row level security;
drop policy if exists "program_tasks allow all access" on public.program_tracker_tasks;
create policy "program_tasks allow all access" on public.program_tracker_tasks
  for all to anon, authenticated using (true) with check (true);

alter table public.program_tracker_submissions enable row level security;
drop policy if exists "program_submissions allow all access" on public.program_tracker_submissions;
create policy "program_submissions allow all access" on public.program_tracker_submissions
  for all to anon, authenticated using (true) with check (true);

-- -------------------------------------------------------------------------
-- 4. EXPENSE CLAIMS (Report Expenses GFF Blesscom)
-- -------------------------------------------------------------------------
alter table if exists public.expense_claims drop constraint if exists expense_claims_user_id_fkey;
alter table if exists public.expense_claims drop constraint if exists expense_claims_division_code_fkey;
alter table if exists public.expense_claims drop constraint if exists expense_claims_area_code_fkey;
alter table if exists public.expense_claims drop constraint if exists expense_claims_reviewed_by_fkey;
alter table if exists public.expense_claims drop constraint if exists expense_claims_claim_type_check;
alter table if exists public.expense_claims alter column user_id drop not null;

alter table if exists public.expense_claims
  add column if not exists user_code text,
  add column if not exists employee_name text,
  add column if not exists user_role text,
  add column if not exists position text,
  add column if not exists period_key text,
  add column if not exists notes text,
  add column if not exists reviewed_by_name text;

alter table if exists public.expense_claims
  add constraint expense_claims_claim_type_check check (claim_type in ('ATK','Parkir','PARKIR'));

alter table if exists public.expense_claims enable row level security;
drop policy if exists "expense allow all access" on public.expense_claims;
create policy "expense allow all access" on public.expense_claims
  for all to anon, authenticated using (true) with check (true);

-- -------------------------------------------------------------------------
-- 5. VIOLATIONS (Catat Pelanggaran Manpower)
-- -------------------------------------------------------------------------
alter table if exists public.violations drop constraint if exists violations_user_id_fkey;
alter table if exists public.violations drop constraint if exists violations_recorded_by_fkey;
alter table if exists public.violations drop constraint if exists violations_division_code_fkey;
alter table if exists public.violations drop constraint if exists violations_area_code_fkey;
alter table if exists public.violations alter column user_id drop not null;
alter table if exists public.violations alter column recorded_by drop not null;

alter table if exists public.violations
  add column if not exists user_code text,
  add column if not exists employee_name text,
  add column if not exists user_role text,
  add column if not exists severity text default 'Sedang',
  add column if not exists recorded_by_name text;

alter table if exists public.violations enable row level security;
drop policy if exists "violations allow all access" on public.violations;
create policy "violations allow all access" on public.violations
  for all to anon, authenticated using (true) with check (true);

-- -------------------------------------------------------------------------
-- 6. MASTER SKUS (59 Produk - Barcode Boleh Duplikat)
-- -------------------------------------------------------------------------
create table if not exists public.master_skus (
  id text primary key,
  barcode text not null,
  item_name text not null,
  brand text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.master_skus enable row level security;
drop policy if exists "master_skus allow all access" on public.master_skus;
create policy "master_skus allow all access" on public.master_skus
  for all to anon, authenticated using (true) with check (true);

insert into public.master_skus (id, barcode, item_name, brand) values
  ('SKU-001', '8993478101039', 'ACTIFED SYRUP 60ML', 'ACTIFED'),
  ('SKU-002', '8993478101053', 'ACTIFED PLUS COUGH SUPP 60ML', 'ACTIFED'),
  ('SKU-003', '8993478101077', 'ACTIFED PLUS EXPECTORANT 60ML', 'ACTIFED'),
  ('SKU-004', '8993478112448', 'ACTIFED PLUS COUGH SUPP 25ML', 'ACTIFED'),
  ('SKU-005', '8992695160607', 'PANADOL CHILDREN CHEW TAB 100S', 'PANADOL'),
  ('SKU-006', '8992695132031', 'PANADOL CHILDREN SYRUP 30ML', 'PANADOL'),
  ('SKU-007', '8992695132130', 'PANADOL CHILDREN SYRUP 60ML', 'PANADOL'),
  ('SKU-008', '8992695120601', 'PANADOL COLD & FLU CAPLET 100S', 'PANADOL'),
  ('SKU-009', '8992695110206', 'PANADOL EXTRA TABLET 100S', 'PANADOL'),
  ('SKU-010', '8992695190604', 'PANADOL FLU & BATUK 100S', 'PANADOL'),
  ('SKU-011', '8992695100207', 'PANADOL TABLET 100S', 'PANADOL'),
  ('SKU-012', '8992695943026', 'POLIDENT CLEANSER 30S', 'POLIDENT'),
  ('SKU-013', '8992695941121', 'POLIDENT CLEANSER 72S', 'POLIDENT'),
  ('SKU-014', '8992695604767', 'POLIDENT ADH FRESH MINT 20G', 'POLIDENT'),
  ('SKU-015', '8992695914569', 'POLIDENT ADH FRESH MINT 60G', 'POLIDENT'),
  ('SKU-016', '8992695614766', 'POLIDENT ADH FLAVOUR FREE 20G', 'POLIDENT'),
  ('SKU-017', '8992695614568', 'POLIDENT ADH FLAVOUR FREE 60G', 'POLIDENT'),
  ('SKU-018', '8992695233134', 'SCOTTS EMULSION ORIGINAL 400ML', 'SCOTTS'),
  ('SKU-019', '8992695243034', 'SCOTTS EMULSION VITA 200ML', 'SCOTTS'),
  ('SKU-020', '8992695243133', 'SCOTTS EMULSION VITA 400ML', 'SCOTTS'),
  ('SKU-021', '8992695550583', 'SENSODYNE TB DAILY PROT SOFT 3S', 'SENSODYNE'),
  ('SKU-022', '9556019242050', 'SENSODYNE TB MULTI ACT SOFT 1S', 'SENSODYNE'),
  ('SKU-023', '9556019242074', 'SENSODYNE TB MULTI ACT SOFT 2S', 'SENSODYNE'),
  ('SKU-024', '8992695780584', 'SENSODYNE TB MULTI ACT SOFT 3S', 'SENSODYNE'),
  ('SKU-025', '8992695771285', 'SENSODYNE TB R&P EX-SOFT 2S', 'SENSODYNE'),
  ('SKU-026', '8992695781284', 'SENSODYNE TB R&P SOFT 2S', 'SENSODYNE'),
  ('SKU-027', '8992695920089', 'SENSODYNE TB SENS EX-SOFT 1S', 'SENSODYNE'),
  ('SKU-028', '8992695921383', 'SENSODYNE TB SENS EX-SOFT 2S', 'SENSODYNE'),
  ('SKU-029', '8901571005383', 'SENSODYNE TB SENS SOFT 1S', 'SENSODYNE'),
  ('SKU-030', '8992695911384', 'SENSODYNE TB SENS SOFT 2S', 'SENSODYNE'),
  ('SKU-031', '8992695910585', 'SENSODYNE TB SENS SOFT 3S', 'SENSODYNE'),
  ('SKU-032', '4800318407739', 'SENSODYNE TP COOL GEL 100G', 'SENSODYNE'),
  ('SKU-033', '8992695505163', 'SENSODYNE TP COOL GEL 160G', 'SENSODYNE'),
  ('SKU-034', '8991991594062', 'SENSODYNE TP DEEP CLEAN 100G', 'SENSODYNE'),
  ('SKU-035', '8992695705266', 'SENSODYNE TP FRESH MINT 40G', 'SENSODYNE'),
  ('SKU-036', '8992695705266', 'SENSODYNE TB FRESH MINT 40Gx3S', 'SENSODYNE'),
  ('SKU-037', '8992695705266', 'SENSODYNE TP FRESH MINT 40Gx6S', 'SENSODYNE'),
  ('SKU-038', '8991991161332', 'SENSODYNE TP FRESH MINT 100G', 'SENSODYNE'),
  ('SKU-039', '8992695705167', 'SENSODYNE TP FRESH MINT 160G', 'SENSODYNE'),
  ('SKU-040', '8992695554062', 'SENSODYNE TP HERBAL 100G', 'SENSODYNE'),
  ('SKU-041', '8992695744067', 'SENSODYNE TP MULTI ACTION 100G', 'SENSODYNE'),
  ('SKU-042', '8992695785169', 'SENSODYNE TP MULTI ACTION 160G', 'SENSODYNE'),
  ('SKU-043', '9310042627501', 'SENSODYNE TP ORIGINAL 100G', 'SENSODYNE'),
  ('SKU-044', '8992695754066', 'SENSODYNE TP REP&PRO 100G', 'SENSODYNE'),
  ('SKU-045', '8992695774064', 'SENSODYNE TP R&P EX-FRESH 100G', 'SENSODYNE'),
  ('SKU-046', '8992695764065', 'SENSODYNE TP R&P WHITENING 100G', 'SENSODYNE'),
  ('SKU-047', '8992695724069', 'SENSODYNE TP WHITENING 100G', 'SENSODYNE'),
  ('SKU-048', '8992695725165', 'SENSODYNE TP WHITENING 160G', 'SENSODYNE'),
  ('SKU-049', '8991991704560', 'SENSODYNE TP FRESH MINT 60G', 'SENSODYNE'),
  ('SKU-050', '8991991854869', 'SENSODYNE TP CAVITY SENS 40G', 'SENSODYNE'),
  ('SKU-051', '8991991854562', 'SENSODYNE TP CAVITY SENS 60G', 'SENSODYNE'),
  ('SKU-052', '8991991855965', 'SENSODYNE TP CAVITY SENS 80G', 'SENSODYNE'),
  ('SKU-053', '8992695492142', 'TRIAMINIC BATUK&PILEK SYRUP 60ML', 'TRIAMINIC'),
  ('SKU-054', '8992695542144', 'TRIAMINIC EXPECTORANT SYRUP 60ML', 'TRIAMINIC'),
  ('SKU-055', '8992695392145', 'TRIAMINIC PILEK SYRUP 60ML', 'TRIAMINIC'),
  ('SKU-056', '8992695455611', 'VOLTAREN EMULGEL 5G', 'VOLTAREN'),
  ('SKU-057', '8992695465719', 'VOLTAREN EMULGEL 10G', 'VOLTAREN'),
  ('SKU-058', '8992695474711', 'VOLTAREN EMULGEL 20G', 'VOLTAREN'),
  ('SKU-059', '8992695485212', 'VOLTAREN EMULGEL 50G', 'VOLTAREN')
on conflict (id) do update set
  barcode = excluded.barcode,
  item_name = excluded.item_name,
  brand = excluded.brand;

-- -------------------------------------------------------------------------
-- 7. HOLIDAYS & CITY->TS MAPPINGS & SELLOUT & APP NOTIFICATIONS
-- -------------------------------------------------------------------------
create table if not exists public.holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null,
  name text not null,
  scope text not null default 'Nasional',
  area_code text,
  created_at timestamptz not null default now()
);

alter table public.holidays enable row level security;
drop policy if exists "holidays allow all access" on public.holidays;
create policy "holidays allow all access" on public.holidays
  for all to anon, authenticated using (true) with check (true);

create table if not exists public.city_ts_mappings (
  id uuid primary key default gen_random_uuid(),
  city text unique not null,
  ts_code text not null,
  ts_name text not null,
  area_group text
);

alter table public.city_ts_mappings enable row level security;
drop policy if exists "city_ts_mappings allow all access" on public.city_ts_mappings;
create policy "city_ts_mappings allow all access" on public.city_ts_mappings
  for all to anon, authenticated using (true) with check (true);

create table if not exists public.sellout_records (
  id uuid primary key default gen_random_uuid(),
  period_key text not null,
  area text not null,
  store_name text not null,
  barcode text,
  sku_id text,
  item_name text not null,
  qty numeric(14,2) default 0,
  value_amount numeric(14,2) default 0,
  uploaded_by text,
  source_file text,
  created_at timestamptz not null default now()
);

alter table public.sellout_records enable row level security;
drop policy if exists "sellout allow all access" on public.sellout_records;
create policy "sellout allow all access" on public.sellout_records
  for all to anon, authenticated using (true) with check (true);

create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  target_role text,
  target_user_code text,
  title text not null,
  body text not null,
  module_key text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.app_notifications enable row level security;
drop policy if exists "app_notifications allow all access" on public.app_notifications;
create policy "app_notifications allow all access" on public.app_notifications
  for all to anon, authenticated using (true) with check (true);

-- Grant permissions for all tables
grant all on all tables in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

-- Enable Supabase Realtime safely for operational tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'leave_requests',
    'skp_documents',
    'program_tracker_tasks',
    'program_tracker_submissions',
    'expense_claims',
    'violations',
    'master_skus',
    'holidays',
    'city_ts_mappings',
    'sellout_records',
    'app_notifications'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;
