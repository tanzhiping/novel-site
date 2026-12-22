-- 兔子 · 管理员审核权限（2026-12）
-- 目标：作者发布的新书默认「待审核」，读者看不到；只有管理员审核通过后才上架；
--       管理员可随时下架不合格小说（含他人作品）；管理员可加多个。
-- 用法：在 Supabase 控制台 → SQL Editor → 新建查询，整段粘贴执行（可重复执行，幂等）。
-- 前置：先执行过 schema.sql。

-- ============ 1) 书库加审核字段 ============
-- approved: true=已上架(所有人可见) / false=待审核或已下架(仅作者本人和管理员可见)
alter table public.books add column if not exists approved boolean not null default false;

-- 数据迁移：升级前已存在的书视为「已上架」，避免老书突然消失（只影响当时已有的行）。
-- 这条只在你第一次升级时执行一次即可；重复执行会把之后的待审核书也上架，故加注释按需手动跑。
-- update public.books set approved = true where approved = false;

-- ============ 2) 管理员表（可加多个）============
create table if not exists public.admins (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  email     text not null default '',
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

-- 判断当前用户是否管理员（security definer：绕过 admins 的 RLS，避免递归；stable 供策略调用）
create or replace function public.is_admin() returns boolean
  language sql security definer stable set search_path = public, pg_temp as $$
    select exists(select 1 from public.admins where user_id = auth.uid());
  $$;

-- admins 表读取策略：本人可读自己的记录（前端据此判断是否显示管理入口）
drop policy if exists "admins read self" on public.admins;
create policy "admins read self" on public.admins for select
  using (user_id = auth.uid() or public.is_admin());
grant select on public.admins to authenticated;
grant execute on function public.is_admin() to authenticated, anon;

-- ============ 3) books 读取策略：已上架 / 自己的 / 管理员 ============
-- ⚠️ 关键：先删掉一切旧的「宽松」策略！RLS 多条策略是 OR 关系，只要有一条 true 就放行全部。
-- 若之前手动建过 read all / insert own / update own / delete own，必须删除，否则审核形同虚设。
drop policy if exists "books are readable by everyone" on public.books;
drop policy if exists "read all" on public.books;
drop policy if exists "insert own" on public.books;
drop policy if exists "update own" on public.books;
drop policy if exists "delete own" on public.books;
drop policy if exists "books readable by approved/owner/admin" on public.books;
create policy "books readable by approved/owner/admin"
  on public.books for select
  using (
    approved = true
    or owner_id = auth.uid()
    or public.is_admin()
  );

-- ============ 4) 写入策略 ============
-- 插入：只能插自己的书，且必须待审核（approved=false，作者无法自己上架）
drop policy if exists "users insert own books" on public.books;
create policy "users insert own books" on public.books for insert
  with check (auth.uid() = owner_id and approved = false);

-- 更新：作者改自己的书；管理员改任意书
drop policy if exists "users update own books" on public.books;
drop policy if exists "admins update any book" on public.books;
create policy "users update own books" on public.books for update
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "admins update any book" on public.books for update
  using (public.is_admin()) with check (public.is_admin());

-- 删除：作者删自己的书；管理员删任意书（彻底下架）
drop policy if exists "users delete own books" on public.books;
drop policy if exists "admins delete any book" on public.books;
create policy "users delete own books" on public.books for delete
  using (auth.uid() = owner_id);
create policy "admins delete any book" on public.books for delete
  using (public.is_admin());

-- ============ 5) 触发器：只有管理员能改 approved（作者改内容时审核状态被强制保留）============
create or replace function public.guard_book_approved() returns trigger
  language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() and new.approved is distinct from old.approved then
    new.approved := old.approved;
  end if;
  return new;
end $$;
drop trigger if exists books_guard_approved on public.books;
create trigger books_guard_approved before update on public.books
  for each row execute function public.guard_book_approved();

-- ============ 6) 审核操作函数（管理员专用，额外校验）============
-- 通过/下架：set_book_approved(book_id, true/false)
create or replace function public.set_book_approved(p_id text, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception '只有管理员可以审核小说';
  end if;
  update public.books set approved = p_approved, updated_at = now() where id = p_id;
end $$;
grant execute on function public.set_book_approved(text, boolean) to authenticated;

-- ============ 7) 如何添加/移除管理员 ============
-- 加管理员（把邮箱换成对方注册邮箱）：
--   insert into public.admins(user_id, email)
--   select id, email from auth.users where email = 'friend@example.com'
--   on conflict (user_id) do nothing;
-- 移除管理员：
--   delete from public.admins where email = 'friend@example.com';
-- 查看管理员：
--   select email from public.admins;
