const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const ITEM = /^item\.[a-z0-9_]{1,60}$/; // chỉ đồ game gốc, đồ mod mang tiền tố khác
const nguyen = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const loi = (m) => { throw new Error(m); };
const ngay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

export default {
  fetch(req, env) {
    if (req.headers.get('Upgrade') === 'websocket') return env.CHO.get(env.CHO.idFromName('tro-chuyen')).fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    return env.CHO.get(env.CHO.idFromName('the-gioi')).fetch(req);
  },
};

export class ThuongHoi {
  // Quầy hệ thống: [giá Kim Ngân, giới hạn mua, số ngày của giới hạn] theo phẩm 1–9.
  static GIA = [0, 20, 60, 200, 500, 1000, 2500, 5000, 20000, 50000];
  static nhom(p) { return p <= 3 ? ['thuong', 20, 1] : p <= 7 ? ['cao', 3, 1] : ['nghich', 1, 7]; }

  constructor(state, env) { this.env = env; this.state = state; this.ds = new Map(); }
  async fetch(req) {
    if (req.headers.get('Upgrade') === 'websocket') {
      const [khach, chu] = Object.values(new WebSocketPair());
      this.noi(chu);
      return new Response(null, { status: 101, webSocket: khach });
    }
    try {
      const text = await req.text();
      if (text.length > 400000 || (text.length > 2000 && !text.startsWith('{"viec":"bang_gia"'))) loi('Gói quá lớn');
      const b = JSON.parse(text);
      // Mỗi yêu cầu là một giao dịch: lỗi giữa chừng thì không ghi gì.
      const kq = await this.state.storage.transaction((db) => this.lam(db, b, this.env));
      return Response.json({ ok: true, ...kq }, { headers: CORS });
    } catch (e) {
      return Response.json({ ok: false, loi: e.message }, { headers: CORS });
    }
  }
  // Chat, người quanh đây, tỉ thí, xem hồ sơ, trợ chiến: máy chủ chỉ chuyển tiếp.
  noi(ws) {
    ws.accept();
    const toi = { ws, id: crypto.randomUUID().slice(0, 8), ten: '', canh: '', o: '', may: '' };
    this.ds.set(toi.id, toi);
    const gui = (x, d) => { try { x.ws.send(JSON.stringify(d)); } catch {} };
    const phong = (o) => [...this.ds.values()].filter((x) => x.o === o);
    const bao = (o) => {
      const nguoi = phong(o).map(({ id, ten, canh }) => ({ id, ten, canh }));
      for (const x of phong(o)) gui(x, { t: 'ds', toi: x.id, nguoi });
    };
    const roi = () => { if (this.ds.delete(toi.id) && toi.o) bao(toi.o); };
    ws.addEventListener('close', roi);
    ws.addEventListener('error', roi);
    ws.addEventListener('message', ({ data }) => {
      if (data === 'ping') return ws.send('pong');
      if (typeof data !== 'string' || data.length > 20000) return;
      let m; try { m = JSON.parse(data); } catch { return; }
      if (m?.t === 'o') {
        const o = String(m.o).slice(0, 40), cu = toi.o;
        if (o.startsWith('p:') && o !== cu && phong(o).length >= 10) return gui(toi, { t: 'day' });
        Object.assign(toi, { o, ten: String(m.ten).slice(0, 40), canh: String(m.canh).slice(0, 20), may: String(m.may) });
        if (cu && cu !== o) bao(cu);
        return bao(o);
      }
      if (!toi.o) return;
      const tin = { t: 'chat', id: toi.id, ten: toi.ten, chu: String(m?.chu ?? '') };
      if (m?.t === 'chat') for (const x of phong(toi.o)) gui(x, { ...tin, chu: tin.chu.slice(0, 200) });
      if (m?.t === 'rieng') { const x = this.ds.get(m.den); if (x && x.o === toi.o) gui(x, tin); }
    });
  }
  async lam(db, b, env) {
    if (b.viec === 'dang_ky') {
      const ten = String(b.ten ?? '').trim();
      if (!/^[\p{L}\p{N} _]{3,20}$/u.test(ten)) loi('Tên 3–20 chữ hoặc số');
      if (await db.get(`u:${ten.toLowerCase()}`)) loi('Tên đã có người dùng');
      const khoa = crypto.randomUUID();
      await db.put(`u:${ten.toLowerCase()}`, { ten, khoa, te: 200, ngay: '', dang: 0 });
      return { ten, khoa };
    }
    const uk = `u:${String(b.ten ?? '').toLowerCase()}`, u = await db.get(uk);
    if (!u || u.khoa !== b.khoa) loi('Sai tài khoản');
    const thu = async (ai, item, sl, tu) => db.put(`t:${ai}:${crypto.randomUUID()}`, { item, sl, tu });
    const nguoiKhac = async (t) => (await db.get(`u:${String(t).toLowerCase()}`)) ?? loi('Không có người chơi này');

    if (b.viec === 'xem') {
      const cho = [...await db.list({ prefix: 'g:' })].map(([id, g]) => ({ id, ...g }))
        .filter((g) => !g.cho || g.cho === u.ten.toLowerCase() || g.ban === u.ten).slice(0, 100);
      const hop = [...await db.list({ prefix: `t:${u.ten.toLowerCase()}:`, limit: 50 })].map(([id, t]) => ({ id, ...t }));
      return { te: u.te, cho, thu: hop };
    }
    if (b.viec === 'quay') return { quay: (await db.get('quay')) ?? {}, gia: ThuongHoi.GIA };
    if (b.viec === 'bang_gia') {
      if (!env?.ADMIN_KEY || b.admin !== env.ADMIN_KEY) loi('Sai khóa quản trị');
      const quay = Object.fromEntries((b.ds ?? []).filter(([id, p]) => ITEM.test(id) && nguyen(p, 1, 9)));
      await db.put('quay', quay);
      return { so: Object.keys(quay).length };
    }
    if (b.viec === 'cap_hang') {
      // diem = 0 nghĩa là bị loại khỏi bảng.
      if (nguyen(b.diem, 1, 1e7) && nguyen(b.canh, 0, 9)) u.hang = { diem: b.diem, canh: b.canh };
      else delete u.hang;
      await db.put(uk, u);
      return {};
    }
    if (b.viec === 'xep_hang') {
      const ds = [...await db.list({ prefix: 'u:' })].map(([, x]) => x).filter((x) => x.hang)
        .map((x) => ({ ten: x.ten, ...x.hang })).sort((a, c) => c.diem - a.diem).slice(0, 50);
      return { ds };
    }
    // rid chống gửi lặp khi mạng chập chờn
    const rk = `r:${u.ten.toLowerCase()}:${b.rid}`;
    if (!b.rid) loi('Thiếu mã yêu cầu');
    if (await db.get(rk)) return {};

    if (b.viec === 'diem_danh') {
      if (u.ngay === ngay()) loi('Hôm nay đã điểm danh');
      u.ngay = ngay(); u.te += 100;
    } else if (b.viec === 'mua_quay') {
      const p = ((await db.get('quay')) ?? {})[b.item];
      if (!p) loi('Quầy không bán món này');
      const [nhom, toiDa, soNgay] = ThuongHoi.nhom(p), gia = ThuongHoi.GIA[p];
      const ky = Math.floor((Date.now() + 7 * 3600e3) / (soNgay * 86400e3));
      u.han ??= {};
      if (u.han[nhom]?.ky !== ky) u.han[nhom] = { ky, n: 0 };
      if (u.han[nhom].n >= toiDa) loi(`Đã hết lượt mua: ${toiDa} món mỗi ${soNgay === 1 ? 'ngày' : 'tuần'}`);
      if (u.te < gia) loi('Không đủ Kim Ngân');
      u.te -= gia; u.han[nhom].n += 1;
      await thu(u.ten.toLowerCase(), b.item, 1, 'Quầy Thương Hội');
    } else if (b.viec === 'dang_ban' || b.viec === 'tang') {
      if (!ITEM.test(b.item)) loi('Chỉ giao dịch được đồ game gốc');
      if (!nguyen(b.sl, 1, 99)) loi('Số lượng 1–99');
      if (u.homNay !== ngay()) { u.homNay = ngay(); u.dang = 0; }
      if (++u.dang > 30) loi('Quá 30 lượt gửi hôm nay');
      if (b.viec === 'tang') {
        const n = await nguoiKhac(b.cho);
        await thu(n.ten.toLowerCase(), b.item, b.sl, u.ten);
      } else {
        if (!nguyen(b.gia, 1, 1e6)) loi('Giá 1–1.000.000');
        const cho = b.cho ? (await nguoiKhac(b.cho)).ten.toLowerCase() : '';
        await db.put(`g:${crypto.randomUUID()}`, { item: b.item, sl: b.sl, gia: b.gia, ban: u.ten, cho });
      }
    } else if (b.viec === 'mua' || b.viec === 'huy') {
      const g = String(b.id).startsWith('g:') ? await db.get(b.id) : null;
      if (!g) loi('Món này không còn');
      if (b.viec === 'huy') {
        if (g.ban !== u.ten) loi('Không phải hàng của bạn');
      } else {
        if (g.ban === u.ten) loi('Không tự mua được');
        if (g.cho && g.cho !== u.ten.toLowerCase()) loi('Hàng dành cho người khác');
        if (u.te < g.gia) loi('Không đủ Kim Ngân');
        u.te -= g.gia;
        const bk = `u:${g.ban.toLowerCase()}`, s = await db.get(bk);
        s.te += Math.floor(g.gia * 0.95); // phí chợ 5%
        await db.put(bk, s);
      }
      await db.delete(b.id);
      await thu(u.ten.toLowerCase(), g.item, g.sl, b.viec === 'mua' ? 'Chợ' : 'Hủy bán');
    } else if (b.viec === 'nhan') {
      if (!String(b.id).startsWith(`t:${u.ten.toLowerCase()}:`)) loi('Sai thư');
      await db.delete(b.id);
    } else loi('Việc không rõ');
    await db.put(uk, u);
    await db.put(rk, 1);
    return {};
  }
}
