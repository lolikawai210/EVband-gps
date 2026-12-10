// A room password is never sent anywhere: both the meeting point on the public
// relay and the encryption key are derived from it, so a wrong password simply
// leads to an empty room and eavesdroppers on the relay only see noise.

const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** @returns {{ topic: string, seal(text): Promise<string>, open(text): Promise<string> }} */
export async function createRoomCipher(room, password) {
  if (!globalThis.crypto?.subtle) throw new Error('Máy này không hỗ trợ phòng có mật khẩu');
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`evband-room:${room}`), iterations: 150000 },
      base,
      512
    )
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const topic = Array.from(bits.slice(32, 48), (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    topic,
    async seal(text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)));
      const out = new Uint8Array(12 + data.length);
      out.set(iv);
      out.set(data, 12);
      return toB64(out);
    },
    async open(text) {
      const raw = fromB64(text);
      return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12)));
    }
  };
}

// No 0/O/1/I: these get read out loud between riders
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(length) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => ALPHABET[b % 32]).join('');
}

const INVITE = 'evband:room:';
export function inviteText({ room, password }) {
  return `${INVITE}${room}:${encodeURIComponent(password)}`;
}

/** Room out of a chat message, or null for an ordinary message. */
export function parseInvite(body) {
  const m = /^evband:room:([A-Z0-9_-]{1,16}):([^\s:]{0,200})$/.exec(String(body || ''));
  if (!m) return null;
  try {
    const password = decodeURIComponent(m[2]);
    return password.length <= 32 ? { room: m[1], password } : null;
  } catch {
    return null;
  }
}
