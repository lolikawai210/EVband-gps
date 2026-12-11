-- EVband nâng cấp 2: ảnh đại diện + chọn ai xem được bài đăng.
-- Dán vào Supabase > SQL Editor rồi bấm Run. Chạy lại nhiều lần cũng không sao.

begin;

-- ---------- Ảnh đại diện ----------
alter table public.profiles add column if not exists avatar_path text not null default '';
alter table public.profiles drop constraint if exists profiles_avatar_path_check;
alter table public.profiles add constraint profiles_avatar_path_check
  check (avatar_path = '' or (avatar_path like id::text || '/%' and char_length(avatar_path) < 120));
grant update (avatar_path) on public.profiles to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/jpeg'])
on conflict (id) do nothing;

-- ---------- Ai xem được bài ----------
alter table public.posts add column if not exists audience text not null default 'public';
alter table public.posts drop constraint if exists posts_audience_check;
alter table public.posts add constraint posts_audience_check check (audience in ('public', 'friends'));
grant insert (audience) on public.posts to authenticated;

drop policy if exists "xem bang tin" on public.posts;
create policy "xem bang tin" on public.posts for select to authenticated
  using (audience = 'public' or author = auth.uid() or public.is_friend(author));

-- Chỉ thích / báo cáo / xem lượt thích của bài mình được xem
-- (bảng posts ở trong câu hỏi con cũng bị policy phía trên lọc)
drop policy if exists "xem thich" on public.likes;
create policy "xem thich" on public.likes for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "thich" on public.likes;
create policy "thich" on public.likes for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "bao cao" on public.reports;
create policy "bao cao" on public.reports for insert to authenticated
  with check (reporter = auth.uid() and exists (select 1 from public.posts p where p.id = post_id));

-- Ảnh "chỉ bạn bè" nằm trong kho riêng, không mở được bằng link công khai
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posts-private', 'posts-private', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "rieng: gui" on storage.objects;
create policy "rieng: gui" on storage.objects for insert to authenticated
  with check (bucket_id in ('posts-private', 'avatars') and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "rieng: xem" on storage.objects;
create policy "rieng: xem" on storage.objects for select to authenticated
  using (bucket_id in ('posts-private', 'avatars') and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "rieng: ban be xem" on storage.objects;
create policy "rieng: ban be xem" on storage.objects for select to authenticated
  using (
    bucket_id = 'posts-private'
    and exists (
      select 1 from public.posts p
      where p.image_path = name and p.audience = 'friends' and public.is_friend(p.author)
    )
  );

drop policy if exists "rieng: xoa" on storage.objects;
create policy "rieng: xoa" on storage.objects for delete to authenticated
  using (bucket_id in ('posts-private', 'avatars') and (storage.foldername(name))[1] = auth.uid()::text);

commit;

-- Để app nhận cột mới ngay
notify pgrst, 'reload schema';
