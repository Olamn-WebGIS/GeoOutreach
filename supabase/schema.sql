create extension if not exists "pgcrypto";

do $$ begin
  create type lead_status as enum ('New','Draft Ready','Sent','Replied','Skipped');
exception
  when duplicate_object then null;
end $$;

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  website text not null unique,
  country text not null,
  region_priority text not null check (region_priority in ('North America','Europe','Other English-Speaking')),
  city text,
  latitude double precision,
  longitude double precision,
  segment text not null check (segment in ('Real Estate/PropTech','Engineering/EIA','WebGIS/SaaS','AgriTech/Climate')),
  decision_maker_name text,
  decision_maker_title text,
  email text,
  trigger_signal text,
  spatial_bottleneck text,
  gis_audit_summary text,
  matched_proof_asset text,
  email_subject text,
  email_body text,
  status text not null default 'New',
  scheduled_for timestamptz,
  sent_at timestamptz,
  notes text,
  email_status text not null default 'pending' check (email_status in ('pending','valid','invalid','catch_all','unknown')),
  email_verification_reason text,
  email_verified_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.leads add column if not exists follow_up_at timestamptz;
alter table public.leads add column if not exists follow_up_subject text;
alter table public.leads add column if not exists follow_up_body text;
alter table public.leads add column if not exists follow_up_status text;
alter table public.leads add column if not exists follow_up_sent_at timestamptz;
alter table public.leads add column if not exists email_status text not null default 'pending';
alter table public.leads add column if not exists email_verification_reason text;
alter table public.leads add column if not exists email_verified_at timestamptz;
alter table public.leads drop constraint if exists leads_email_status_check;
alter table public.leads add constraint leads_email_status_check
  check (email_status in ('pending','valid','invalid','catch_all','unknown'));

create table if not exists public.settings (
  id integer primary key default 1,
  sender_name text not null default 'Adeoye Favour Olamilekan',
  sender_email text not null default '',
  portfolio_url text not null default 'https://favour-portfolio-psi.vercel.app/',
  daily_limit integer not null default 30,
  hourly_limit integer not null default 3,
  interval_minutes integer not null default 60,
  sending_window_start text not null default '09:00',
  sending_window_end text not null default '18:00',
  default_followup_days integer not null default 4,
  gmail_history_id text,
  constraint settings_singleton check (id = 1)
);

alter table public.settings add column if not exists hourly_limit integer not null default 3;
alter table public.settings alter column daily_limit set default 30;
alter table public.settings alter column hourly_limit set default 3;
update public.settings
set daily_limit = 30,
    hourly_limit = 3
where daily_limit > 30 or hourly_limit > 3;
update public.settings
set daily_limit = 500,
    hourly_limit = 50
where daily_limit <= 20 or hourly_limit <= 10;

insert into public.settings (id) values (1)
on conflict (id) do nothing;

update public.leads set status = 'Pending Review' where status in ('Queued','Approved','queued','approved');

alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads add constraint leads_status_check
  check (status in ('New','Draft Ready','Pending Review','Draft','Failed','Follow Up','Sent','Replied','Skipped','Needs Enrichment','Invalid Email','needs_enrichment','invalid_email','pending_review','draft','failed','Failed','follow_up','Follow Up'));

alter table public.leads drop constraint if exists leads_segment_check;
alter table public.leads add constraint leads_segment_check
  check (segment in ('Real Estate/PropTech','Engineering/EIA','WebGIS/SaaS','AgriTech/Climate','Remote Sensing/Photogrammetry','Environmental/Agritech'));

alter table public.leads enable row level security;
alter table public.settings enable row level security;

create index if not exists leads_status_idx on public.leads(status);
create index if not exists leads_created_at_idx on public.leads(created_at desc);
create index if not exists leads_sent_at_idx on public.leads(sent_at desc);

create table if not exists public.email_messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  direction text not null check (direction in ('outbound','inbound')),
  from_email text not null,
  to_email text not null,
  subject text not null,
  body text not null,
  message_id text,
  in_reply_to text,
  created_at timestamptz not null default now()
);

alter table public.email_messages enable row level security;
create index if not exists email_messages_lead_created_idx
  on public.email_messages(lead_id, created_at);
