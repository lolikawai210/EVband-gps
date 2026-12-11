import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { esc, toast } from './ui.js';
import { levelOf, badgeHtml } from './levels.js';
import { inviteText, parseInvite } from './roomCrypto.js';
import { friendQrSvg, parseFriendCode, startScanner, scanImageFile, compressPhoto, compressAvatar } from './qr.js';

const $ = (id) => document.getElementById(id);
const PAGE = 20;
// Supabase accounts need an email. A username becomes an address on the reserved
// ".invalid" domain, which can never belong to anyone or receive mail.
const USER_DOMAIN = '@user.evband.invalid';
const USERNAME = /^[a-z0-9_]{3,20}$/;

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
  const sb = url && key ? createClient(url, key) : null;

  let user = null;
  let me = null; // my profiles row
  let stats = null; // my real records, hidden ones included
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
  let audience = 'public';
  let authMode = 'in';

  const isFriend = (id) => friends.some((f) => f.id === id && f.status === 'friend');
  const avatarUrl = (path) => sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  const avatarImg = (path) => (path ? `<img src="${esc(avatarUrl(path))}" alt="" />` : '');
  const avatar = (name, path) =>
    `<div class="avatar sm" aria-hidden="true">${esc((name || 'R')[0].toUpperCase())}${avatarImg(path)}</div>`;
  // The server may not have run supabase/nang-cap-2.sql yet
  const upgraded = () => !!me && 'avatar_path' in me;
  // ... nor supabase/nang-cap-3.sql
  const hasStats = () => !!me && 'show_odo' in me;
  const bucketOf = (audience) => (audience === 'friends' ? 'posts-private' : 'posts');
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
    stats = null;
    shownUser = '';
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

  /** Push name, bike and records so friends and the ranking see them. */
  async function syncProfile() {
    if (!sb || !user || !me) return;
    const uid = user.id;
    const p = getProfile();
    const patch = { name: (p.name || 'Rider').slice(0, 18), vehicle: (p.vehicle || '').slice(0, 20) };
    if (!hasStats()) {
      // A fresh install starts at 0 km locally: never lower the saved total
      patch.total_km = Math.max(Number(me.total_km) || 0, Number(p.totalKm.toFixed(1)));
    } else {
      // Without the saved numbers we could overwrite them with smaller ones
      if (!stats) await loadStats();
      if (user?.id !== uid || !me) return;
      if (stats) {
        const best = {
          total_km: Math.max(stats.total_km, Number(me.total_km) || 0, Number(p.totalKm.toFixed(1))),
          best_km: Math.max(stats.best_km, p.bestKm),
          best_kmh: Math.max(stats.best_kmh, p.bestKmh)
        };
        if (Object.keys(best).some((k) => best[k] !== stats[k])) {
          const { error } = await sb.from('rider_stats').upsert({ id: uid, ...best });
          if (error || user?.id !== uid || !me) return;
          stats = best;
        }
        Object.assign(patch, publicStats(me));
      }
    }
    if (Object.keys(patch).every((k) => (typeof patch[k] === 'number' ? patch[k] === Number(me[k]) : patch[k] === me[k]))) return;
    const { error } = await sb.from('profiles').update(patch).eq('id', uid);
    if (!error && user?.id === uid && me) Object.assign(me, patch);
    renderQr();
  }

  async function loadStats() {
    const uid = user.id;
    const { data, error } = await sb.from('rider_stats').select('total_km,best_km,best_kmh').eq('id', uid).maybeSingle();
    if (error || user?.id !== uid) return;
    stats = { total_km: Number(data?.total_km) || 0, best_km: Number(data?.best_km) || 0, best_kmh: Number(data?.best_kmh) || 0 };
  }

  /** What others may see; the server enforces the same rule. */
  const publicStats = (show) => ({
    total_km: show.show_odo ? stats.total_km : 0,
    best_km: show.show_trip ? stats.best_km : 0,
    best_kmh: show.show_speed ? stats.best_kmh : 0
  });

  const AUTH_ERRORS = [
    [/email address .* invalid|validate email/i, 'Máy chủ không nhận tên hoặc email này, bạn thử dùng Gmail nhé.'],
    [/invalid login/i, 'Sai mật khẩu, hoặc chưa có tài khoản này. Nếu đã đăng ký bằng Gmail thì gõ đủ địa chỉ Gmail (tên hiển thị không dùng để đăng nhập được). Chưa có tài khoản thì bấm Đăng ký ở dưới.'],
    [/not confirmed/i, 'Bạn cần bấm link xác nhận trong email trước.'],
    [/already registered/i, 'Tên hoặc email này đã có người dùng.'],
    [/password/i, 'Mật khẩu cần ít nhất 6 ký tự.'],
    [/rate limit|too many/i, 'Thử quá nhiều lần, chờ ít phút nhé.'],
    [/fetch|network/i, 'Không nối được máy chủ, kiểm tra mạng.']
  ];

  async function submitAuth(e) {
    e.preventDefault();
    if (!sb) return;
    const login = $('auth-email').value.trim().toLowerCase();
    const isEmail = login.includes('@');
    if (!isEmail && !USERNAME.test(login)) {
      $('auth-msg').textContent = 'Tên đăng nhập gồm 3-20 chữ không dấu, số hoặc dấu _';
      return;
    }
    const email = isEmail ? login : login + USER_DOMAIN;
    const password = $('auth-pass').value;
    const btn = $('auth-submit');
    btn.disabled = true;
    if (authMode === 'up' && !isEmail && (await emailConfirmRequired())) {
      btn.disabled = false;
      $('auth-msg').textContent = 'Máy chủ đang bắt xác nhận email nên chưa đăng ký bằng tên được. Bạn dùng Gmail nhé.';
      return;
    }
    const nick = getProfile().name;
    const name = nick === 'Rider' && !isEmail ? login.slice(0, 18) : nick;
    const { data, error } =
      authMode === 'in'
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password, options: { data: { name } } });
    btn.disabled = false;
    if (error) {
      const known = AUTH_ERRORS.find(([re]) => re.test(error.message));
      $('auth-msg').textContent = known ? known[1] : `Lỗi: ${error.message}`;
      return;
    }
    localStorage.setItem('evband_last_login', login);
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

  /** While Supabase confirms emails, a username account could never be activated. */
  async function emailConfirmRequired() {
    try {
      const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
      return (await res.json()).mailer_autoconfirm === false;
    } catch {
      return false; // offline: signing up reports the network problem itself
    }
  }

  // ---------- Forgotten password: code sent by email ----------
  let resetEmail = '';
  let resetVerified = false; // the code was accepted; only the new password is missing
  let resetTimer = null;

  function openReset() {
    if (!sb) return;
    const login = $('auth-email').value.trim().toLowerCase();
    $('reset-email').value = login.includes('@') ? login : '';
    $('reset-msg').textContent =
      login && !login.includes('@') ? 'Tài khoản đăng ký bằng tên không nhận được email. Chỉ tài khoản Gmail lấy lại được.' : '';
    $('reset-form').classList.add('hidden');
    resetVerified = false;
    openPage('page-reset');
  }

  async function sendResetCode(e) {
    e.preventDefault();
    const email = $('reset-email').value.trim().toLowerCase();
    if (email.endsWith(USER_DOMAIN)) return;
    const btn = $('reset-send');
    btn.disabled = true;
    const { error } = await sb.auth.resetPasswordForEmail(email);
    if (error) {
      btn.disabled = false;
      $('reset-msg').textContent = /rate|seconds|too many/i.test(error.message)
        ? 'Máy chủ vừa gửi nhiều email quá, chờ một lúc rồi thử lại nhé.'
        : /fetch|network/i.test(error.message)
          ? 'Không nối được máy chủ, kiểm tra mạng.'
          : 'Máy chủ chưa gửi được email tới địa chỉ này.';
      return;
    }
    resetEmail = email;
    resetVerified = false;
    // The server never says whether the account exists, and neither do we
    $('reset-msg').textContent = `Nếu ${email} có tài khoản, mã đã được gửi. Xem cả mục Spam nhé.`;
    $('reset-form').classList.remove('hidden');
    $('reset-code').value = '';
    let left = 60;
    clearInterval(resetTimer);
    resetTimer = setInterval(() => {
      left -= 1;
      btn.disabled = left > 0;
      btn.textContent = left > 0 ? `Gửi lại sau ${left}s` : 'Gửi lại mã';
      if (left <= 0) clearInterval(resetTimer);
    }, 1000);
  }

  async function saveNewPassword(e) {
    e.preventDefault();
    const btn = $('reset-save');
    const fail = (text) => {
      btn.disabled = false;
      $('reset-msg').textContent = text;
    };
    btn.disabled = true;
    if (!resetVerified) {
      const token = $('reset-code').value.replace(/\s/g, '');
      const { error } = await sb.auth.verifyOtp({ email: resetEmail, token, type: 'recovery' });
      if (error) {
        fail(/fetch|network/i.test(error.message) ? 'Không nối được máy chủ, kiểm tra mạng.' : 'Mã sai hoặc đã hết hạn, bấm Gửi lại mã nhé.');
        return;
      }
      resetVerified = true; // codes work once: a retry must not send it again
    }
    const { error } = await sb.auth.updateUser({ password: $('reset-pass').value });
    if (error) {
      fail(/different|same/i.test(error.message) ? 'Mật khẩu mới phải khác mật khẩu cũ.' : 'Chưa đổi được mật khẩu, thử mật khẩu dài hơn nhé.');
      return;
    }
    // Whoever knew the old password is out
    sb.auth.signOut({ scope: 'others' });
    btn.disabled = false;
    resetVerified = false;
    localStorage.setItem('evband_last_login', resetEmail);
    $('reset-pass').value = '';
    closePage(); // this page
    closePage(); // the login page under it
    toast('Đã đổi mật khẩu và đăng nhập');
  }

  const accountName = () => (user?.email || '').replace(USER_DOMAIN, '');

  function setAuthMode(mode) {
    authMode = mode;
    $('auth-title').textContent = mode === 'in' ? 'Đăng nhập' : 'Tạo tài khoản';
    $('auth-submit').textContent = mode === 'in' ? 'Đăng nhập' : 'Đăng ký';
    $('auth-switch').textContent = mode === 'in' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập';
    $('auth-pass').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  }

  function showPassword(on) {
    $('auth-pass').type = on ? 'text' : 'password';
    $('auth-show').textContent = on ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
  }

  /** Open the login page and report whether the caller may go on. */
  function needLogin() {
    if (user) return false;
    $('auth-msg').textContent = sb ? '' : 'Máy chủ cộng đồng chưa được bật trong bản app này.';
    $('auth-submit').disabled = !sb;
    $('auth-email').value ||= localStorage.getItem('evband_last_login') || '';
    showPassword(false);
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
    const cols = `id,name,vehicle,total_km${upgraded() ? ',avatar_path' : ''}`;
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
              ${avatar(f.name, f.avatar_path)}<span><b>${esc(f.name)}</b><small>${esc(f.vehicle || 'Chưa có xe')}</small></span>${actions}</${tag}>`;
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
            (f) => `<div class="friend-row">${avatar(f.name, f.avatar_path)}<span><b>${esc(f.name)}</b><small>${esc(f.vehicle || '')}</small></span><button class="chip solid" data-invite="${f.id}" type="button">Mời</button></div>`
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

  /** Friends-only photos open through links that expire after an hour. */
  async function signPrivate(list) {
    const locked = list.filter((p) => p.audience === 'friends');
    if (!locked.length) return;
    const { data: signed } = await sb.storage.from('posts-private').createSignedUrls(locked.map((p) => p.image_path), 3600);
    locked.forEach((p) => {
      p.url = signed?.find((x) => x.path === p.image_path)?.signedUrl || '';
    });
  }

  async function loadFeed(more = false) {
    if (!user) return;
    const token = ++feedToken;
    let q = sb
      .from('posts')
      .select(
        `id,author,image_path,caption,place,lat,lon,created_at,${upgraded() ? 'audience,' : ''}profile:profiles!posts_author_fkey(name,vehicle,total_km${upgraded() ? ',avatar_path' : ''}),likes(user_id)`
      )
      .order('id', { ascending: false })
      .limit(PAGE);
    if (feedScope === 'friends') q = q.in('author', [user.id, ...friends.filter((f) => f.status === 'friend').map((f) => f.id)]);
    if (feedPlace) q = q.eq('place', feedPlace);
    if (more && posts.length) q = q.lt('id', posts[posts.length - 1].id);
    const data = await run(q, 'Không tải được bảng tin.');
    if (!data || token !== feedToken) return;
    await signPrivate(data);
    if (token !== feedToken) return;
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
              <header><button class="who" data-user="${p.author}" type="button">${avatar(p.profile.name, p.profile.avatar_path)}<span><b>${esc(p.profile.name)}</b> ${medal(p.profile.total_km)}<small>${esc(when(p.created_at))} · ${p.audience === 'friends' ? '👥 Bạn bè' : '🌐 Mọi người'}</small></span></button></header>
              <img src="${esc(p.url ?? imageUrl(p.image_path))}" alt="${esc(p.caption || `Ảnh của ${p.profile.name}`)}" loading="lazy" />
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
    const who = e.target.closest('[data-user]');
    if (who) {
      openProfile(who.dataset.user);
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
      sb.storage.from(bucketOf(post.audience)).remove([post.image_path]);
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
    setAudience('public');
    $('compose-preview').classList.add('hidden');
    $('compose-pick-label').classList.remove('hidden');
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = '';
  }

  function setAudience(value) {
    audience = value;
    document.querySelectorAll('[data-audience]').forEach((b) => b.classList.toggle('active', b.dataset.audience === value));
    $('compose-hint').textContent =
      value === 'friends' ? 'Chỉ bạn bè của bạn xem được.' : 'Mọi người dùng EVband đã đăng nhập đều xem được.';
  }

  // ---------- Profile picture ----------
  function renderAvatar() {
    const btn = $('btn-qr');
    btn.querySelector('img')?.remove();
    if (me?.avatar_path) btn.insertAdjacentHTML('beforeend', avatarImg(me.avatar_path));
  }

  async function pickAvatar(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !user || !me) return;
    const uid = user.id;
    let blob;
    try {
      blob = await compressAvatar(file);
    } catch {
      toast('Không đọc được ảnh này.');
      return;
    }
    toast('Đang tải ảnh lên...');
    const path = `${uid}/${crypto.randomUUID()}.jpg`;
    const up = await run(sb.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg' }), 'Chưa tải được ảnh lên.');
    if (!up) return;
    const ok = await run(sb.from('profiles').update({ avatar_path: path }).eq('id', uid), 'Chưa đổi được ảnh đại diện.');
    if (!ok || user?.id !== uid) return;
    if (me.avatar_path) sb.storage.from('avatars').remove([me.avatar_path]);
    me.avatar_path = path;
    renderAvatar();
    renderQr();
    toast('Đã đổi ảnh đại diện');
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
    if (audience === 'friends' && !upgraded()) {
      toast('Máy chủ chưa nâng cấp nên chưa đăng riêng cho bạn bè được.');
      return;
    }
    const btn = $('compose-submit');
    btn.disabled = true;
    const who = audience;
    const path = `${user.id}/${crypto.randomUUID()}.jpg`;
    const up = await run(sb.storage.from(bucketOf(who)).upload(path, photo, { contentType: 'image/jpeg' }), 'Chưa tải được ảnh lên.');
    const ok =
      up &&
      (await run(
        sb.from('posts').insert({
          image_path: path,
          caption: $('compose-caption').value.trim(),
          place: $('compose-place').value.trim().replace(/\s+/g, ' '),
          lat: attachCoords?.lat ?? null,
          lon: attachCoords?.lon ?? null,
          ...(who === 'friends' ? { audience: who } : {})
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
  /** Top riders for a record, or null when only this phone's own trips can be shown. */
  async function loadRank(column) {
    if (!user || !hasStats()) return null;
    const { data, error } = await sb
      .from('profiles')
      .select('id,name,avatar_path,total_km,best_km,best_kmh')
      .gt(column, 0)
      .order(column, { ascending: false })
      .limit(20);
    return error ? null : data;
  }

  // ---------- Personal page ----------
  const medal = (km) => (Number(km) > 0 ? badgeHtml(levelOf(Number(km)).cur) : '');
  let shownUser = '';
  let userToken = 0;

  async function openProfile(id) {
    if (needLogin()) return;
    if (shownUser !== id) $('user-body').innerHTML = '<p class="empty-msg">Đang tải...</p>';
    shownUser = id;
    openPage('page-user');
    const token = ++userToken;
    const cols = `id,name,vehicle,total_km${upgraded() ? ',avatar_path' : ''}${hasStats() ? ',best_km,best_kmh,show_odo,show_trip,show_speed' : ''}`;
    const [p, list] = await Promise.all([
      run(sb.from('profiles').select(cols).eq('id', id).maybeSingle(), 'Không tải được trang cá nhân.'),
      run(
        sb
          .from('posts')
          .select(`id,image_path,caption${upgraded() ? ',audience' : ''}`)
          .eq('author', id)
          .order('id', { ascending: false })
          .limit(30),
        'Không tải được ảnh.'
      )
    ]);
    if (token !== userToken || !user) return;
    if (!p || p === true) {
      $('user-body').innerHTML = '<p class="empty-msg">Không xem được trang này.</p>';
      shownUser = '';
      return;
    }
    const photos = Array.isArray(list) ? list : [];
    await signPrivate(photos);
    if (token === userToken && user) renderProfile(p, photos);
  }

  function renderProfile(p, photos) {
    const mine = p.id === user.id;
    const own = mine && hasStats() && stats;
    const real = own ? stats : p;
    const { cur } = levelOf(Number(real.total_km));
    const friend = friends.find((f) => f.id === p.id);
    const action = mine
      ? ''
      : !friend
        ? '<button class="chip solid" data-add type="button">Kết bạn</button>'
        : {
            friend: '<button class="chip solid" data-msg type="button">Nhắn tin</button>',
            incoming: '<button class="chip solid" data-yes type="button">Đồng ý kết bạn</button>',
            outgoing: '<button class="chip" type="button" disabled>Đã gửi lời mời</button>'
          }[friend.status];
    const box = (label, show, value, unit) =>
      `<div><span>${label}</span><strong class="num">${
        show || own ? `${Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}<small>${unit}</small>` : '<em>Đã ẩn</em>'
      }</strong>${own && !show ? '<small class="tag">Đang ẩn</small>' : ''}</div>`;
    const odoOn = p.show_odo ?? true;
    const toggle = (key, label) =>
      `<label class="set-row"><span>${label}</span><input class="switch" data-show="${key}" type="checkbox"${p[key] ? ' checked' : ''} /></label>`;
    $('user-title').textContent = mine ? 'Trang cá nhân của tôi' : 'Trang cá nhân';
    $('user-body').innerHTML = `
      <div class="user-hero">
        ${avatar(p.name, p.avatar_path)}
        <h3>${esc(p.name)}</h3>
        ${odoOn || own ? `<p>${badgeHtml(cur)} ${esc(cur.name)}</p>` : '<p>Danh hiệu đã ẩn</p>'}
        <p class="dim">${esc(p.vehicle || 'Chưa có xe')}</p>
        ${action}
      </div>
      <div class="user-stats">
        ${box('ODO', odoOn, real.total_km, 'km')}
        ${hasStats() ? box('Tốc độ tối đa', p.show_speed, real.best_kmh, 'km/h') + box('Chuyến xa nhất', p.show_trip, real.best_km, 'km') : ''}
      </div>
      ${
        own
          ? `<div class="card user-show"><h4>Mọi người thấy gì ở bạn?</h4>
              ${toggle('show_odo', 'ODO và danh hiệu')}${toggle('show_speed', 'Tốc độ tối đa')}${toggle('show_trip', 'Chuyến xa nhất')}
              <p class="hint">Tắt mục nào thì người khác, kể cả bạn bè, không thấy mục đó. Tắt tốc độ hoặc chuyến xa nhất thì bạn cũng không lên bảng xếp hạng đó.</p></div>`
          : ''
      }
      <h4 class="user-h">Ảnh đã đăng</h4>
      ${
        photos.length
          ? `<div class="user-photos">${photos.map((x) => `<img src="${esc(x.url ?? imageUrl(x.image_path))}" alt="${esc(x.caption || 'Ảnh đã đăng')}" loading="lazy" />`).join('')}</div>`
          : '<p class="empty-msg">Chưa có ảnh nào bạn xem được.</p>'
      }`;
  }

  async function setShow(input) {
    const key = input.dataset.show;
    const want = input.checked;
    if (!user || !me || !stats) return;
    const uid = user.id;
    const next = { ...me, [key]: want };
    const patch = { [key]: want, ...publicStats(next) };
    input.disabled = true;
    const ok = await run(sb.from('profiles').update(patch).eq('id', uid), 'Chưa đổi được, thử lại nhé.');
    if (user?.id !== uid) return;
    if (ok) {
      Object.assign(me, patch);
      renderQr();
      toast(want ? 'Đã hiện với mọi người' : 'Đã ẩn với mọi người');
    }
    if (shownUser === uid) openProfile(uid); // show the real state again
  }

  async function onProfileClick(e) {
    const id = shownUser;
    if (e.target.closest('[data-msg]')) {
      openChat(id);
      return;
    }
    const btn = e.target.closest('[data-add],[data-yes]');
    if (!btn) return;
    btn.disabled = true;
    if ('yes' in btn.dataset) await acceptFriend(id);
    else {
      const ok = await run(sb.from('friendships').insert({ b: id }), 'Chưa gửi được lời mời.');
      if (ok) toast('Đã gửi lời mời kết bạn');
      await loadFriends();
    }
    if (shownUser === id) openProfile(id);
  }

  // ---------- QR ----------
  function renderQr() {
    if (!me) return;
    const { cur } = levelOf(Number((stats || me).total_km));
    $('qr-card').innerHTML = `
      ${avatar(me.name, me.avatar_path)}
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
    $('account-label').textContent = user ? accountName() : 'Đăng nhập / Đăng ký';
    $('row-logout').classList.toggle('hidden', !user);
    if (!user) $('feed').innerHTML = '';
    renderAvatar();
    renderFriends();
    renderQr();
  }

  function openAccount() {
    if (user) toast(`Đang đăng nhập: ${accountName()}`);
    else needLogin();
  }

  ['feed-login', 'row-account', 'set-account'].forEach((id) => $(id).addEventListener('click', openAccount));
  $('row-logout').addEventListener('click', signOut);
  $('auth-form').addEventListener('submit', submitAuth);
  $('auth-forgot').addEventListener('click', openReset);
  $('reset-send-form').addEventListener('submit', sendResetCode);
  $('reset-form').addEventListener('submit', saveNewPassword);
  $('auth-show').addEventListener('click', () => showPassword($('auth-pass').type === 'password'));
  $('auth-switch').addEventListener('click', () => {
    $('auth-msg').textContent = '';
    setAuthMode(authMode === 'in' ? 'up' : 'in');
  });
  $('row-user').addEventListener('click', () => {
    if (!needLogin()) openProfile(user.id);
  });
  $('user-body').addEventListener('click', onProfileClick);
  $('user-body').addEventListener('change', (e) => {
    if (e.target.dataset.show) setShow(e.target);
  });
  $('rank-list').addEventListener('click', (e) => {
    const row = e.target.closest('[data-user]');
    if (row) openProfile(row.dataset.user);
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
  document.querySelectorAll('[data-audience]').forEach((b) => b.addEventListener('click', () => setAudience(b.dataset.audience)));
  $('row-avatar').addEventListener('click', () => {
    if (needLogin()) return;
    if (!upgraded()) toast('Máy chủ chưa nâng cấp nên chưa đặt ảnh đại diện được.');
    else $('avatar-file').click();
  });
  $('avatar-file').addEventListener('change', pickAvatar);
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
  }

  return {
    syncProfile,
    openInvite,
    loadRank,
    avatar,
    isLoggedIn: () => !!user,
    myId: () => user?.id,
    /** Called whenever full-screen pages open or close. */
    onPages(stack) {
      if (!stack.includes('page-qr')) endScan();
      if (!stack.includes('page-chat')) chatWith = null;
    },
    onFeedShown: () => loadFeed()
  };
}
