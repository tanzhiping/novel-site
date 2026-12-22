-- 兔子 · 评论功能（2026-12）
-- 三级评论：书评(book) / 章评(chapter) / 段落评(para)
-- 用法：Supabase SQL Editor → 新建查询 → 整段粘贴执行（幂等，可重复执行）。

create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  book_id     text not null,
  chapter_id  text,                       -- NULL = 书评
  para        int,                        -- NULL = 章评/书评；>=0 = 段落评（段索引）
  user_id     uuid not null references auth.users(id) on delete cascade,
  user_name   text not null default '',
  content     text not null,
  likes       int not null default 0,
  created_at  timestamptz not null default now()
);

-- 索引：按书/章/段快速取评论
create index if not exists comments_book_idx on public.comments(book_id);
create index if not exists comments_chapter_idx on public.comments(book_id, chapter_id);

alter table public.comments enable row level security;

-- 所有人可读
drop policy if exists "comments readable by everyone" on public.comments;
create policy "comments readable by everyone" on public.comments for select using (true);

-- 登录用户只能插入自己的评论（user_id 必须是自己）
drop policy if exists "users insert own comments" on public.comments;
create policy "users insert own comments" on public.comments for insert
  with check (auth.uid() = user_id);

-- 用户只能删自己的评论
drop policy if exists "users delete own comments" on public.comments;
create policy "users delete own comments" on public.comments for delete
  using (auth.uid() = user_id);

-- 兼容已存在的表：补充 likes 列（幂等）
alter table public.comments add column if not exists likes int not null default 0;

grant select on public.comments to anon, authenticated;
grant insert, delete on public.comments to authenticated;

-- 点赞：原子 +1（RPC，所有人可调用）
create or replace function public.like_comment(p_id uuid)
  returns void language sql security definer set search_path = public, pg_temp as $$
    update public.comments set likes = likes + 1 where id = p_id;
  $$;
grant execute on function public.like_comment(uuid) to anon, authenticated;
