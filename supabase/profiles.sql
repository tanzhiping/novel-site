-- 兔子 · 用户资料（昵称/头像，按账户绑定，2026-12）
-- 幂等，可重复执行。前置：schema.sql 已执行（auth.users 由 Supabase 自带）。
-- 用法：Supabase SQL Editor → 新建查询 → 整段粘贴执行。
--
-- 背景：昵称/头像原来存 localStorage，同一账户在不同浏览器不一致。
--       改为存本表，user_id 关联账户；登录/启动时从云端加载，修改时写回云端。

-- ==================== 用户资料表 ====================
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  nick       text,
  avatar     text, -- 头像 data URL（160x160 JPEG 压缩后约 5-15KB）
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- 所有人可读（昵称/头像本就是公开信息，便于日后展示评论者头像）
drop policy if exists "profiles readable by everyone" on public.profiles;
create policy "profiles readable by everyone" on public.profiles for select using (true);
-- 用户只能新建/修改自己的资料
drop policy if exists "users insert own profile" on public.profiles;
create policy "users insert own profile" on public.profiles for insert with check (auth.uid() = user_id);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select on public.profiles to anon, authenticated;
grant insert, update on public.profiles to authenticated;
