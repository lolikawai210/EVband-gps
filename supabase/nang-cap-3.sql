-- EVband nâng cấp 3: trang cá nhân, kỷ lục và ẩn/hiện thông số.
-- Chạy SAU nang-cap-2.sql. Dán vào Supabase > SQL Editor rồi bấm Run.
-- Chạy lại nhiều lần cũng không sao.

begin;

-- Bảng profiles ai đăng nhập cũng đọc được, nên chỉ chứa số được phép hiện.
alter table public.profiles add column if not exists best_km numeric not null default 0;
alter table public.profiles add column if not exists best_kmh numeric not null default 0;
alter table public.profiles add column if not exists show_odo boolean not null default true;
alter table public.profiles add column if not exists show_trip boolean not null default true;
alter table public.profiles add column if not exists show_speed boolean not null default true;
alter table public.profiles drop constraint if exists profiles_best_check;
alter table public.profiles add constraint profiles_best_check
  check (best_km >= 0 and best_km < 10000 and best_kmh >= 0 and best_kmh < 400);
grant update (best_km, best_kmh, show_odo, show_trip, show_speed) on public.profiles to authenticated;

-- Số thật của mỗi người: chỉ chính chủ đọc được
create table if not exists public.rider_stats (
  id uuid primary key default auth.uid() references public.profiles on delete cascade,
  total_km numeric not null default 0 check (total_km >= 0 and total_km < 10000000),
  best_km numeric not null default 0 check (best_km >= 0 and best_km < 10000),
  best_kmh numeric not null default 0 check (best_kmh >= 0 and best_kmh < 400)
);
alter table public.rider_stats enable row level security;
revoke all on public.rider_stats from anon, authenticated;
grant select, insert, update on public.rider_stats to authenticated;
drop policy if exists "so cua minh" on public.rider_stats;
create policy "so cua minh" on public.rider_stats for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

insert into public.rider_stats (id, total_km) select id, total_km from public.profiles
on conflict (id) do nothing;

-- Đã chọn ẩn thì máy chủ xóa số khỏi bảng công khai, kể cả khi app bản cũ gửi lên
create or replace function public.mask_hidden_stats() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not new.show_odo then new.total_km := 0; end if;
  if not new.show_trip then new.best_km := 0; end if;
  if not new.show_speed then new.best_kmh := 0; end if;
  return new;
end $$;
drop trigger if exists mask_hidden_stats on public.profiles;
create trigger mask_hidden_stats before insert or update on public.profiles
  for each row execute function public.mask_hidden_stats();

commit;

-- Để app nhận cột mới ngay
notify pgrst, 'reload schema';
