-- 兔子 · 点赞/评论审核/通知（2026-12）
-- 幂等，可重复执行。前置：schema.sql + admin.sql + comments.sql 已执行。
-- 用法：Supabase SQL Editor → 新建查询 → 整段粘贴执行。

-- ==================== 1) 点赞：每人每条评论只能赞一次，可取消 ====================
create table if not exists public.comment_likes (
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
alter table public.comment_likes enable row level security;
drop policy if exists "likes readable by everyone" on public.comment_likes;
create policy "likes readable by everyone" on public.comment_likes for select using (true);
drop policy if exists "users insert own likes" on public.comment_likes;
create policy "users insert own likes" on public.comment_likes for insert with check (auth.uid() = user_id);
drop policy if exists "users delete own likes" on public.comment_likes;
create policy "users delete own likes" on public.comment_likes for delete using (auth.uid() = user_id);
grant select on public.comment_likes to anon, authenticated;
grant insert, delete on public.comment_likes to authenticated;

-- 切换点赞：已赞则取消(likes-1)，未赞则点赞(likes+1)，返回 {liked, likes}
create or replace function public.toggle_comment_like(p_id uuid)
  returns json language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_liked boolean;
  v_likes int;
  v_owner uuid;
  v_book text;
  v_name text;
begin
  if auth.uid() is null then
    raise exception '请先登录';
  end if;
  if exists(select 1 from public.comment_likes where comment_id = p_id and user_id = auth.uid()) then
    delete from public.comment_likes where comment_id = p_id and user_id = auth.uid();
    v_liked := false;
  else
    insert into public.comment_likes(comment_id, user_id) values (p_id, auth.uid());
    v_liked := true;
  end if;
  update public.comments set likes = greatest(0, likes + (case when v_liked then 1 else -1 end)) where id = p_id returning likes, user_id, book_id, user_name into v_likes, v_owner, v_book, v_name;
  -- 点赞时通知评论作者（不通知自己）
  if v_liked and v_owner is not null and v_owner <> auth.uid() then
    insert into public.notifications(user_id, type, title, body, book_id, link)
      values (v_owner, 'comment_like', '评论被点赞', (v_name || ' 的评论收到一个赞'), v_book, '#book/' || coalesce(v_book, ''));
  end if;
  return json_build_object('liked', v_liked, 'likes', coalesce(v_likes, 0));
end $$;
grant execute on function public.toggle_comment_like(uuid) to authenticated;

-- ==================== 2) 评论审核：approved 默认 false ====================
alter table public.comments add column if not exists approved boolean not null default false;
-- 历史评论迁移（只执行一次！）：把升级前已有的评论设为已通过，避免老评论突然消失。
-- 重复执行会把之后的待审核评论也上架，故默认注释；首次升级时手动取消注释跑一次即可。
-- update public.comments set approved = true where approved = false;

-- 读取策略：已通过 / 自己 / 管理员（评论者能看到自己待审核的，管理员看全部）
drop policy if exists "comments readable by everyone" on public.comments;
drop policy if exists "comments readable by approved/owner/admin" on public.comments;
create policy "comments readable by approved/owner/admin" on public.comments for select
  using (approved = true or user_id = auth.uid() or public.is_admin());

