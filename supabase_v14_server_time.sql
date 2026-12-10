-- v14: 서버 시각 함수
-- 이력·수정 시각을 사용자 PC 시계가 아니라 서버 시각 기준으로 기록하기 위해 사이트가 호출합니다.
-- Supabase 대시보드 > SQL Editor에서 한 번 실행하세요. 다시 실행해도 안전합니다.

create or replace function public.dk_server_now()
returns timestamptz
language sql
stable
security invoker
as $$ select now() $$;

revoke all on function public.dk_server_now() from public;
grant execute on function public.dk_server_now() to authenticated;
