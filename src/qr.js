import qrcode from 'qrcode-generator';

const PREFIX = 'evband:friend:';

export function friendQrSvg(code) {
  const qr = qrcode(0, 'M');
  qr.addData(PREFIX + code);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 0 });
}

/** Friend code out of scanned or typed text, or '' when it is something else. */
export function parseFriendCode(text) {
  const t = String(text || '').trim();
  const code = t.toLowerCase().startsWith(PREFIX) ? t.slice(PREFIX.length) : t;
  return /^[A-Z0-9]{10}$/.test(code.toUpperCase()) ? code.toUpperCase() : '';
}

const loadJsQr = () => import('jsqr').then((m) => m.default);

/** Scan with the back camera until a code is found. Returns a stop function. */
export async function startScanner(video, onText) {
  const [jsQR, stream] = await Promise.all([
    loadJsQr(),
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
  ]);
  let running = true;
  const stop = () => {
    running = false;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  await video.play().catch(() => {});

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (!running) return;
    if (video.videoWidth) {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(img.data, img.width, img.height);
      if (hit?.data && onText(hit.data)) {
        stop();
        return;
      }
    }
    setTimeout(tick, 180);
  };
  tick();
  return stop;
}

export async function scanImageFile(file) {
  const jsQR = await loadJsQr();
  const { canvas, ctx } = await drawScaled(file, 1200);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(img.data, img.width, img.height)?.data || '';
}

async function drawScaled(file, maxSide) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Square 320 px portrait cut from the middle of a photo. */
export async function compressAvatar(file) {
  const { canvas } = await drawScaled(file, 1280);
  const side = Math.min(canvas.width, canvas.height);
  const out = document.createElement('canvas');
  out.width = out.height = 320;
  out
    .getContext('2d')
    .drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) / 2, side, side, 0, 0, 320, 320);
  return new Promise((ok, fail) => out.toBlob((b) => (b ? ok(b) : fail(new Error('encode'))), 'image/jpeg', 0.85));
}

/** Shrink to a JPEG under 1 MB. Re-encoding also strips the photo's hidden GPS data. */
export async function compressPhoto(file) {
  for (const [side, quality] of [[1280, 0.82], [1280, 0.65], [960, 0.6], [720, 0.5]]) {
    const { canvas } = await drawScaled(file, side);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
    if (blob && blob.size < 1000000) return blob;
  }
  throw new Error('too big');
}
