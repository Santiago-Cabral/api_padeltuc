create table if not exists public.refresh_tokens (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    token_hash text not null unique,
    expires_at timestamptz not null,
    revoked_at timestamptz,
    created_at timestamptz not null default now()
);

create index if not exists refresh_tokens_user_idx
    on public.refresh_tokens (user_id, created_at desc);

alter table public.refresh_tokens enable row level security;

drop policy if exists refresh_tokens_read on public.refresh_tokens;
create policy refresh_tokens_read on public.refresh_tokens
    for select using (public.is_admin() or user_id = public.app_current_user_id());

drop policy if exists refresh_tokens_write on public.refresh_tokens;
create policy refresh_tokens_write on public.refresh_tokens
    for all using (public.is_admin() or user_id = public.app_current_user_id())
    with check (public.is_admin() or user_id = public.app_current_user_id());
