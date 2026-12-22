-- 兔子 · 管理员审核权限（2026-12）
-- 目标：按【章节】逐级审核。作者发布的每一章默认「待审核」，读者看不到；
--       管理员逐章通过后该章才上架，也可随时下架任意章节（含他人作品）；管理员可加多个。
-- 书级 approved 字段保留仅作应急「整本下架」，日常审核以章节为准。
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

-- ============ 5) 章节级审核：字段说明 ============
-- 每章是 chapters jsonb 数组里的对象，新增键 approved：true=已上架(读者可见) / false=待审核或已下架。
-- 旧章节没有 approved 键 → 前端视为已上架（兼容历史数据）。

-- ============ 6) 章节审核 RPC（管理员专用）============
-- 通过/下架某一章：set_chapter_approved(book_id, chapter_id, true/false)
create or replace function public.set_chapter_approved(p_book text, p_ch text, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb;
  i int;
begin
  if not public.is_admin() then
    raise exception '只有管理员可以审核章节';
  end if;
  select chapters into chs from public.books where id = p_book;
  if chs is null then raise exception '书不存在'; end if;
  for i in 0..jsonb_array_length(chs) - 1 loop
    if chs->i->>'id' = p_ch then
      chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(p_approved));
      update public.books set chapters = chs, updated_at = now() where id = p_book;
      return;
    end if;
  end loop;
  raise exception '章节不存在';
end $$;
grant execute on function public.set_chapter_approved(text, text, boolean) to authenticated;

-- ============ 7) 触发器：只有管理员能上架（书级 approved + 每章 approved）============
-- 作者改内容/发新章时：不能把任何章节的 approved 改成 true（禁止自上架）；
-- 但允许把已上架章改成 false（内容修改后自动重新审核）。新章强制 false。
create or replace function public.guard_book_approved() returns trigger
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb;
  ochs jsonb;
  i int;
  j int;
  oldap boolean;
  found boolean;
begin
  if public.is_admin() then
    return new; -- 管理员放行（审核 RPC 走这里）
  end if;
  -- 书级 approved：非管理员强制保留
  if new.approved is distinct from old.approved then
    new.approved := old.approved;
  end if;
  -- 章节级 approved：非管理员强制保留原值；新章强制 false
  chs := new.chapters;
  ochs := old.chapters;
  if chs is not null and jsonb_typeof(chs) = 'array' then
    for i in 0..jsonb_array_length(chs) - 1 loop
      found := false;
      oldap := false;
      if ochs is not null and jsonb_typeof(ochs) = 'array' then
        for j in 0..jsonb_array_length(ochs) - 1 loop
          if ochs->j->>'id' = chs->i->>'id' then
            oldap := coalesce((ochs->j->>'approved')::boolean, true); -- 旧章节无键视为已上架
            found := true;
            exit;
          end if;
        end loop;
      end if;
      -- 老章：非管理员只能把 approved 由 true 改成 false（内容修改后重新审核/下架），
      --       不能由 false 改成 true（禁止作者自己给自己上架）。结果 = 原值 AND 提交值。
      if found then
        chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(oldap AND coalesce((chs->i->>'approved')::boolean, false)));
      else
        -- 新章（含作者新加的）强制 false 待审核
        chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(false));
      end if;
    end loop;
    new.chapters := chs;
  end if;
  return new;
end $$;
drop trigger if exists books_guard_approved on public.books;
create trigger books_guard_approved before update on public.books
  for each row execute function public.guard_book_approved();

-- ============ 8) 整本下架/上架（管理员专用）============
-- 一次性把一本书的所有章节 approved 设为 true/false（下架整本=全部 false）。
create or replace function public.set_book_all_chapters(p_book text, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb;
  i int;
begin
  if not public.is_admin() then
    raise exception '只有管理员可以操作整本书';
  end if;
  select chapters into chs from public.books where id = p_book;
  if chs is null then raise exception '书不存在'; end if;
  for i in 0..jsonb_array_length(chs) - 1 loop
    chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(p_approved));
  end loop;
  update public.books set chapters = chs, approved = p_approved, updated_at = now() where id = p_book;
end $$;
grant execute on function public.set_book_all_chapters(text, boolean) to authenticated;

-- 兼容：保留旧的书级审核函数（前端已不再使用，可留作应急整本下架）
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
