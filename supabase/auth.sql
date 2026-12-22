-- 兔子 · 账号体系：单设备登录 + 邮箱唯一/验证/找回密码（2026-12）
-- 幂等，可重复执行。前置：schema.sql 已执行（auth.users 由 Supabase 自带）。
-- 用法：Supabase SQL Editor → 新建查询 → 整段粘贴执行。

-- 说明（这四点决定了前端行为，请连同 SQL 一起完成）：
-- 1) 一个邮箱只能注册一个账号：Supabase Auth 的 auth.users.email 天然唯一（大小写不敏感），
--    重复注册会返回 "User already registered"，无需额外 SQL；前端已给友好提示。
-- 2) 一个账号只能在一处登录：登录后前端生成随机 sid 调 claim_session 上报，新登录覆盖旧 sid；
--    其他设备调 check_session 校验失败即被强制登出（后登录的设备挤掉先登录的设备）。
-- 3) 注册邮箱验证：需在控制台开启（见本文末「控制台配置」A），否则注册后会直接登录。
-- 4) 找回密码：需在控制台配置回调域名（见本文末「控制台配置」B），否则重置邮件跳不回本站。

-- ==================== 单设备会话表 ====================
create table if not exists public.user_sessions (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  sid        text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_sessions enable row level security;
-- 客户端不直接读写此表，只能通过下面两个 security definer 函数访问
revoke all on public.user_sessions from anon, authenticated;

-- 登录成功后上报当前会话标识（同一账号只保留最新一个 sid）
create or replace function public.claim_session(p_sid text)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception '请先登录';
  end if;
  if p_sid is null or length(p_sid) < 8 then
    raise exception '无效的会话标识';
  end if;
  insert into public.user_sessions(user_id, sid, updated_at)
  values (auth.uid(), p_sid, now())
  on conflict (user_id) do update set sid = excluded.sid, updated_at = now();
end $$;
revoke all on function public.claim_session(text) from public;
grant execute on function public.claim_session(text) to authenticated;

-- 校验当前会话是否仍是最新登录的会话；表里没有记录时放行（兼容升级前的老会话）
create or replace function public.check_session(p_sid text)
  returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sid text;
begin
  if auth.uid() is null then
    return false;
  end if;
  select sid into v_sid from public.user_sessions where user_id = auth.uid();
  if v_sid is null then
    return true;
  end if;
  return v_sid = p_sid;
end $$;
revoke all on function public.check_session(text) from public;
grant execute on function public.check_session(text) to authenticated;

-- ==================== Realtime：新登录即时推送挤下线 ====================
-- 把 user_sessions 加入 Realtime publication；前端订阅本账户的 UPDATE 事件，
-- 一旦 sid 变化立即踢下线（比 5 秒心跳轮询更即时，心跳保留作兜底）。
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_sessions') then
    alter publication supabase_realtime add table public.user_sessions;
  end if;
end $$;
-- Realtime 的 postgres_changes 受 RLS 约束：允许本人读自己的会话行（仅作推送鉴权），
-- 且订阅角色需对过滤列 user_id 有 SELECT 权限，否则报 "invalid column for filter"。
drop policy if exists "users read own session" on public.user_sessions;
create policy "users read own session" on public.user_sessions for select using (auth.uid() = user_id);
grant select on public.user_sessions to authenticated;

-- ==================== 控制台配置（非 SQL，需管理员在 Supabase 后台完成） ====================
-- A. 开启注册邮箱验证：
--    Authentication → Providers → Email → 打开 "Confirm email"。
--    开启后：新用户注册不会自动登录，必须点邮件里的验证链接完成验证才能登录。
-- B. 配置回调域名（验证邮件 / 找回密码邮件的跳转地址）：
--    Authentication → URL Configuration
--      Site URL      = https://你的域名
--      Redirect URLs = 增加 https://你的域名/**
--    配置后：找回密码邮件里的重置链接会带 token 跳回本站，前端自动弹出「设置新密码」窗口。
-- C. 若把站点从 localhost 迁到正式域名，记得同步改上面两项，否则邮件链接会跳到 localhost。
