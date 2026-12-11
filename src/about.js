import donateQr from './assets/donate-qr.webp';

const EMAIL = 'lethimaitrang2k7@gmail.com';
const ACCOUNT = '0964920358';
const OWNER = 'NGUYEN HUU QUANG HUY';

export function aboutHtml() {
  return `
    <p><b>EVband</b></p>
    <p>Đồng hồ GPS, ghi hành trình, bộ đàm và cộng đồng cho anh em chạy xe.</p>
    <h3>Góp ý, báo lỗi</h3>
    <p class="about-line">${EMAIL}</p>
    <div class="about-act">
      <a class="chip solid" href="mailto:${EMAIL}?subject=${encodeURIComponent('Góp ý EVband')}">Gửi email</a>
      <button class="chip" data-copy="${EMAIL}" type="button">Chép email</button>
    </div>
    <h3>Ủng hộ EVband</h3>
    <p>Nếu thấy app hữu ích, bạn có thể mời mình ly cà phê nhé.</p>
    <img class="donate-qr" src="${donateQr}" alt="Mã VietQR của ${OWNER}, MB Bank, số tài khoản ${ACCOUNT}" />
    <p class="about-line">MB Bank · ${ACCOUNT}<br />${OWNER}</p>
    <div class="about-act"><button class="chip" data-copy="${ACCOUNT}" type="button">Chép số tài khoản</button></div>
    <p class="hint">Đang dùng chính máy này thì chụp màn hình, rồi chọn ảnh đó trong phần quét QR của app ngân hàng.</p>`;
}