-- 管理员审核评论：通过/下架
create or replace function public.set_comment_approved(p_id uuid, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then raise exception '只有管理员可以审核评论'; end if;
  update public.comments set approved = p_approved where id = p_id;
end $$;
grant execute on function public.set_comment_approved(uuid, boolean) to authenticated;

-- 管理员删除任意评论
create or replace function public.admin_delete_comment(p_id uuid)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then raise exception '只有管理员可以删除评论'; end if;
  delete from public.comments where id = p_id;
end $$;
grant execute on function public.admin_delete_comment(uuid) to authenticated;

-- ==================== 3) 通知表 ====================
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  type       text not null default 'system',   -- book_on/book_off/chapter_on/chapter_off/new_comment/comment_like
  title      text not null default '',
  body       text not null default '',
  book_id    text,
  link       text,
  is_read    boolean not null default false,
  read_at    timestamptz,                       -- 标记已读的时间，用于 30 天后自动删除
  created_at timestamptz not null default now()
);
-- 兼容已存在的表：补 read_at 列
alter table public.notifications add column if not exists read_at timestamptz;
create index if not exists notifications_user_idx on public.notifications(user_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists "users read own notifications" on public.notifications;
create policy "users read own notifications" on public.notifications for select using (user_id = auth.uid());
drop policy if exists "users update own notifications" on public.notifications;
create policy "users update own notifications" on public.notifications for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, update on public.notifications to authenticated;

-- 标记已读（同时记录 read_at，用于 30 天保留倒计时）
create or replace function public.mark_notification_read(p_id uuid)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.notifications set is_read = true, read_at = coalesce(read_at, now())
    where id = p_id and user_id = auth.uid();
end $$;
grant execute on function public.mark_notification_read(uuid) to authenticated;

-- 打开通知：把当前用户所有未读标为已读（记录 read_at）
create or replace function public.mark_all_notifications_read()
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.notifications set is_read = true, read_at = coalesce(read_at, now())
    where user_id = auth.uid() and is_read = false;
end $$;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- 清理 30 天前的已读通知（前端加载时调用，幂等）
create or replace function public.cleanup_old_notifications()
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.notifications
    where user_id = auth.uid() and is_read = true and read_at is not null and read_at < now() - interval '30 days';
end $$;
grant execute on function public.cleanup_old_notifications() to authenticated;

-- 内部：给书作者写通知
-- p_notify_self=true 时即使作者本人操作也通知（用于审核结果：管理员审核自己的书也要收到通知）
-- 先删旧的 5 参数版本，避免与新的 6 参数版本重载导致调用歧义
drop function if exists public._notify_book_owner(text, text, text, text, text);
create or replace function public._notify_book_owner(p_book text, p_type text, p_title text, p_body text, p_link text, p_notify_self boolean default false)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.books where id = p_book;
  if v_owner is not null and (p_notify_self or v_owner <> auth.uid()) then
    insert into public.notifications(user_id, type, title, body, book_id, link)
      values (v_owner, p_type, p_title, p_body, p_book, p_link);
  end if;
end $$;

-- 新评论 → 通知作者（由前端发表评论后调用）
create or replace function public.notify_new_comment(p_book text, p_name text)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._notify_book_owner(p_book, 'new_comment', '收到新评论', p_name || ' 评论了你的作品', '#book/' || p_book);
end $$;
grant execute on function public.notify_new_comment(text, text) to authenticated;

-- 同步书级 approved：只要存在至少 1 章已上架(approved<>false，旧章无键视为已上架)就为 true，
-- 否则 false。这样 RLS(approved=true) 才能让未登录读者读到已通过章节的书。
create or replace function public._sync_book_approved(p_book text)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb;
  c jsonb;
  any_ok boolean := false;
begin
  select chapters into chs from public.books where id = p_book;
  if chs is not null and jsonb_typeof(chs) = 'array' then
    for c in select * from jsonb_array_elements(chs) loop
      if coalesce((c->>'approved')::boolean, true) then
        any_ok := true;
        exit;
      end if;
    end loop;
  end if;
  update public.books set approved = any_ok where id = p_book;
end $$;

-- 覆盖章节审核 RPC：加入上下架通知 + 联动书级 approved
create or replace function public.set_chapter_approved(p_book text, p_ch text, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb; i int; ctitle text;
begin
  if not public.is_admin() then raise exception '只有管理员可以审核章节'; end if;
  select chapters into chs from public.books where id = p_book;
  if chs is null then raise exception '书不存在'; end if;
  for i in 0..jsonb_array_length(chs) - 1 loop
    if chs->i->>'id' = p_ch then
      ctitle := chs->i->>'title';
      chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(p_approved));
      -- 通过时清除驳回标记/理由
      if p_approved then
        chs := jsonb_set(chs, ARRAY[i::text], (chs -> i) - 'rejected' - 'reject_reason');
      end if;
      update public.books set chapters = chs, updated_at = now() where id = p_book;
      perform public._sync_book_approved(p_book);
      if p_approved then
        perform public._notify_book_owner(p_book, 'chapter_on', '章节上架', '《' || coalesce(ctitle,'章节') || '》已通过审核上架', '#reader/' || p_book || '/' || p_ch, true);
      else
        perform public._notify_book_owner(p_book, 'chapter_off', '章节下架', '《' || coalesce(ctitle,'章节') || '》已下架', '#book/' || p_book, true);
      end if;
      return;
    end if;
  end loop;
  raise exception '章节不存在';
end $$;
grant execute on function public.set_chapter_approved(text, text, boolean) to authenticated;

-- 驳回章节（审核不通过）：approved=false + rejected=true + 理由，并通知作者
create or replace function public.reject_chapter(p_book text, p_ch text, p_reason text default '')
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb; i int; ctitle text;
begin
  if not public.is_admin() then raise exception '只有管理员可以驳回章节'; end if;
  select chapters into chs from public.books where id = p_book;
  if chs is null then raise exception '书不存在'; end if;
  for i in 0..jsonb_array_length(chs) - 1 loop
    if chs->i->>'id' = p_ch then
      ctitle := chs->i->>'title';
      chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(false));
      chs := jsonb_set(chs, ARRAY[i::text, 'rejected'], to_jsonb(true));
      chs := jsonb_set(chs, ARRAY[i::text, 'reject_reason'], to_jsonb(coalesce(p_reason, '')));
      update public.books set chapters = chs, updated_at = now() where id = p_book;
      perform public._sync_book_approved(p_book);
      perform public._notify_book_owner(p_book, 'chapter_reject', '审核未通过',
        '《' || coalesce(ctitle,'章节') || '》审核未通过' || (case when coalesce(p_reason,'') <> '' then '：' || p_reason else '，请修改后重新提交' end),
        '#book/' || p_book, true);
      return;
    end if;
  end loop;
  raise exception '章节不存在';
