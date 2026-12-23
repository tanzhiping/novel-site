-- 书籍/章节举报：读者提交 → 管理员处理（下架/要求补授权/驳回）→ 站内通知告知举报人
-- 执行顺序：... → copyright.sql → reports.sql（第八份，幂等）

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  book_id     text not null,
  chapter_id  text,                       -- NULL = 举报整本书；否则为指定章节 id
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reasons     text[] not null default '{}', -- 多选举报原因
  detail      text not null default '',
  status      text not null default 'pending', -- pending / taken_down / need_auth / rejected
  handle_note text not null default '',
  handled_by  uuid,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists reports_status_idx on public.reports(status, created_at desc);
alter table public.reports enable row level security;

-- 举报人可读自己的举报，管理员可读全部
drop policy if exists "reports readable by own or admin" on public.reports;
create policy "reports readable by own or admin"
  on public.reports for select
  using (auth.uid() = reporter_id or public.is_admin());

-- 登录用户只能提交自己的举报
drop policy if exists "users insert own report" on public.reports;
create policy "users insert own report"
  on public.reports for insert
  with check (auth.uid() = reporter_id);

grant usage on schema public to anon, authenticated;
grant select, insert on public.reports to authenticated;

-- 提交举报：写一条举报 + 给举报人发「举报已受理」站内通知
create or replace function public.submit_report(
  p_book text, p_chapter text default null, p_reasons text[] default '{}', p_detail text default ''
)
  returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_title text;
  v_target text;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  select title into v_title from public.books where id = p_book;
  if v_title is null then raise exception '书不存在'; end if;
  v_target := case when coalesce(p_chapter, '') = '' then '整本书' else '指定章节' end;
  insert into public.reports(book_id, chapter_id, reporter_id, reasons, detail)
    values (p_book, nullif(coalesce(p_chapter, ''), ''), auth.uid(), coalesce(p_reasons, '{}'), coalesce(p_detail, ''))
    returning id into v_id;
  insert into public.notifications(user_id, type, title, body, book_id)
    values (auth.uid(), 'report_status', '举报已受理',
      '你举报的《' || v_title || '》（' || v_target || '）已收到，管理员将尽快核实处理',
      p_book);
  return v_id;
end $$;
grant execute on function public.submit_report(text, text, text[], text) to authenticated;

-- 管理员处理举报：下架 / 要求补授权 / 驳回；写处理记录 + 站内通知告知举报人
create or replace function public.handle_report(
  p_id uuid, p_status text, p_note text default ''
)
  returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_rec record;
  v_title text;
  v_ch_title text;
  v_msg text;
begin
  if not public.is_admin() then raise exception '只有管理员可以处理举报'; end if;
  if p_status not in ('taken_down', 'need_auth', 'rejected') then raise exception '无效的处理状态'; end if;
  select * into v_rec from public.reports where id = p_id;
  if not found then raise exception '举报不存在'; end if;
  select title into v_title from public.books where id = v_rec.book_id;
  if v_rec.chapter_id is not null then
    select c->>'title' into v_ch_title
      from public.books b, jsonb_array_elements(b.chapters) c
      where b.id = v_rec.book_id and c->>'id' = v_rec.chapter_id limit 1;
  end if;
  update public.reports
    set status = p_status, handle_note = coalesce(p_note, ''), handled_by = auth.uid(), handled_at = now()
    where id = p_id;
  -- 下架：整本下架或指定章节下架（复用审核 RPC，含作者通知与书级 approved 联动）
  if p_status = 'taken_down' then
    if v_rec.chapter_id is null then
      perform public.set_book_all_chapters(v_rec.book_id, false);
    else
      perform public.set_chapter_approved(v_rec.book_id, v_rec.chapter_id, false);
    end if;
    v_msg := '你举报的《' || coalesce(v_title, '作品') || '》' ||
      (case when v_rec.chapter_id is not null then '（《' || coalesce(v_ch_title, '指定章节') || '》）' else '' end) ||
      '已核实并下架';
  elsif p_status = 'need_auth' then
    v_msg := '你举报的《' || coalesce(v_title, '作品') || '》已要求作者补充授权证明，待复核';
  else
    v_msg := '你举报的《' || coalesce(v_title, '作品') || '》经核实暂不作处理';
  end if;
  if coalesce(p_note, '') <> '' then v_msg := v_msg || '。说明：' || p_note; end if;
  insert into public.notifications(user_id, type, title, body, book_id)
    values (v_rec.reporter_id, 'report_status', '举报处理结果', v_msg, v_rec.book_id);
end $$;
grant execute on function public.handle_report(uuid, text, text) to authenticated;

-- 加入 Realtime publication：管理员订阅全表 INSERT/UPDATE 即时刷新举报管理
do $$
declare t text;
begin
  foreach t in array array['reports'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
alter table public.reports replica identity full;
