import { Capacitor, registerPlugin } from '@capacitor/core';

const FileSaver = registerPlugin('FileSaver');

/** Escape text before it is placed inside an HTML template string. */
export function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

/** Only allow http(s) links that came from user / imported data. */
export function safeUrl(value) {
  try {
    const u = new URL(String(value || ''));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

let toastTimer = null;
export function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function toBase64(blob) {
  return new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result).split(',')[1]);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Hand a generated file to the user: gallery or share sheet on phones, else download. */
export async function deliverFile(blob, fileName, title) {
  if (Capacitor.isNativePlatform()) {
    try {
      const { place } = await FileSaver.save({ name: fileName, type: blob.type, data: await toBase64(blob) });
      if (place === 'gallery') toast('Đã lưu vào Thư viện ảnh, album EVband.');
      else if (place === 'downloads') toast('Đã lưu vào thư mục Tải về > EVband.');
    } catch {
      toast('Chưa lưu được, kiểm tra bộ nhớ máy rồi thử lại nhé.');
    }
    return;
  }
  const file = new File([blob], fileName, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