end $$;
grant execute on function public.reject_chapter(text, text, text) to authenticated;

-- 覆盖整本上下架 RPC：加入通知
create or replace function public.set_book_all_chapters(p_book text, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  chs jsonb; i int; btitle text;
begin
  if not public.is_admin() then raise exception '只有管理员可以操作整本书'; end if;
  select chapters, title into chs, btitle from public.books where id = p_book;
  if chs is null then raise exception '书不存在'; end if;
  for i in 0..jsonb_array_length(chs) - 1 loop
    chs := jsonb_set(chs, ARRAY[i::text, 'approved'], to_jsonb(p_approved));
  end loop;
  update public.books set chapters = chs, approved = p_approved, updated_at = now() where id = p_book;
  if p_approved then
    perform public._notify_book_owner(p_book, 'book_on', '作品上架', '《' || coalesce(btitle,'作品') || '》已上架', '#book/' || p_book, true);
  else
    perform public._notify_book_owner(p_book, 'book_off', '作品下架', '《' || coalesce(btitle,'作品') || '》已下架', '#book/' || p_book, true);
  end if;
end $$;
grant execute on function public.set_book_all_chapters(text, boolean) to authenticated;

-- ==================== 评论审核通过后通知书作者 + Realtime 实时推送 ====================
-- 评论发表时不发通知；等管理员审核通过、评论公开可见后，才给书作者发「收到新评论」通知
-- （作者自己评论自己的书不通知；下架不通知，避免打扰）
create or replace function public.set_comment_approved(p_id uuid, p_approved boolean)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid;
  v_book text;
  v_name text;
  v_owner uuid;
begin
  if not public.is_admin() then raise exception '只有管理员可以审核评论'; end if;
  select user_id, book_id, user_name into v_user, v_book, v_name from public.comments where id = p_id;
  if v_user is null then return; end if;
  update public.comments set approved = p_approved where id = p_id;
  if p_approved then
    select owner_id into v_owner from public.books where id = v_book;
    if v_owner is not null and v_owner <> v_user then
      insert into public.notifications(user_id, type, title, body, book_id, link)
        values (v_owner, 'new_comment', '收到新评论', coalesce(v_name, '有人') || ' 评论了你的作品',
                v_book, '#book/' || coalesce(v_book, ''));
    end if;
  end if;
end $$;
grant execute on function public.set_comment_approved(uuid, boolean) to authenticated;

-- 把 notifications / books 加入 Realtime publication，作者端订阅本人变更即时刷新通知与审核状态
-- （user_sessions 已在 auth.sql 加入；此处幂等判断，避免重复 add 报错）
do $$
declare t text;
begin
  foreach t in array array['notifications', 'books'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- 把 comments / shelf / profiles 也加入 Realtime publication，实现评论审核/点赞、书架、资料即时刷新
do $$
declare t text;
begin
  foreach t in array array['comments', 'shelf', 'profiles'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
-- 评论 UPDATE/DELETE 事件带上旧行，便于前端按 approved 变化/删除过滤
alter table public.comments replica identity full;

-- 管理员一键驳回「指定书」全部正在等待审核的章节（与下架整本同样的书粒度）
-- 只处理 approved=false 且未 rejected 的章节；给该书作者发一条汇总通知，返回驳回章数
create or replace function public.reject_book_pending(p_book text, p_reason text default '')
  returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_rec record;
  v_chs jsonb;
  v_i int;
  v_c jsonb;
  v_cnt int := 0;
  v_names text := '';
begin
  if not public.is_admin() then raise exception '只有管理员可以驳回章节'; end if;
  select id, title, chapters, owner_id into v_rec from public.books where id = p_book;
  if not found then raise exception '书不存在'; end if;
  v_chs := v_rec.chapters;
  if v_chs is null or jsonb_typeof(v_chs) <> 'array' then return 0; end if;
  for v_i in 0..jsonb_array_length(v_chs) - 1 loop
    v_c := v_chs -> v_i;
    if (v_c ->> 'approved') = 'false' and coalesce((v_c ->> 'rejected')::boolean, false) = false then
      v_chs := jsonb_set(v_chs, ARRAY[v_i::text, 'approved'], to_jsonb(false));
      v_chs := jsonb_set(v_chs, ARRAY[v_i::text, 'rejected'], to_jsonb(true));
      v_chs := jsonb_set(v_chs, ARRAY[v_i::text, 'reject_reason'], to_jsonb(coalesce(p_reason, '')));
      v_cnt := v_cnt + 1;
      v_names := v_names || (case when v_names <> '' then '、' else '' end) || coalesce(v_c ->> 'title', '章节');
    end if;
  end loop;
  if v_cnt > 0 then
    update public.books set chapters = v_chs, updated_at = now() where id = p_book;
    perform public._sync_book_approved(p_book);
    if v_rec.owner_id is not null then
      insert into public.notifications(user_id, type, title, body, book_id, link)
        values (v_rec.owner_id, 'chapter_reject', '审核未通过',
          '《' || coalesce(v_rec.title, '作品') || '》有 ' || v_cnt || ' 章审核未通过：' ||
          left(v_names, 60) || (case when coalesce(p_reason,'') <> '' then '。理由：' || p_reason else '，请修改后重新提交' end),
          p_book, '#book/' || p_book);
    end if;
  end if;
  return v_cnt;
end $$;
grant execute on function public.reject_book_pending(text, text) to authenticated;

-- 一键删除当前用户全部已读通知（只删自己的已读记录，返回删除条数）
create or replace function public.delete_read_notifications()
  returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_cnt int;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  delete from public.notifications where user_id = auth.uid() and is_read = true;
  get diagnostics v_cnt = row_count;
  return v_cnt;
end $$;
grant execute on function public.delete_read_notifications() to authenticated;
