alter table public.auth_users add column if not exists password_hash text;
create index if not exists auth_users_email_lower_idx on public.auth_users (lower(email));
