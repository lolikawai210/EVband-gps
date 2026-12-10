import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { esc, toast } from './ui.js';
import { levelOf, badgeHtml } from './levels.js';
import { inviteText, parseInvite } from './roomCrypto.js';
import { friendQrSvg, parseFriendCode, startScanner, scanImageFile, compressPhoto } from './qr.js';

const $ = (id) => document.getElementById(id);
const PAGE = 20;
// Where Google / Facebook send the user back to; must be allowed in
// Supabase > Authentication > URL Configuration
const APP_REDIRECT = 'com.evband.gps://auth';
const PROVIDERS = ['google', 'facebook'];

/**
 * Community: optional login, friends by QR, chat and a photo feed.
 * The rest of the app never depends on it: with no server or no login it
 * only shows an invitation to sign in.
 */
export function initSocial({ openPage, closePage, getProfile, getLastPosition, joinRoom, setLocalName, onAuth }) {
  // A dev server can point at a test backend without touching config.js
  const dev = import.meta.env.DEV ? JSON.parse(localStorage.getItem('evband_dev_server') || 'null') : null;
  const url = dev?.url || SUPABASE_URL;
  const key = dev?.key || SUPABASE_KEY;
  const sb = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;

  let user = null;
  let me = null; // my profiles row
  let friends = []; // { id, name, vehicle, total_km, status: 'friend' | 'incoming' | 'outgoing' }
  let posts = [];
  let feedScope = 'all'; // 'all' | 'friends'
  let feedPlace = '';
  let feedToken = 0;
  let chatWith = null;
  let unread = {}; // friend id -> count
  let channel = null;
  let stopScan = null;
  let scanToken = 0;
  let photo = null;
  let photoUrl = '';
  let attachCoords = null;
  let authMode = 'in';

  const isFriend = (id) => friends.some((f) => f.id === id && f.status === 'friend');
  const avatar = (name) => `<div class="avatar sm" aria-hidden="true">${esc((name || 'R')[0].toUpperCase())}</div>`;
  const when = (iso) =>
    new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  /** Await a query; on error show a message and return null. */
  async function run(query, failMsg) {
    const { data, error } = await query;
    if (error) {
      toast(failMsg);
      return null;
    }
    return data ?? true;
  }

  // ---------- Account ----------
  async function setSession(session) {
    const next = session?.user || null;
    if (next?.id === user?.id) return;
    user = next;
    me = null;
    friends = [];
    posts = [];
    unread = {};
    chatWith = null;
    feedPlace = '';
    if (channel) {
      sb.removeChannel(channel);
      channel = null;
    }
    renderAll();
    onAuth(!!user);
    if (!user) return;
    const uid = user.id;
    await loadMe();
    await loadFriends();
    if (user?.id !== uid) return;
    listen();
    loadFeed();
    onAuth(true);
  }

  async function loadMe() {
    const uid = user.id;
    const { data } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (user?.id !== uid) return;
    me = data;
    if (me) {
      // First login on this phone: take the account's name instead of the default
      const local = getProfile().name;
      if (local === 'Rider' && me.name !== 'Rider') setLocalName(me.name);
      await syncProfile();
    }
    renderAll();
  }

  /** Push name, bike and total km so friends and the ranking see them. */
  async function syncProfile() {
    if (!sb || !user || !me) return;
    const p = getProfile();
    const patch = {
      name: (p.name || 'Rider').slice(0, 18),
      vehicle: (p.vehicle || '').slice(0, 20),
      // A fresh install starts at 0 km locally: never lower the saved total
      total_km: Math.max(Number(me.total_km) || 0, Number(p.totalKm.toFixed(1)))
    };
    if (patch.name === me.name && patch.vehicle === me.vehicle && patch.total_km === Number(me.total_km)) return;
    const { error } = await sb.from('profiles').update(patch).eq('id', user.id);
    if (!error && me) Object.assign(me, patch);
    renderQr();
  }

  const AUTH_ERRORS = [
    [/invalid login/i, 'Email hoặc mật khẩu chưa đúng.'],
    [/not confirmed/i, 'Bạn cần bấm link xác nhận trong email trước.'],
    [/already registered/i, 'Email này đã có tài khoản, hãy đăng nhập.'],
    [/password/i, 'Mật khẩu cần ít nhất 6 ký tự.'],
    [/rate limit|too many/i, 'Thử quá nhiều lần, chờ ít phút nhé.'],
    [/fetch|network/i, 'Không nối được máy chủ, kiểm tra mạng.']
  ];

  async function submitAuth(e) {
    e.preventDefault();
    if (!sb) return;
    const email = $('auth-email').value.trim();
    const password = $('auth-pass').value;
    const btn = $('auth-submit');
    btn.disabled = true;
    const { data, error } =
      authMode === 'in'
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password, options: { data: { name: getProfile().name } } });
    btn.disabled = false;
    if (error) {
      const known = AUTH_ERRORS.find(([re]) => re.test(error.message));
      $('auth-msg').textContent = known ? known[1] : `Lỗi: ${error.message}`;
      return;
    }
    $('auth-pass').value = '';
    if (!data.session) {
      $('auth-msg').textContent = 'Đã đăng ký! Mở email và bấm link xác nhận, rồi quay lại đăng nhập.';
      setAuthMode('in');
      return;
    }
    $('auth-msg').textContent = '';
    closePage();
    toast('Đã đăng nhập');
  }

  // ---------- Google / Facebook ----------
  /** Show only the buttons that are switched on in Supabase, so turning one on needs no new build. */
  async function showProviders() {
    const box = $('auth-social');
    if (!sb || !box.classList.contains('hidden')) return;
    try {
      const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
      const { external } = await res.json();
      let any = false;
      box.querySelectorAll('[data-provider]').forEach((btn) => {
        const on = PROVIDERS.includes(btn.dataset.provider) && external?.[btn.dataset.provider] === true;
        btn.classList.toggle('hidden', !on);
        any = any || on;
      });
      box.classList.toggle('hidden', !any);
    } catch {
      // Offline: email login reports the network problem itself
    }
  }

  async function loginWith(provider) {
    $('auth-msg').textContent = '';
    const native = Capacitor.isNativePlatform();
    const { data, error } = await sb.auth.signInWithOAuth({
      provider,
      options: { redirectTo: native ? APP_REDIRECT : window.location.origin, skipBrowserRedirect: true }
    });
    if (error || !data?.url) {
      $('auth-msg').textContent = 'Chưa mở được trang đăng nhập.';
      return;
    }
    // Inside the app Capacitor hands outside links to the system browser,
    // which Google requires, and this page stays alive behind it
    window.location.href = data.url;
  }

  let lastCode = '';
  async function onAppUrl(link) {
    if (!link?.startsWith(`${APP_REDIRECT}?`)) return;
    const params = new URL(link).searchParams;
    const code = params.get('code');
    if (!code) {
      $('auth-msg').textContent = 'Đăng nhập chưa hoàn tất, bạn thử lại nhé.';
      return;
    }
    if (code === lastCode || user) return;
    lastCode = code;
    const flowId = params.get('sb_flow_id');
    const { error } = await sb.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
    if (error) {
      $('auth-msg').textContent = 'Đăng nhập chưa thành công, bạn thử lại nhé.';
      return;
    }
    if ($('page-auth').classList.contains('open')) closePage();
    toast('Đã đăng nhập');
  }

  function setAuthMode(mode) {
    authMode = mode;
    $('auth-title').textContent = mode === 'in' ? 'Đăng nhập' : 'Tạo tài khoản';
    $('auth-submit').textContent = mode === 'in' ? 'Đăng nhập' : 'Đăng ký';
    $('auth-switch').textContent = mode === 'in' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập';
    $('auth-pass').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  }

  /** Open the login page and report whether the caller may go on. */
  function needLogin() {
    if (user) return false;
    $('auth-msg').textContent = sb ? '' : 'Máy chủ cộng đồng chưa được bật trong bản app này.';
    $('auth-submit').disabled = !sb;
    showProviders();
    openPage('page-auth');
    return true;
  }

  async function signOut() {
    if (!user || !window.confirm('Đăng xuất khỏi EVband?')) return;
    await sb.auth.signOut({ scope: 'local' });
    toast('Đã đăng xuất');
  }

  // ---------- Friends ----------
  async function loadFriends() {
    if (!user) return;
    const uid = user.id;
    const cols = 'id,name,vehicle,total_km';
    const data = await run(
      sb.from('friendships').select(`a,b,status,pa:profiles!friendships_a_fkey(${cols}),pb:profiles!friendships_b_fkey(${cols})`),
      'Không tải được danh sách bạn.'
    );
    if (!data || user?.id !== uid) return;
    friends = data.map((f) => ({
      ...(f.a === uid ? f.pb : f.pa),
      status: f.status === 'accepted' ? 'friend' : f.a === uid ? 'outgoing' : 'incoming'
    }));
    renderFriends();
  }

  async function addFriend(code) {
    if (code === me?.code) {
      toast('Đây là mã của chính bạn :)');
      return;
    }
    const p = await run(sb.from('profiles').select('id,name').eq('code', code).maybeSingle(), 'Không nối được máy chủ.');
    if (!p) return;
    if (p === true) {
      toast('Không tìm thấy ai có mã này.');
      return;
    }
    await loadFriends();
    const known = friends.find((f) => f.id === p.id);
    if (known?.status === 'friend') toast(`Bạn và ${p.name} đã là bạn bè.`);
    else if (known?.status === 'outgoing') toast(`Đang chờ ${p.name} đồng ý.`);
    else if (known?.status === 'incoming') await acceptFriend(p.id);
    else {
      const ok = await run(sb.from('friendships').insert({ b: p.id }), 'Chưa gửi được lời mời.');
      if (ok) toast(`Đã gửi lời mời tới ${p.name}`);
      await loadFriends();
    }
  }

  async function acceptFriend(id) {
    const ok = await run(
      sb.from('friendships').update({ status: 'accepted' }).eq('a', id).eq('b', user.id),
      'Chưa chấp nhận được.'
    );
    if (ok) toast('Đã thành bạn bè!');
    await loadFriends();
  }

  async function removeFriend(id) {
    await run(
      sb.from('friendships').delete().or(`and(a.eq.${user.id},b.eq.${id}),and(a.eq.${id},b.eq.${user.id})`),
      'Chưa xóa được.'
    );
    await loadFriends();
  }

  function renderFriends() {
    const rank = { incoming: 0, friend: 1, outgoing: 2 };
    const list = [...friends].sort((x, y) => rank[x.status] - rank[y.status]);
    $('friend-list').innerHTML = list.length
      ? list
          .map((f) => {
            const n = unread[f.id];
            const actions = {
              incoming: `<button class="chip solid" data-accept="${f.id}" type="button">Đồng ý</button><button class="chip" data-unfriend="${f.id}" type="button">Từ chối</button>`,
              outgoing: `<button class="chip" data-unfriend="${f.id}" type="button">Hủy mời</button>`,
              friend: n ? `<i class="dot">${n}</i>` : ''
            }[f.status];
            const tag = f.status === 'friend' ? 'button' : 'div';
            return `<${tag} class="friend-row" ${tag === 'button' ? `type="button" data-chat="${f.id}"` : ''}>
              ${avatar(f.name)}<span><b>${esc(f.name)}</b><small>${esc(f.vehicle || 'Chưa có xe')}</small></span>${actions}</${tag}>`;
          })
          .join('')
      : '<p class="empty-msg">Chưa có bạn nào. Quét mã QR của bạn bè để kết bạn nhé.</p>';
    const total = Object.values(unread).reduce((a, b) => a + b, 0) + friends.filter((f) => f.status === 'incoming').length;
    $('chat-badge').textContent = total ? String(Math.min(99, total)) : '';
    $('chat-badge').classList.toggle('hidden', !total);
  }

  // ---------- Chat ----------
  async function openChat(id) {
    const f = friends.find((x) => x.id === id);
    if (!f) return;
    chatWith = f;
    delete unread[id];
    renderFriends();
    $('chat-name').textContent = f.name;
    $('chat-log').innerHTML = '';
    openPage('page-chat');
    await loadChat();
  }

  async function loadChat() {
    const f = chatWith;
    if (!f || !user) return;
    const data = await run(
      sb
        .from('messages')
        .select('id,sender,body,created_at')
        .or(`and(sender.eq.${user.id},recipient.eq.${f.id}),and(sender.eq.${f.id},recipient.eq.${user.id})`)
        .order('id', { ascending: false })
        .limit(100),
      'Không tải được tin nhắn.'
    );
    if (data && chatWith === f) {
      $('chat-log').innerHTML = data.length ? '' : '<p class="empty-msg">Chào nhau một câu đi nào!</p>';
      data.reverse().forEach(addBubble);
    }
  }

  function addBubble(m) {
    const log = $('chat-log');
    if (log.querySelector(`[data-mid="${m.id}"]`)) return;
    log.querySelector('.empty-msg')?.remove();
    const el = document.createElement('div');
    el.className = `bubble${m.sender === user.id ? ' mine' : ''}`;
    el.dataset.mid = m.id;
    const mine = m.sender === user.id;
    const room = parseInvite(m.body);
    const text = room ? `🎙 ${mine ? 'Đã mời vào' : 'Mời bạn vào'} phòng đàm ${room.room}` : m.body;
    el.innerHTML = `${esc(text)}${room && !mine ? '<button class="join" type="button">Vào phòng</button>' : ''}<small>${esc(when(m.created_at))}</small>`;
    el.querySelector('.join')?.addEventListener('click', () => joinRoom(room));
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  // ---------- Intercom invitations ----------
  let inviteRoom = null;
  async function openInvite(room) {
    if (needLogin()) return;
    inviteRoom = room;
    $('invite-room').textContent = `Phòng ${room.room}${room.password ? ' · có mật khẩu, bạn bè không cần gõ' : ' · không mật khẩu'}`;
    $('invite-list').innerHTML = '';
    openPage('page-invite');
    await loadFriends();
    const list = friends.filter((f) => f.status === 'friend');
    $('invite-list').innerHTML = list.length
      ? list
          .map(
            (f) => `<div class="friend-row">${avatar(f.name)}<span><b>${esc(f.name)}</b><small>${esc(f.vehicle || '')}</small></span><button class="chip solid" data-invite="${f.id}" type="button">Mời</button></div>`
          )
          .join('')
      : '<p class="empty-msg">Chưa có bạn nào. Kết bạn bằng mã QR ở tab Cộng đồng nhé.</p>';
  }

  async function sendInvite(btn) {
    btn.disabled = true;
    const ok = await run(
      sb.from('messages').insert({ recipient: btn.dataset.invite, body: inviteText(inviteRoom) }).select('id').single(),
      'Chưa mời được.'
    );
    btn.disabled = !!ok;
    if (ok) btn.textContent = 'Đã mời';
  }

  async function sendMessage(e) {
    e.preventDefault();
    const input = $('chat-input');
    const body = input.value.trim().slice(0, 1000);
    const f = chatWith;
    if (!body || !f) return;
    input.value = '';
    const m = await run(
      sb.from('messages').insert({ recipient: f.id, body }).select('id,sender,body,created_at').single(),
      'Chưa gửi được tin.'
    );
    if (!m) input.value = input.value || body;
    else if (chatWith === f) addBubble(m);
  }

  function listen() {
    const uid = user.id;
    channel = sb
      .channel(`me-${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `recipient=eq.${uid}` }, ({ new: m }) => {
        if (chatWith?.id === m.sender) {
          addBubble(m);
          return;
        }
        unread[m.sender] = (unread[m.sender] || 0) + 1;
        renderFriends();
        const who = friends.find((f) => f.id === m.sender)?.name || 'Bạn bè';
        toast(parseInvite(m.body) ? `${who} mời bạn vào phòng đàm` : `Tin nhắn mới từ ${who}`);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, loadFriends)
      .subscribe();
  }

  // The socket sleeps in background: catch up when the app comes back
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !user) return;
    loadFriends();
    loadChat();
  });

  // ---------- Feed ----------
  const imageUrl = (path) => sb.storage.from('posts').getPublicUrl(path).data.publicUrl;

  async function loadFeed(more = false) {
    if (!user) return;
    const token = ++feedToken;
    let q = sb
      .from('posts')
      .select('id,author,image_path,caption,place,lat,lon,created_at,profile:profiles!posts_author_fkey(name,vehicle,total_km),likes(user_id)')
      .order('id', { ascending: false })
      .limit(PAGE);
    if (feedScope === 'friends') q = q.in('author', [user.id, ...friends.filter((f) => f.status === 'friend').map((f) => f.id)]);
    if (feedPlace) q = q.eq('place', feedPlace);
    if (more && posts.length) q = q.lt('id', posts[posts.length - 1].id);
    const data = await run(q, 'Không tải được bảng tin.');
    if (!data || token !== feedToken) return;
    posts = more ? [...posts, ...data] : data;
    renderFeed(data.length === PAGE);
  }

  function renderFeed(hasMore) {
    $('place-filter').innerHTML = feedPlace
      ? `<button class="chip solid" id="clear-place" type="button">📍 ${esc(feedPlace)} ✕</button>`
      : '';
    $('feed').innerHTML = posts.length
      ? posts
          .map((p) => {
            const liked = p.likes.some((l) => l.user_id === user.id);
            const mine = p.author === user.id;
            const hasMap = typeof p.lat === 'number' && typeof p.lon === 'number';
            return `<article class="post" data-post="${p.id}">
              <header>${avatar(p.profile.name)}<span><b>${esc(p.profile.name)}</b> ${badgeHtml(levelOf(Number(p.profile.total_km)).cur)}<small>${esc(when(p.created_at))}</small></span></header>
              <img src="${esc(imageUrl(p.image_path))}" alt="${esc(p.caption || `Ảnh của ${p.profile.name}`)}" loading="lazy" />
              <div class="post-body">
                ${p.place ? `<button class="place" data-place="${esc(p.place)}" type="button">📍 ${esc(p.place)}</button>` : ''}
                ${hasMap ? `<a class="place" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}" target="_blank" rel="noopener noreferrer">Chỉ đường</a>` : ''}
                ${p.caption ? `<p>${esc(p.caption)}</p>` : ''}
                <div class="post-actions">
                  <button class="${liked ? 'liked' : ''}" data-like type="button" aria-pressed="${liked}"><svg class="ico" aria-hidden="true"><use href="#i-heart"/></svg>${p.likes.length || ''}<span class="sr">Thích</span></button>
                  ${mine ? '<button data-delete type="button">Xóa</button>' : '<button data-report type="button">Báo cáo</button>'}
                </div>
              </div></article>`;
          })
          .join('') + (hasMore ? '<button id="feed-more" class="chip" type="button">Xem thêm</button>' : '')
      : `<p class="card empty-msg">${feedScope === 'friends' ? 'Bạn bè chưa đăng ảnh nào.' : 'Chưa có ảnh nào. Đăng tấm đầu tiên đi!'}</p>`;
  }

  async function onFeedClick(e) {
    if (e.target.closest('#feed-more')) {
      loadFeed(true);
      return;
    }
    const place = e.target.closest('[data-place]');
    if (place) {
      feedPlace = place.dataset.place;
      loadFeed();
      window.scrollTo(0, 0);
      return;
    }
    const id = Number(e.target.closest('[data-post]')?.dataset.post);
    const post = posts.find((p) => p.id === id);
    if (!post) return;
    if (e.target.closest('[data-like]')) {
      const liked = post.likes.some((l) => l.user_id === user.id);
      const ok = await run(
        liked
          ? sb.from('likes').delete().eq('post_id', id).eq('user_id', user.id)
          : sb.from('likes').insert({ post_id: id }),
        'Chưa thích được.'
      );
      if (!ok) return;
      post.likes = post.likes.filter((l) => l.user_id !== user.id);
      if (!liked) post.likes.push({ user_id: user.id });
      renderFeed(!!$('feed-more'));
    } else if (e.target.closest('[data-delete]')) {
      if (!window.confirm('Xóa bài này?')) return;
      if (!(await run(sb.from('posts').delete().eq('id', id), 'Chưa xóa được.'))) return;
      sb.storage.from('posts').remove([post.image_path]);
      posts = posts.filter((p) => p !== post);
      renderFeed(!!$('feed-more'));
    } else if (e.target.closest('[data-report]')) {
      if (!window.confirm('Báo cáo bài này là không phù hợp?')) return;
      const { error } = await sb.from('reports').insert({ post_id: id });
      toast(error && error.code !== '23505' ? 'Chưa gửi được báo cáo.' : 'Đã gửi báo cáo, cảm ơn bạn.');
    }
  }

  function resetCompose() {
    photo = null;
    attachCoords = null;
    $('compose-form').reset();
    $('compose-preview').classList.add('hidden');
    $('compose-pick-label').classList.remove('hidden');
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = '';
  }

  async function pickPhoto(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      photo = await compressPhoto(file);
    } catch {
      toast('Không đọc được ảnh này.');
      return;
    }
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(photo);
    $('compose-preview').src = photoUrl;
    $('compose-preview').classList.remove('hidden');
    $('compose-pick-label').classList.add('hidden');
  }

  async function submitPost(e) {
    e.preventDefault();
    if (!photo) {
      toast('Chọn một tấm ảnh trước nhé.');
      return;
    }
    const btn = $('compose-submit');
    btn.disabled = true;
    const path = `${user.id}/${Date.now()}.jpg`;
    const up = await run(sb.storage.from('posts').upload(path, photo, { contentType: 'image/jpeg' }), 'Chưa tải được ảnh lên.');
    const ok =
      up &&
      (await run(
        sb.from('posts').insert({
          image_path: path,
          caption: $('compose-caption').value.trim(),
          place: $('compose-place').value.trim().replace(/\s+/g, ' '),
          lat: attachCoords?.lat ?? null,
          lon: attachCoords?.lon ?? null
        }),
        'Chưa đăng được bài.'
      ));
    btn.disabled = false;
    if (!ok) return;
    closePage();
    resetCompose();
    toast('Đã đăng!');
    feedPlace = '';
    loadFeed();
  }

  // ---------- ODO ranking ----------
  async function loadOdoRank() {
    if (!user) return null;
    const { data } = await sb.from('profiles').select('id,name,total_km').gt('total_km', 0).order('total_km', { ascending: false }).limit(20);
    return (data || []).map((p) => ({ name: p.name, km: Number(p.total_km), me: p.id === user?.id }));
  }

  // ---------- QR ----------
  function renderQr() {
    if (!me) return;
    const { cur } = levelOf(Number(me.total_km));
    $('qr-card').innerHTML = `
      ${avatar(me.name)}
      <h3>${esc(me.name)}</h3>
      <p>${badgeHtml(cur)} ${esc(me.vehicle)}</p>
      <div class="qr-box">${friendQrSvg(me.code)}</div>
      <p class="qr-code num">${esc(me.code)}</p>
      <p class="hint">Đưa mã này cho bạn bè quét để kết bạn</p>`;
  }

  function showQrTab(tab) {
    $('qr-tab-mine').classList.toggle('active', tab === 'mine');
    $('qr-tab-scan').classList.toggle('active', tab === 'scan');
    $('qr-card').classList.toggle('hidden', tab !== 'mine');
    $('qr-scan').classList.toggle('hidden', tab !== 'scan');
    if (tab === 'scan') beginScan();
    else endScan();
  }

  function onScanned(text) {
    const code = parseFriendCode(text);
    if (!code) return false;
    endScan();
    showQrTab('mine');
    addFriend(code);
    return true;
  }

  async function beginScan() {
    endScan();
    const token = ++scanToken;
    try {
      const stop = await startScanner($('qr-video'), onScanned);
      if (token !== scanToken) stop();
      else stopScan = stop;
    } catch {
      if (token === scanToken) toast('Không mở được camera. Hãy cấp quyền hoặc chọn ảnh QR.');
    }
  }

  function endScan() {
    scanToken += 1;
    stopScan?.();
    stopScan = null;
  }

  function openQr(tab) {
    if (needLogin()) return;
    renderQr();
    openPage('page-qr');
    showQrTab(tab);
  }

  // ---------- Rendering & wiring ----------
  function renderAll() {
    document.body.classList.toggle('logged-in', !!user);
    $('account-label').textContent = user ? user.email || me?.name || 'Đã đăng nhập' : 'Đăng nhập / Đăng ký';
    $('row-logout').classList.toggle('hidden', !user);
    if (!user) $('feed').innerHTML = '';
    renderFriends();
    renderQr();
  }

  function openAccount() {
    if (user) toast(`Đang đăng nhập: ${user.email || me?.name || ''}`);
    else needLogin();
  }

  ['feed-login', 'row-account', 'set-account'].forEach((id) => $(id).addEventListener('click', openAccount));
  $('row-logout').addEventListener('click', signOut);
  $('auth-form').addEventListener('submit', submitAuth);
  $('auth-social').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-provider]');
    if (btn && sb) loginWith(btn.dataset.provider);
  });
  $('auth-switch').addEventListener('click', () => {
    $('auth-msg').textContent = '';
    setAuthMode(authMode === 'in' ? 'up' : 'in');
  });
  ['btn-qr', 'row-qr'].forEach((id) => $(id).addEventListener('click', () => openQr('mine')));
  ['btn-scan', 'friends-scan'].forEach((id) => $(id).addEventListener('click', () => openQr('scan')));
  $('qr-tab-mine').addEventListener('click', () => showQrTab('mine'));
  $('qr-tab-scan').addEventListener('click', () => showQrTab('scan'));
  $('qr-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const text = await scanImageFile(file).catch(() => '');
    if (!onScanned(text)) toast('Không thấy mã EVband trong ảnh này.');
  });
  $('qr-manual').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!onScanned($('qr-input').value)) toast('Mã gồm 10 chữ và số.');
    else $('qr-input').value = '';
  });
  ['btn-chat', 'row-friends'].forEach((id) =>
    $(id).addEventListener('click', () => {
      if (needLogin()) return;
      openPage('page-friends');
      loadFriends();
    })
  );
  $('friend-list').addEventListener('click', (e) => {
    const t = e.target.closest('[data-accept],[data-unfriend],[data-chat]');
    if (!t) return;
    if (t.dataset.accept) acceptFriend(t.dataset.accept);
    else if (t.dataset.unfriend) removeFriend(t.dataset.unfriend);
    else openChat(t.dataset.chat);
  });
  $('chat-form').addEventListener('submit', sendMessage);
  $('invite-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-invite]');
    if (btn) sendInvite(btn);
  });
  $('chat-unfriend').addEventListener('click', () => {
    const f = chatWith;
    if (!f || !isFriend(f.id) || !window.confirm(`Hủy kết bạn với ${f.name}?`)) return;
    closePage();
    removeFriend(f.id);
  });
  $('btn-post').addEventListener('click', () => {
    if (needLogin()) return;
    resetCompose();
    openPage('page-compose');
  });
  $('compose-photo').addEventListener('change', pickPhoto);
  $('compose-form').addEventListener('submit', submitPost);
  $('compose-gps').addEventListener('change', async (e) => {
    attachCoords = null;
    if (!e.target.checked) return;
    const pos = await getLastPosition();
    if (!e.target.checked) return;
    if (pos) attachCoords = pos;
    else {
      e.target.checked = false;
      toast('Chưa lấy được vị trí.');
    }
  });
  $('feed').addEventListener('click', onFeedClick);
  $('place-filter').addEventListener('click', () => {
    feedPlace = '';
    loadFeed();
  });
  document.querySelectorAll('[data-feed]').forEach((btn) =>
    btn.addEventListener('click', () => {
      feedScope = btn.dataset.feed;
      document.querySelectorAll('[data-feed]').forEach((b) => b.classList.toggle('active', b === btn));
      loadFeed();
    })
  );
  setAuthMode('in');
  renderAll();

  if (sb) {
    // Never await Supabase calls inside this callback: it holds the auth lock
    sb.auth.onAuthStateChange((_event, session) => setTimeout(() => setSession(session), 0));
    if (Capacitor.isNativePlatform()) {
      App.addListener('appUrlOpen', ({ url: link }) => onAppUrl(link));
      // The app may have been closed while the user was in the browser
      App.getLaunchUrl().then((r) => onAppUrl(r?.url));
    }
  }

  return {
    syncProfile,
    openInvite,
    loadOdoRank,
    isLoggedIn: () => !!user,
    /** Called whenever full-screen pages open or close. */
    onPages(stack) {
      if (!stack.includes('page-qr')) endScan();
      if (!stack.includes('page-chat')) chatWith = null;
    },
    onFeedShown: () => loadFeed()
  };
}
