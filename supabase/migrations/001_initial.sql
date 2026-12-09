create table if not exists public.ydz_settings (
  id boolean primary key default true check (id),
  admin_username text not null default 'admin',
  admin_password jsonb not null,
  access_password jsonb not null,
  reward_title text not null default '隐藏人格签已解锁',
  reward_text text not null default '谢谢你的认真评价。这张隐藏签，送给愿意停下来观察自己的你。',
  updated_at timestamptz not null default now()
);

create table if not exists public.ydz_results (
  id text primary key,
  quiz_id text not null,
  answers jsonb not null,
  choices jsonb not null default '[]'::jsonb,
  result_label text not null,
  created_at timestamptz not null default now(),
  rating integer check (rating between 1 and 5),
  feedback text not null default '',
  rated_at timestamptz
);

create table if not exists public.ydz_sessions (
  token_hash text primary key,
  session_type text not null check (session_type in ('user', 'admin')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists ydz_results_created_at_idx on public.ydz_results (created_at desc);
create index if not exists ydz_results_quiz_id_idx on public.ydz_results (quiz_id);
create index if not exists ydz_sessions_expires_at_idx on public.ydz_sessions (expires_at);

alter table public.ydz_settings enable row level security;
alter table public.ydz_results enable row level security;
alter table public.ydz_sessions enable row level security;

revoke all on table public.ydz_settings from anon, authenticated;
revoke all on table public.ydz_results from anon, authenticated;
revoke all on table public.ydz_sessions from anon, authenticated;

insert into public.ydz_settings (id, admin_username, admin_password, access_password)
values (
  true,
  'admin',
  '{"salt":"4ac2dead76cc64a9cd4613806d043781","iterations":100000,"hash":"f029f0f95101cd0a4ca4f495b5df95a9e1246beb0ff205adb67a1a21a9310c99"}'::jsonb,
  '{"salt":"2583d47adff53121a9fdaae5d8a86967","iterations":100000,"hash":"4ca375e3baf1b68f56702ec5cfa68ce208bd1fb7657399b4f9693b4c9f090e4a"}'::jsonb
)
on conflict (id) do nothing;
