-- 头像与名字成对展示：给通知补触发者 actor_id，前端据此显示「头像+名字」
-- 幂等，可重复执行。执行顺序：... → reports.sql → avatars.sql（第九份）
-- profiles 表已设为「所有人可读」，前端一次性加载全站 uid→{nick,avatar} 字典。

-- 通知表补 actor_id（触发这条通知的用户；审核类=管理员，新评论=评论者，点赞=点赞者）
alter table public.notifications add column if not exists actor_id uuid;

-- 触发器：插入通知时若未指定 actor_id，自动填当前操作者（auth.uid()）
create or replace function public._set_notification_actor()
  returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.actor_id is null then
    new.actor_id := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists trg_notification_actor on public.notifications;
create trigger trg_notification_actor before insert on public.notifications
  for each row execute function public._set_notification_actor();

-- 覆盖「评论审核通过」RPC：新评论通知的触发者应是评论者本人（v_user），不是审核管理员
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
      insert into public.notifications(user_id, type, title, body, book_id, link, actor_id)
        values (v_owner, 'new_comment', '收到新评论', coalesce(v_name, '有人') || ' 评论了你的作品',
                v_book, '#book/' || coalesce(v_book, ''), v_user);
    end if;
  end if;
end $$;
grant execute on function public.set_comment_approved(uuid, boolean) to authenticated;
