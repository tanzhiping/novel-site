-- 兔子 · Supabase 数据库结构
-- 用法：在 Supabase 控制台 → SQL Editor → 粘贴执行本文件。
-- 设计：所有人可读所有书；登录用户只能增删改 owner_id 等于自己 uid 的书。
-- 公版书 owner_id 为 NULL，任何人都改不了（auth.uid() 永远不等于 NULL）。

-- 1) 书库表
create table if not exists public.books (
  id          text primary key,
  title       text not null,
  author      text not null default '',
  tags        text[] not null default '{}',
  status      text not null default '连载中',
  summary     text not null default '',
  cover       jsonb not null default '["#2c4a6e","#4a8f8f"]',
  chapters    jsonb not null default '[]',
  owner_id    uuid,                       -- NULL = 公版书，不可被普通用户修改
  owner_name  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 2) 开启行级安全
alter table public.books enable row level security;

-- 3) 策略：所有人可读
drop policy if exists "books are readable by everyone" on public.books;
create policy "books are readable by everyone"
  on public.books for select
  using (true);

-- 4) 策略：登录用户只能插入自己的书（owner_id = 当前用户）
drop policy if exists "users insert own books" on public.books;
create policy "users insert own books"
  on public.books for insert
  with check (auth.uid() = owner_id);

-- 5) 策略：只能改自己的书
drop policy if exists "users update own books" on public.books;
create policy "users update own books"
  on public.books for update
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 6) 策略：只能删自己的书
drop policy if exists "users delete own books" on public.books;
create policy "users delete own books"
  on public.books for delete
  using (auth.uid() = owner_id);

-- 7) 允许 anon/authenticated 角色访问表（Supabase 默认已授权，显式声明更稳妥）
grant usage on schema public to anon, authenticated;
grant select on public.books to anon, authenticated;
grant insert, update, delete on public.books to authenticated;

-- 8) 书架云同步表：每个用户一行，存他加入书架的线上书 id（本地书 local- 不同步）
create table if not exists public.shelf (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  book_ids  text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.shelf enable row level security;
drop policy if exists "users read own shelf" on public.shelf;
create policy "users read own shelf" on public.shelf for select using (auth.uid() = user_id);
drop policy if exists "users insert own shelf" on public.shelf;
create policy "users insert own shelf" on public.shelf for insert with check (auth.uid() = user_id);
drop policy if exists "users update own shelf" on public.shelf;
create policy "users update own shelf" on public.shelf for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.shelf to authenticated;

-- 完成后执行 seed.sql 导入公版书。
