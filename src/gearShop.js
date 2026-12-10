import { esc, safeUrl, toast } from './ui.js';

const GEAR_STORAGE_KEY = 'evband_community_gear_v1';

const DEFAULT_GEAR_ITEMS = [
  {
    id: 1,
    title: 'Giá đỡ điện thoại chống rung CNC',
    category: 'Phụ kiện xe',
    price: '280.000đ',
    author: 'Tuấn Winner X',
    note: 'Gắn ghi-đông đi tour đèo không bị rung hỏng chống rung camera OIS.',
    url: 'https://shopee.vn/search?keyword=gia%20do%20dien%20thoai%20chong%20rung%20xe%20may'
  },
  {
    id: 2,
    title: 'Tai nghe bộ đàm gắn mũ bảo hiểm (Intercom)',
    category: 'Công nghệ',
    price: '650.000đ',
    author: 'Minh CB500X',
    note: 'Nghe rõ đàm PTT qua Bluetooth khi chạy 70-80 km/h, pin 15 tiếng.',
    url: 'https://shopee.vn/search?keyword=tai%20nghe%20bluetooth%20mu%20bao%20hiem%20intercom'
  },
  {
    id: 3,
    title: 'Cảm biến áp suất lốp van ngoài xe máy (TPMS)',
    category: 'Công nghệ',
    price: '420.000đ',
    author: 'Hùng Exciter',
    note: 'Theo dõi áp suất & nhiệt độ 2 bánh trước sau, cảnh báo xì lốp sớm.',
    url: 'https://shopee.vn/search?keyword=cam%20bien%20ap%20suat%20lop%20xe%20may'
  },
  {
    id: 4,
    title: 'Găng tay chạy tour gù carbon cảm ứng',
    category: 'Bảo hộ',
    price: '250.000đ',
    author: 'Satvun',
    note: 'Đầu ngón trỏ bấm được màn hình điện thoại khi dùng app đo tốc độ.',
    url: 'https://shopee.vn/search?keyword=gang%20tay%20xe%20may%20cam%20ung'
  }
];

/** Normalise stored / imported entries so a malformed one cannot break the list. */
function cleanItems(list) {
  return list
    .filter((it) => it && typeof it === 'object' && it.title)
    .map((it, i) => ({
      id: String(it.id ?? `${Date.now()}_${i}`),
      title: String(it.title),
      category: String(it.category || 'Phụ kiện xe'),
      price: String(it.price || 'Tham khảo'),
      author: String(it.author || 'Rider'),
      note: String(it.note || ''),
      url: safeUrl(it.url)
    }));
}

export function loadGearItems() {
  try {
    const raw = localStorage.getItem(GEAR_STORAGE_KEY);
    if (!raw) return cleanItems(DEFAULT_GEAR_ITEMS);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? cleanItems(parsed) : cleanItems(DEFAULT_GEAR_ITEMS);
  } catch {
    return cleanItems(DEFAULT_GEAR_ITEMS);
  }
}

export function saveGearItems(items) {
  localStorage.setItem(GEAR_STORAGE_KEY, JSON.stringify(items));
}

export function initGearShop() {
  const listEl = document.getElementById('gear-list');
  const searchEl = document.getElementById('gear-search');
  const filterBtns = document.querySelectorAll('.gear-cat-btn');
  const addForm = document.getElementById('gear-add-form');
  const btnToggleAdd = document.getElementById('btn-toggle-add-gear');
  const btnShareJson = document.getElementById('btn-share-gear-json');
  const btnImportJson = document.getElementById('btn-import-gear-json');

  let activeCat = 'Tất cả';
  let items = loadGearItems();

  function render() {
    const q = (searchEl?.value || '').trim().toLowerCase();
    const filtered = items.filter((item) => {
      const matchCat = activeCat === 'Tất cả' || item.category === activeCat;
      const matchSearch =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });

    if (!filtered.length) {
      listEl.innerHTML = '<p class="empty-msg">Không tìm thấy món đồ nào phù hợp.</p>';
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (item) => `
        <article class="gear-card">
          <div class="gear-top">
            <span class="gear-cat-tag">${esc(item.category)}</span>
            <strong class="gear-price">${esc(item.price)}</strong>
          </div>
          <h3 class="gear-title">${esc(item.title)}</h3>
          <p class="gear-note">${esc(item.note)}</p>
          <div class="gear-footer">
            <span class="gear-author">bởi ${esc(item.author)}</span>
            <div class="gear-links">
              ${
                item.url
                  ? `<a class="chip solid" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Xem link</a>`
                  : ''
              }
              <button class="chip" data-del-gear="${esc(item.id)}" type="button">Xóa</button>
            </div>
          </div>
        </article>
      `
      )
      .join('');

    listEl.querySelectorAll('[data-del-gear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-del-gear');
        if (!window.confirm('Xóa món đồ này khỏi danh sách?')) return;
        items = items.filter((it) => it.id !== id);
        saveGearItems(items);
        render();
      });
    });
  }

  searchEl?.addEventListener('input', render);
  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCat = btn.getAttribute('data-cat') || 'Tất cả';
      filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
      render();
    });
  });

  btnToggleAdd?.addEventListener('click', () => {
    addForm.classList.toggle('hidden');
  });

  addForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('gear-in-title').value.trim();
    const category = document.getElementById('gear-in-cat').value;
    const price = document.getElementById('gear-in-price').value.trim();
    const author = document.getElementById('gear-in-author').value.trim() || 'Rider';
    const url = document.getElementById('gear-in-url').value.trim();
    const note = document.getElementById('gear-in-note').value.trim();
    if (!title) return;

    items.unshift({
      id: String(Date.now()),
      title,
      category,
      price: price || 'Tham khảo',
      author,
      url: safeUrl(url),
      note: note || 'Món đồ anh em chia sẻ để chạy tour.'
    });
    saveGearItems(items);
    addForm.reset();
    addForm.classList.add('hidden');
    render();
  });

  btnShareJson?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(items));
      toast('Đã copy danh sách, dán gửi cho bạn bè nhé!');
    } catch {
      toast('Máy không cho phép copy.');
    }
  });

  btnImportJson?.addEventListener('click', () => {
    const pasted = window.prompt('Dán mã JSON danh sách đồ chơi bạn bè chia sẻ vào đây:');
    if (!pasted) return;
    try {
      const parsed = JSON.parse(pasted);
      if (Array.isArray(parsed)) {
        const incoming = cleanItems(parsed);
        const ids = new Set(incoming.map((it) => it.id));
        items = [...incoming, ...items.filter((it) => !ids.has(it.id))];
        saveGearItems(items);
        render();
        toast(`Đã nhập ${incoming.length} món.`);
      } else {
        toast('Mã không hợp lệ.');
      }
    } catch {
      toast('Mã không hợp lệ.');
    }
  });

  render();
}
