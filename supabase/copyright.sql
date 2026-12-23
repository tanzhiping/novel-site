-- 【已停用，无需执行】原「原创承诺与发布协议」同意留痕表。
-- 2026-12-23 起改为单方《免责声明》（作者全权负责版权，平台不承诺存证/留痕），
-- 前端已不再写入 agreement_consents，本文件仅保留作历史参考，不纳入初始化顺序。

create table if not exists public.agreement_consents (
  id                bigserial primary key,
  user_id           uuid not null references auth.users(id) on delete cascade,
  agreement_key     text not null default 'originality_publish',
  agreement_version text not null,
  accepted_at       timestamptz not null default now(),
  ip                text not null default '',  -- 前端直连无法可靠获取真实 IP，尽力记录，仅供参考
  ua                text not null default ''   -- navigator.userAgent
);

alter table public.agreement_consents enable row level security;

-- 只能读自己的同意记录
drop policy if exists "users read own consent" on public.agreement_consents;
create policy "users read own consent"
  on public.agreement_consents for select
  using (auth.uid() = user_id);

-- 只能插入自己的同意记录；不建 update/delete 策略 → 留痕不可篡改
drop policy if exists "users insert own consent" on public.agreement_consents;
create policy "users insert own consent"
  on public.agreement_consents for insert
  with check (auth.uid() = user_id);

grant usage on schema public to anon, authenticated;
grant select, insert on public.agreement_consents to authenticated;
