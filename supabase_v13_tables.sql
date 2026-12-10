-- 대경 Tracking v13: 거래 · 미정리 재고 · 이력 테이블 분리 (1단계: 테이블 생성)
-- Supabase SQL Editor에서 전체를 한 번에 실행하세요.
-- * 새 테이블과 권한 정책만 추가합니다. 기존 app_state, profiles, 사이트 동작은 바뀌지 않습니다.
-- * 여러 번 실행해도 안전합니다(if not exists / or replace).
-- * 선행 조건: supabase_schema.sql, supabase_v12_users.sql 실행 완료(app_state, profiles 존재)

begin;

-- 현재 로그인 사용자의 권한(활성 계정만). RLS 정책에서 사용합니다.
create or replace function public.dk_current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;
revoke all on function public.dk_current_role() from public;
grant execute on function public.dk_current_role() to authenticated;

-- 저장 시각·저장자는 서버가 기록합니다(증분 동기화 기준).
create or replace function public.dk_touch_row()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' and new.created_at is null then
    new.created_at := now();
  end if;
  return new;
end;
$$;

-- 1) 거래(입고·사용·선납·회수·조정)
create table if not exists public.dk_transactions (
  workspace_id text not null,
  id           text not null,
  tx_date      text,
  location     text,
  tx_type      text,
  product_id   text,
  qty          numeric,
  data         jsonb not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users(id),
  deleted_at   timestamptz,
  primary key (workspace_id, id)
);
create index if not exists dk_transactions_sync_idx on public.dk_transactions (workspace_id, updated_at);
create index if not exists dk_transactions_date_idx on public.dk_transactions (workspace_id, tx_date);

-- 2) 미정리 재고
create table if not exists public.dk_overuses (
  workspace_id text not null,
  id           text not null,
  occurred_on  text,
  location     text,
  product_id   text,
  qty          numeric,
  status       text,
  data         jsonb not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users(id),
  deleted_at   timestamptz,
  primary key (workspace_id, id)
);
create index if not exists dk_overuses_sync_idx on public.dk_overuses (workspace_id, updated_at);

-- 3) 이력 (추가 중심, 수정·삭제 표시는 관리자만)
create table if not exists public.dk_history (
  workspace_id text not null,
  id           text not null,
  event_type   text,
  content      text,
  data         jsonb not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users(id),
  deleted_at   timestamptz,
  primary key (workspace_id, id)
);
create index if not exists dk_history_sync_idx on public.dk_history (workspace_id, updated_at);
create index if not exists dk_history_created_idx on public.dk_history (workspace_id, created_at desc);

drop trigger if exists dk_transactions_touch on public.dk_transactions;
create trigger dk_transactions_touch before insert or update on public.dk_transactions
  for each row execute function public.dk_touch_row();
drop trigger if exists dk_overuses_touch on public.dk_overuses;
create trigger dk_overuses_touch before insert or update on public.dk_overuses
  for each row execute function public.dk_touch_row();
drop trigger if exists dk_history_touch on public.dk_history;
create trigger dk_history_touch before insert or update on public.dk_history
  for each row execute function public.dk_touch_row();

-- 권한 정책
-- 조회: 활성 계정 전체 / 등록·수정: 관리자·재고담당·영업담당 / 조회전용은 읽기만
-- 물리 삭제는 허용하지 않습니다(deleted_at 표시로만 삭제).
alter table public.dk_transactions enable row level security;
alter table public.dk_overuses     enable row level security;
alter table public.dk_history      enable row level security;

drop policy if exists "dk tx read"    on public.dk_transactions;
drop policy if exists "dk tx insert"  on public.dk_transactions;
drop policy if exists "dk tx update"  on public.dk_transactions;
create policy "dk tx read"   on public.dk_transactions for select to authenticated
  using (public.dk_current_role() is not null);
create policy "dk tx insert" on public.dk_transactions for insert to authenticated
  with check (public.dk_current_role() in ('admin','inventory','sales'));
create policy "dk tx update" on public.dk_transactions for update to authenticated
  using (public.dk_current_role() in ('admin','inventory','sales'))
  with check (public.dk_current_role() in ('admin','inventory','sales'));

drop policy if exists "dk overuse read"   on public.dk_overuses;
drop policy if exists "dk overuse insert" on public.dk_overuses;
drop policy if exists "dk overuse update" on public.dk_overuses;
create policy "dk overuse read"   on public.dk_overuses for select to authenticated
  using (public.dk_current_role() is not null);
create policy "dk overuse insert" on public.dk_overuses for insert to authenticated
  with check (public.dk_current_role() in ('admin','inventory','sales'));
create policy "dk overuse update" on public.dk_overuses for update to authenticated
  using (public.dk_current_role() in ('admin','inventory','sales'))
  with check (public.dk_current_role() in ('admin','inventory','sales'));

drop policy if exists "dk history read"   on public.dk_history;
drop policy if exists "dk history insert" on public.dk_history;
drop policy if exists "dk history update" on public.dk_history;
create policy "dk history read"   on public.dk_history for select to authenticated
  using (public.dk_current_role() is not null);
create policy "dk history insert" on public.dk_history for insert to authenticated
  with check (public.dk_current_role() in ('admin','inventory','sales'));
-- 이력 수정·삭제 표시는 관리자 권한만 가능(화면에서는 지정된 이력 관리자 1명으로 추가 제한)
create policy "dk history update" on public.dk_history for update to authenticated
  using (public.dk_current_role() = 'admin')
  with check (public.dk_current_role() = 'admin');

grant select, insert, update on public.dk_transactions to authenticated;
grant select, insert, update on public.dk_overuses     to authenticated;
grant select, insert, update on public.dk_history      to authenticated;

commit;

-- 실행 후 확인: 아래 결과에 세 테이블이 모두 0건으로 나오면 정상입니다.
select 'dk_transactions' as table_name, count(*) from public.dk_transactions
union all select 'dk_overuses', count(*) from public.dk_overuses
union all select 'dk_history', count(*) from public.dk_history;
