-- EVband: chạy toàn bộ file này một lần trong Supabase > SQL Editor.
-- Mọi bảng đều bật Row Level Security: khóa "anon/publishable" nằm trong app
-- là khóa công khai, quyền truy cập thật sự do các policy bên dưới quyết định.

-- ---------- Hồ sơ ----------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  name text not null default 'Rider' check (char_length(name) between 1 and 18),
  vehicle text not null default '' check (char_length(vehicle) <= 20),
  total_km numeric not null default 0 check (total_km >= 0 and total_km < 10000000),
  created_at timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name)
  values (new.id, coalesce(nullif(left(trim(new.raw_user_meta_data ->> 'name'), 18), ''), 'Rider'));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Bạn bè: a gửi lời mời, b chấp nhận ----------
create table public.friendships (
  a uuid not null default auth.uid() references public.profiles on delete cascade,
  b uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a <> b)
);
create unique index friendships_pair on public.friendships (least(a, b), greatest(a, b));

create function public.is_friend(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.a = auth.uid() and f.b = other) or (f.b = auth.uid() and f.a = other))
  )
$$;

-- ---------- Chat ----------
create table public.messages (
  id bigint generated always as identity primary key,
  sender uuid not null default auth.uid() references public.profiles on delete cascade,
  recipient uuid not null references public.profiles on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index messages_pair on public.messages (sender, recipient, id desc);
create index messages_inbox on public.messages (recipient, id desc);

-- ---------- Bảng tin ----------
create table public.posts (
  id bigint generated always as identity primary key,
  author uuid not null default auth.uid() references public.profiles on delete cascade,
  image_path text not null,
  caption text not null default '' check (char_length(caption) <= 500),
  place text not null default '' check (char_length(place) <= 60),
  lat double precision check (lat between -90 and 90),
  lon double precision check (lon between -180 and 180),
  created_at timestamptz not null default now()
);
create index posts_author on public.posts (author, id desc);
create index posts_place on public.posts (place, id desc);

create table public.likes (
  post_id bigint not null references public.posts on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles on delete cascade,
  primary key (post_id, user_id)
);

-- Xem báo cáo trong Supabase > Table Editor > reports
create table public.reports (
  post_id bigint not null references public.posts on delete cascade,
  reporter uuid not null default auth.uid() references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, reporter)
);

-- ---------- Quyền ----------
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.messages enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.reports enable row level security;

revoke all on public.profiles, public.friendships, public.messages, public.posts, public.likes, public.reports
  from anon, authenticated;
grant select on public.profiles, public.friendships, public.messages, public.posts, public.likes to authenticated;
grant update (name, vehicle, total_km) on public.profiles to authenticated;
grant insert (b), update (status), delete on public.friendships to authenticated;
grant insert (recipient, body) on public.messages to authenticated;
grant insert (image_path, caption, place, lat, lon), delete on public.posts to authenticated;
grant insert (post_id), delete on public.likes to authenticated;
grant insert (post_id) on public.reports to authenticated;
revoke execute on function public.is_friend(uuid) from public, anon;
grant execute on function public.is_friend(uuid) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create policy "xem ho so" on public.profiles for select to authenticated using (true);
create policy "sua ho so minh" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "xem ban be minh" on public.friendships for select to authenticated
  using (auth.uid() in (a, b));
create policy "gui loi moi" on public.friendships for insert to authenticated
  with check (a = auth.uid() and status = 'pending');
create policy "nhan loi moi" on public.friendships for update to authenticated
  using (b = auth.uid()) with check (b = auth.uid() and status = 'accepted');
create policy "huy ket ban" on public.friendships for delete to authenticated
  using (auth.uid() in (a, b));

create policy "doc tin cua minh" on public.messages for select to authenticated
  using (auth.uid() in (sender, recipient));
create policy "nhan tin cho ban" on public.messages for insert to authenticated
  with check (sender = auth.uid() and public.is_friend(recipient));

create policy "xem bang tin" on public.posts for select to authenticated using (true);
create policy "dang bai" on public.posts for insert to authenticated
  with check (author = auth.uid() and image_path like auth.uid()::text || '/%');
create policy "xoa bai minh" on public.posts for delete to authenticated using (author = auth.uid());

create policy "xem thich" on public.likes for select to authenticated using (true);
create policy "thich" on public.likes for insert to authenticated with check (user_id = auth.uid());
create policy "bo thich" on public.likes for delete to authenticated using (user_id = auth.uid());

create policy "bao cao" on public.reports for insert to authenticated with check (reporter = auth.uid());

-- ---------- Kho ảnh (tối đa 1 MB mỗi ảnh, app tự nén trước khi gửi) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posts', 'posts', true, 1048576, array['image/jpeg']);

create policy "anh: gui vao thu muc minh" on storage.objects for insert to authenticated
  with check (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "anh: xem anh minh" on storage.objects for select to authenticated
  using (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "anh: xoa anh minh" on storage.objects for delete to authenticated
  using (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Tin nhắn tới ngay ----------
alter publication supabase_realtime add table public.messages, public.friendships;
