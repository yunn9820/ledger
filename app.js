// 記帳小鎮：讀 Apps Script 後端的資料，畫成小鎮、明細、記帳、統計四頁。
// secret 只存在這支手機（localStorage），程式碼裡沒有。
{
const API = 'https://script.google.com/macros/s/AKfycbx5fz_AhtPtU3oLt3JTqdzKVhX4SQQSeW-etahP9egSoUwTraDeDQBCk6LZRJMUqMOi/exec';
const K_SECRET = 'ledger.secret', K_CACHE = 'ledger.cache';

const CATS = {
  支出: ['餐飲', '交通', '購物', '日用品', '娛樂', '醫療', '帳單', '投資', '其他'],
  收入: ['薪資', '轉帳', '利息', '退款', '其他收入'],
};
const CHAR = { 餐飲: '餐', 交通: '交', 購物: '購', 日用品: '日', 娛樂: '玩', 醫療: '醫', 帳單: '帳', 投資: '股', 其他: '雜', 薪資: '薪', 轉帳: '轉', 利息: '息', 退款: '退', 其他收入: '收' };
const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const INK = { 支出: '#A8432C', 收入: '#46632F', 轉帳: '#253158' };
const RADII = ['14px 8px 16px 9px / 9px 15px 8px 14px', '9px 15px 8px 16px / 15px 8px 16px 9px', '16px 9px 14px 8px / 8px 14px 9px 16px'];
const D = Draw;

// ───────── 小工具 ─────────
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 私密瀏覽等情況存不了，沒關係 */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* 同上 */ } },
};
const pad2 = (n) => String(n).padStart(2, '0');
const ym = (y, m) => y + '-' + pad2(m);
// 現在的台灣時間，格式 2026-12-21T14:30（給 datetime-local 用）
function nowLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
const chipStyle = (i) => 'border-radius:' + RADII[i % 3] + ';transform:rotate(' + (((i * 7) % 5 - 2) * 0.5) + 'deg)';
const svgLine = (d, w, extra) => '<svg class="line" viewBox="0 0 342 8" preserveAspectRatio="none" aria-hidden="true"><path d="' + d + '" fill="none" stroke="#253158" stroke-width="' + (w || 1.8) + '" stroke-linecap="round" vector-effect="non-scaling-stroke"' + (extra || '') + '/></svg>';
const sketch = (seed) => '<svg class="sketch" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="' + D.cardSketch(seed) + '" fill="none" stroke="#3B3631" stroke-width="1.2" stroke-opacity=".45" vector-effect="non-scaling-stroke"/></svg>';

// ───────── 狀態 ─────────
const today = new Date();
const S = {
  secret: store.get(K_SECRET) || '',
  rows: [], accounts: [], guard: null, loaded: false, loading: false, lastLoad: 0,
  rev: 0, pending: 0, again: false, // 改資料時用，見 mutate()
  y: today.getFullYear(), m: today.getMonth() + 1,
  view: 'town',
  listFilter: 'all', open: null, confirmDel: false, edit: {},
  statType: '支出', statSel: null, balEdit: null, balText: '',
  add: { type: '支出', amount: '', merchant: '', cat: '餐飲', src: '現金', when: nowLocal(), adding: false, acc: { name: '', tail: '', bal: '', card: false }, saved: '', busy: false },
  welcome: { msg: '', ok: false, busy: false },
};
try {
  const c = JSON.parse(store.get(K_CACHE) || 'null');
  if (c && S.secret) { S.rows = c.rows || []; S.accounts = c.accounts || []; S.guard = c.guard || null; S.loaded = true; }
} catch (e) { /* 舊的快取壞了就不用 */ }

// ───────── 跟後端講話 ─────────
async function api(body) {
  // 用 text/plain 送，瀏覽器就不會先問 Apps Script 能不能跨網域（它不會回答）
  const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ secret: S.secret }, body)) });
  const d = await res.json();
  if (!d.ok && d.error === '驗證失敗') { kickOut(); throw new Error('驗證失敗'); }
  if (!d.ok) throw new Error(d.error || '後端說不行');
  return d;
}

// 改資料一律排隊，一次送一個；makeBody 等輪到才執行，拿到的列號才是最新的。
// 送出期間讀回來的舊資料不採用，全部送完再重讀一次。
let queue = Promise.resolve();
function mutate(makeBody, apply) {
  S.rev++; S.pending++;
  const p = queue.then(() => api(makeBody())).then((d) => { if (apply) apply(d); return d; });
  const done = () => { S.pending--; if (!S.pending) refresh(true); };
  queue = p.then(done, done);
  return p;
}

async function load(secret) {
  const res = await fetch(API + '?secret=' + encodeURIComponent(secret));
  return res.json();
}

async function refresh(force) {
  if (!S.secret) return;
  if (S.loading || S.pending) { if (force) S.again = true; return; }
  if (!force && Date.now() - S.lastLoad < 30000) return;
  S.loading = true; S.again = false;
  const rev = S.rev;
  try {
    const d = await load(S.secret);
    if (rev !== S.rev) { S.again = true; return; } // 讀的時候又改了東西，這份已經舊了
    if (!d.ok) { if (d.error === '驗證失敗') kickOut(); else toast('讀不到資料：' + d.error); return; }
    S.rows = d.rows; S.accounts = d.accounts || []; S.guard = d.guard || null; S.loaded = true; S.lastLoad = Date.now();
    store.set(K_CACHE, JSON.stringify({ rows: S.rows, accounts: S.accounts, guard: S.guard }));
    paint();
  } catch (e) {
    toast('連不上小鎮，等一下再試試');
  } finally {
    S.loading = false;
    if (S.again && !S.pending) refresh(true);
  }
}

function kickOut() {
  S.secret = ''; S.rows = []; S.accounts = []; S.loaded = false;
  store.del(K_SECRET); store.del(K_CACHE);
  S.welcome = { msg: '密語好像換了，再出示一次吧。', ok: false, busy: false };
  render();
}

let toastTimer;
function toast(msg, stay) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  clearTimeout(toastTimer);
  if (!stay) toastTimer = setTimeout(() => t.remove(), 2600);
}

// ───────── 資料整理 ─────────
const monthRows = () => S.rows.filter((r) => r.time.slice(0, 7) === ym(S.y, S.m));
const sum = (list, type) => list.filter((r) => r.type === type).reduce((a, r) => a + r.amount, 0);
const hm = (r) => r.time.slice(11, 16);
const md = (r) => r.time.slice(5, 7) + '/' + r.time.slice(8, 10);
function sorted(list) { return list.slice().sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : b.row - a.row)); }

function amtText(r) { return (r.type === '支出' ? '− ' : r.type === '收入' ? '+ ' : '') + fmt(r.amount); }
function meta(r, withDate) {
  const where = r.type === '轉帳' ? r.source + ' → ' + (r.to || '?') : r.source + '・' + r.category;
  return (withDate ? md(r) + ' ' : '') + hm(r) + '・' + where;
}

// 帳戶餘額 = 起始餘額 + 起始日期之後的每一筆收入、支出、轉帳
function balanceOf(a) {
  if (a.balance == null) return null;
  let b = a.balance;
  const since = a.since ? Date.parse(a.since) : NaN;
  S.rows.forEach((r) => {
    if (!isNaN(since) && Date.parse(r.time) <= since) return;
    if (r.type === '收入' && r.source === a.name) b += r.amount;
    if (r.type === '支出' && r.source === a.name) b -= r.amount;
    if (r.type === '轉帳') { if (r.source === a.name) b -= r.amount; if (r.to === a.name) b += r.amount; }
  });
  return b;
}

// ───────── 畫面 ─────────
function entryRow(r, withDate) {
  const ink = INK[r.type];
  const ch = r.type === '轉帳' ? '轉' : (CHAR[r.category] || '雜');
  return '<span class="badge" style="color:' + ink + '"><svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><path d="' + D.ring(20, 20, 17, 900 + (r.row || 0) * 13) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' + esc(ch) + '</span>' +
    '<span class="who"><b>' + esc(r.merchant) + '</b><small>' + esc(meta(r, withDate)) + '</small></span>' +
    '<span class="amt" style="color:' + ink + '">' + esc(amtText(r)) + '</span>';
}

function navBar() {
  const items = [
    ['town', '小鎮', '<path d="M4.5 19.8 L4.2 10.6 L12.2 4.3 L19.6 10.2 L19.9 20.1 M3.6 20.2 L20.6 19.7 M10.2 19.9 L10.4 14.6 L13.9 14.5 L14.1 19.8"/>'],
    ['list', '明細', '<path d="M8.4 6.8 L20.1 7.1 M8.2 12.3 L19.2 12.1 M8.5 17.6 L20.3 17.9 M4.3 6.9 L4.9 7 M4.1 12.2 L4.8 12.3 M4.4 17.7 L5 17.8"/>'],
    ['add', '記帳', '<path d="M4.6 19.4 L5.6 15.2 L15.8 4.8 L19.3 8.2 L9 18.5 Z M14.1 6.6 L17.5 9.9 M4.6 19.4 L8.8 18.4"/>'],
    ['stats', '統計', '<path d="M5.2 19.6 L5.4 12.3 M11.1 19.8 L10.8 5.9 M16.9 19.7 L17.2 10.1 M3.2 20.3 L20.8 19.9"/>'],
  ];
  return '<nav aria-label="主選單"><svg class="top" viewBox="0 0 390 8" preserveAspectRatio="none" aria-hidden="true"><path d="' + D.wob([[0, 4], [80, 3], [160, 5], [240, 3], [320, 5], [390, 4]], 55, 1.4) + '" fill="none" stroke="#253158" stroke-width="1.8" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>' +
    items.map((it) => '<a href="#' + it[0] + '"' + (S.view === it[0] ? ' aria-current="page"' : '') + '><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + it[2] + '</svg>' + it[1] + '</a>').join('') +
    '</nav>';
}

function monthHeader() {
  const arrow = (act, label, d) => '<button type="button" class="ghost" data-act="' + act + '" aria-label="' + label + '" style="width:44px;height:44px;padding:0;display:flex;align-items:center;justify-content:center"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg></button>';
  return '<header style="display:flex;align-items:center;justify-content:space-between">' +
    arrow('prev', '上個月', 'M15.4 4.6 Q10.2 9.1 8.3 12.2 Q11.6 15.8 15.1 19.6') +
    '<div style="display:flex;flex-direction:column;align-items:center"><span class="num mute" style="font-size:15px;letter-spacing:.1em">' + S.y + '</span><h1 style="font-size:27px;transform:rotate(-1.2deg)">' + MONTHS[S.m - 1] + '的小鎮</h1></div>' +
    arrow('next', '下個月', 'M8.7 4.4 Q13.6 8.8 15.8 12.1 Q12.7 15.6 8.9 19.8') +
    '</header>';
}

function viewTown() {
  const rows = monthRows();
  const spent = sum(rows, '支出'), earned = sum(rows, '收入');
  const count = rows.filter((r) => r.type !== '轉帳').length;
  const left = earned - spent;
  const by = {};
  rows.filter((r) => r.type === '支出').forEach((r) => { by[r.category] = (by[r.category] || 0) + r.amount; });
  const cats = Object.keys(by).map((k) => ({ k, v: by[k] })).sort((a, b) => b.v - a.v);
  const sky = D.sky(S.m);
  let town, joke;
  if (cats.length) {
    const houses = cats.map((c, i) => D.house(c.k, c.v, i, cats[0].v));
    town = '<div class="houses">' + houses.map((b) =>
      '<div class="house"><svg width="' + b.w + '" height="' + b.H + '" viewBox="0 0 ' + b.w + ' ' + b.H + '" style="transform:rotate(' + b.rot + 'deg)" aria-hidden="true">' +
      '<path d="' + b.outline + '" fill="#F4EDDC"/><path d="' + (b.lit || 'M0 0') + '" fill="#E9B949"/>' +
      '<path d="' + b.sketch + '" fill="none" stroke="#3B3631" stroke-width="1.2" stroke-opacity=".55" stroke-linecap="round"/>' +
      '<path d="' + b.outline + '" fill="none" stroke="#253158" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="' + (b.extra || 'M0 0') + '" fill="none" stroke="#253158" stroke-width="1.8" stroke-linecap="round"/>' +
      '<path d="' + b.win + '" fill="none" stroke="#253158" stroke-width="1.4" stroke-linecap="round"/>' +
      '<path d="' + b.door + '" fill="none" stroke="#253158" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      '<div style="height:6px"></div><span>' + esc(b.label) + '</span><span class="num">' + fmt(b.amount) + '</span></div>').join('') + '</div>';
    const jokes = {
      投資: ['股票大樓一口氣蓋進雲裡，希望它不是危樓。', '股票大樓又長高了一截，希望它不是危樓。'],
      購物: ['購物中心快佔掉半個小鎮，店長兼唯一顧客是你本人。', '購物中心蓋得比你家還高。'],
      餐飲: ['整條街都變成小吃店，老闆是你，客人也是你。', '小吃店天天客滿，吃飽最重要。'],
      交通: ['車站擴建成轉運中心，這個月你一直在路上吧？', '車站人來人往，悠遊卡今天也辛苦了。'],
      日用品: ['雜貨店囤貨囤到屋頂，衛生紙夠用到明年了。', '雜貨店生意不錯，家裡什麼都不缺。'],
      娛樂: ['遊樂園擴建到看不到盡頭，玩得開心最重要……吧？', '遊樂園最熱鬧，這個月玩得很開心。'],
      醫療: ['診所大樓蓋最高，錢花了沒關係，身體要快點好起來。', '診所最忙，要好好照顧自己喔。'],
      帳單: ['帳單大廈一棟獨大，每個月都準時加蓋，比你還守時。', '帳單大廈每個月都準時加蓋，比你還守時。'],
      其他: ['「其他」蓋成了全鎮最高的神秘建築，裡面到底是什麼？', '神秘建築長最高，記得幫它分個類。'],
    };
    const top = cats[0].k, share = Math.round(cats[0].v / spent * 100), lines = jokes[top] || ['小鎮今天也很熱鬧。', '小鎮今天也很熱鬧。'];
    joke = share >= 40 ? '「' + top + '」那棟高到不像話！' + lines[0] : share >= 25 ? '「' + top + '」那棟最高。' + lines[1] : '小鎮這個月蓋得很平均，沒有哪棟特別高，很健康！';
  } else {
    town = '<p class="mute" style="position:absolute;left:0;right:0;bottom:56px;text-align:center;font-size:15px">' + (S.loaded ? '這個月還沒蓋半棟房子。' : '小鎮開門中…') + '</p>';
    joke = '';
  }
  const recent = sorted(rows).slice(0, 3);
  const g = S.guard;
  const guardLine = g ? (g.week > 0
    ? '<p class="note bad" style="transform:rotate(-.4deg)">守衛報告：這禮拜有 <span class="num" style="font-size:18px">' + g.week + '</span> 個人拿錯的密語在門口亂猜。如果不是你，可以考慮換一組密語。</p>'
    : '<p class="mute" style="font-size:13px;text-align:center">守衛報告：這禮拜門口很安靜。</p>') : '';

  return '<div class="scroll"><div class="pad">' + monthHeader() +
    '<section class="card" aria-label="本月收支" style="padding:16px 18px 14px;transform:rotate(-.7deg);display:flex;flex-direction:column;gap:6px">' + sketch(31) +
    '<div style="display:flex;align-items:baseline;justify-content:space-between"><span style="font-size:15px;color:#3B3631">錢錢出門散步了</span><span class="num mute" style="font-size:15px">' + count + ' 筆</span></div>' +
    '<div class="num" style="font-size:50px;line-height:1">NT$ ' + fmt(spent) + '</div>' +
    '<svg width="210" height="10" viewBox="0 0 210 10" aria-hidden="true" style="overflow:visible"><path d="' + D.shaky([[2, 5], [100, 3], [206, 6]], 11, 2.6, 9) + '" fill="none" stroke="#A8432C" stroke-width="2.4" stroke-linecap="round"/></svg>' +
    '<div class="grid2" style="gap:12px;margin-top:6px;padding-top:10px;border-top:1.5px dashed rgba(37,49,88,.4)">' +
    '<div style="display:flex;flex-direction:column;gap:2px"><span class="mute" style="font-size:13px">錢錢回家了</span><span class="num" style="font-size:23px;color:#46632F">+ NT$ ' + fmt(earned) + '</span></div>' +
    '<div style="display:flex;flex-direction:column;gap:2px"><span class="mute" style="font-size:13px">口袋還剩</span><span class="num" style="font-size:23px;color:' + (left < 0 ? '#A8432C' : '#253158') + '">' + (left < 0 ? '− ' : '') + 'NT$ ' + fmt(Math.abs(left)) + '</span></div>' +
    '</div></section>' +
    '<figure style="margin:0;display:flex;flex-direction:column;gap:6px"><div class="town">' +
    '<svg class="sky" viewBox="0 0 342 222" preserveAspectRatio="xMidYMax slice" aria-hidden="true">' +
    '<path d="' + (sky.skyA || 'M0 0') + '" fill="' + sky.skyAFill + '" stroke="#253158" stroke-width="' + sky.skyAW + '" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="' + (sky.skyLine || 'M0 0') + '" fill="none" stroke="#253158" stroke-width="' + sky.skyLineW + '" stroke-opacity="' + sky.skyLineOp + '" stroke-linecap="round"/>' +
    '<path d="' + (sky.skyB || 'M0 0') + '" fill="' + sky.skyBFill + '" stroke="#253158" stroke-width="' + sky.skyBW + '" stroke-linejoin="round"/>' +
    '<path d="' + (sky.birds || 'M0 0') + '" fill="none" stroke="#3B3631" stroke-width="1.5" stroke-linecap="round"/></svg>' +
    town +
    '<svg class="ground" viewBox="0 0 352 10" preserveAspectRatio="none" aria-hidden="true"><path d="' + D.shaky([[0, 5], [120, 4], [240, 6], [352, 5]], 21, 2.4, 10) + '" fill="none" stroke="#253158" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>' +
    '</div>' + (joke ? '<p style="margin-top:4px;font-size:14px;line-height:1.6;color:#3B3631">' + esc(joke) + '</p>' : '') + '</figure>' +
    '<section aria-label="剛剛記下的" style="display:flex;flex-direction:column">' +
    '<div style="display:flex;align-items:baseline;justify-content:space-between;padding-bottom:4px"><h2>剛剛記下的</h2><a href="#list" style="font-size:14px;min-height:44px;display:flex;align-items:center;text-decoration:none">全部明細 →</a></div>' +
    (recent.length ? recent.map((r) => '<div class="entry">' + entryRow(r, true) + '</div>').join('') : '<p class="mute" style="padding:10px 0;font-size:14px">還沒有半筆。</p>') +
    '</section>' + guardLine +
    '</div></div>';
}

function viewList() {
  const f = S.listFilter;
  const all = sorted(monthRows());
  const rows = all.filter((r) => f === 'all' || r.type === f);
  const days = [];
  rows.forEach((r) => { const d = r.time.slice(0, 10); if (!days.length || days[days.length - 1].d !== d) days.push({ d, items: [] }); days[days.length - 1].items.push(r); });
  const week = '日一二三四五六';
  const out = sum(rows, '支出'), inn = sum(rows, '收入'), n = rows.filter((r) => r.type !== '轉帳').length;
  const summary = f === '收入' ? n + ' 筆入帳，共 NT$ ' + fmt(inn) : f === '支出' ? n + ' 筆支出，共 NT$ ' + fmt(out) : n + ' 筆：出去 NT$ ' + fmt(out) + '，進來 NT$ ' + fmt(inn);
  const tabs = [['all', '全部'], ['支出', '支出'], ['收入', '收入']].map((t, i) =>
    '<button type="button" class="chip" data-act="filter" data-v="' + t[0] + '" aria-pressed="' + (f === t[0]) + '" style="border-width:2px;border-color:#253158;' + chipStyle(i) + '">' + t[1] + '</button>').join('');
  const prevName = MONTHS[(S.m + 10) % 12];

  const groups = days.map((g, gi) => {
    const y = +g.d.slice(0, 4), m = +g.d.slice(5, 7), dd = +g.d.slice(8, 10);
    const o = sum(g.items, '支出'), i = sum(g.items, '收入');
    const s = [o ? '− ' + fmt(o) : '', i ? '+ ' + fmt(i) : ''].filter(Boolean).join('　');
    return '<section style="display:flex;flex-direction:column"><div style="position:relative;display:flex;align-items:baseline;justify-content:space-between;padding-bottom:6px">' +
      '<h2 style="font-size:17px">' + m + '/' + dd + '　週' + week[new Date(y, m - 1, dd).getDay()] + '</h2><span class="num mute" style="font-size:16px">' + s + '</span>' +
      '<svg style="position:absolute;left:0;bottom:0;width:100%;height:6px;overflow:visible" viewBox="0 0 342 6" preserveAspectRatio="none" aria-hidden="true"><path d="' + D.wob([[0, 3], [90, 2], [180, 4], [260, 2], [342, 3]], 70 + gi, 1.4) + '" fill="none" stroke="#253158" stroke-width="1.8" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg></div>' +
      g.items.map((r) => '<button type="button" class="entry" data-act="open" data-row="' + r.row + '" aria-expanded="' + (S.open === r.row) + '">' + entryRow(r, false) + '</button>' + (S.open === r.row ? editor(r) : '')).join('') +
      '</section>';
  }).join('');

  return '<header style="padding:20px 24px 10px;display:flex;flex-direction:column;gap:12px">' +
    '<div style="display:flex;align-items:baseline;justify-content:space-between"><h1>明細</h1><span class="num mute" style="font-size:17px">' + S.y + ' / ' + S.m + '</span></div>' +
    '<div class="grid3" role="group" aria-label="篩選收支">' + tabs + '</div>' +
    '<p style="font-size:14px;color:#3B3631">' + esc(summary) + '</p></header>' +
    '<div class="scroll"><div style="padding:0 24px 28px;display:flex;flex-direction:column;gap:18px">' +
    (groups || '<p class="mute" style="text-align:center;padding:24px 0">' + (S.loaded ? '這個月還沒有半筆。' : '小鎮開門中…') + '</p>') +
    '<button type="button" class="ghost mute" data-act="prev" style="font-size:13px;color:#625950">— 這個月就到這裡，再往前是' + prevName + ' —</button>' +
    '</div></div>';
}

// 點一筆就在下面打開，可以改店名、分類、從哪裡付，或刪掉
function editor(r) {
  const e = S.edit;
  const srcs = S.accounts.map((a) => a.name);
  if (srcs.indexOf(e.source) < 0) srcs.push(e.source);
  const cats = r.type === '轉帳' ? [] : (CATS[r.type] || CATS.支出);
  return '<div class="editor">' +
    '<div class="field"><label for="edMerchant">' + (r.type === '收入' ? '誰給的／什麼錢' : r.type === '轉帳' ? '說明' : '花在哪') + '</label><input id="edMerchant" class="box" value="' + esc(e.merchant) + '" autocomplete="off"></div>' +
    (cats.length ? '<div class="field"><span class="legend">分類</span><div class="grid3">' + cats.map((c, i) => '<button type="button" class="chip" data-act="edCat" data-v="' + esc(c) + '" aria-pressed="' + (e.category === c) + '" style="padding:0 4px;' + chipStyle(i) + '">' + esc(c) + '</button>').join('') + '</div></div>' : '') +
    (r.type !== '轉帳' ? '<div class="field"><span class="legend">' + (r.type === '收入' ? '進哪裡' : '從哪裡付') + '</span><div class="wrap">' + srcs.map((s, i) => '<button type="button" class="chip" data-act="edSrc" data-v="' + esc(s) + '" aria-pressed="' + (e.source === s) + '" style="' + chipStyle(i + 1) + '">' + esc(s) + '</button>').join('') + '</div></div>' : '') +
    (r.raw ? '<p class="raw">原始通知：' + esc(r.raw) + '</p>' : '') +
    '<div style="display:flex;gap:8px;justify-content:space-between;align-items:center">' +
    '<button type="button" class="ghost" data-act="del" style="color:#A8432C;padding:0 4px">' + (S.confirmDel ? '真的要刪？再按一次' : '刪掉這筆') + '</button>' +
    '<span style="display:flex;gap:4px"><button type="button" class="ghost" data-act="close">算了</button>' +
    '<button type="button" class="btn" data-act="saveEdit" style="height:42px;padding:0 18px;font-size:16px;font-weight:400">存起來</button></span></div></div>';
}

function viewAdd() {
  const A = S.add, T = A.type, inc = T === '收入';
  const ink = INK[T];
  const tabs = ['支出', '收入'].map((k, i) => '<button type="button" class="chip" data-act="addType" data-v="' + k + '" aria-pressed="' + (T === k) + '" style="' + chipStyle(i) + '">' + k + '</button>').join('');
  const cats = CATS[T].map((k, i) => '<button type="button" class="chip" data-act="addCat" data-v="' + k + '" aria-pressed="' + (A.cat === k) + '" style="padding:0 4px;' + chipStyle(i) + '">' + k + '</button>').join('');
  const names = S.accounts.length ? S.accounts.map((a) => a.name) : ['現金'];
  const srcs = names.map((k, i) => '<button type="button" class="chip" data-act="addSrc" data-v="' + esc(k) + '" aria-pressed="' + (A.src === k) + '" style="' + chipStyle(i + 1) + '">' + esc(k) + '</button>').join('');
  const acc = A.acc;
  const accForm = A.adding ? '<div class="card" style="margin-top:4px;padding:12px 14px 14px;border-width:1.8px;transform:rotate(-.4deg);display:flex;flex-direction:column;gap:10px">' +
    '<div class="field" style="gap:4px"><label for="accName">帳戶名稱</label><input id="accName" class="box" placeholder="例如：旅遊基金" value="' + esc(acc.name) + '" maxlength="20" autocomplete="off"></div>' +
    '<div class="field" style="gap:4px"><label for="accTail">帳號或卡號末碼（選填）</label><input id="accTail" class="box num" inputmode="numeric" placeholder="例如：12345" value="' + esc(acc.tail) + '" autocomplete="off"><span class="mute" style="font-size:12px;line-height:1.5">填了末碼，銀行通知寫到這個末碼時，就會自動記成這個帳戶。</span></div>' +
    '<div class="field" style="gap:4px"><label for="accBal">' + (acc.card ? '還沒繳的金額' : '目前餘額') + '</label><input id="accBal" class="box num" inputmode="numeric" placeholder="例如：20000" value="' + esc(acc.bal) + '" autocomplete="off"><span class="mute" style="font-size:12px;line-height:1.5">填一次就好，之後每筆收入、支出會自動加減。信用卡就填還沒繳的金額。</span></div>' +
    '<button type="button" class="chip" data-act="accCard" aria-pressed="' + acc.card + '" style="align-self:flex-start;' + chipStyle(2) + '">這是信用卡</button>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="ghost" data-act="accClose">算了</button><button type="button" class="btn" data-act="accSave" style="height:42px;padding:0 18px;font-size:16px;font-weight:400"' + (A.busy ? ' disabled' : '') + '>加進去</button></div></div>' : '';

  return '<form class="scroll" id="addForm" style="margin:0" autocomplete="off"><div class="pad">' +
    '<header style="display:flex;align-items:center;justify-content:center"><h1 style="font-size:22px;transform:none;display:flex;align-items:center;gap:6px">手記一筆<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#253158" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 19.4 L5.6 15.2 L15.8 4.8 L19.3 8.2 L9 18.5 Z M14.1 6.6 L17.5 9.9 M4.6 19.4 L8.8 18.4"/></svg></h1></header>' +
    '<div class="grid2" role="group" aria-label="支出或收入">' + tabs + '</div>' +
    '<div class="field">' + (inc ? '' : '<label for="amt">多少錢</label>') +
    '<div style="display:flex;align-items:baseline;gap:8px"><span class="num" style="font-size:26px;color:' + ink + '">' + (inc ? '+' : '−') + ' NT$</span>' +
    '<input id="amt" inputmode="decimal" placeholder="0" aria-label="金額" value="' + esc(A.amount) + '" style="flex:1;height:56px;border:none;background:transparent;font:400 46px var(--num);color:' + ink + ';padding:0;width:100%"></div>' + svgLine(D.hline(201), 2) + '</div>' +
    '<div class="field">' + (inc ? '' : '<label for="who">花在哪</label>') +
    '<input id="who" class="bare" aria-label="' + (inc ? '誰給的／什麼錢' : '花在哪') + '" placeholder="' + (inc ? '例如：媽媽給的紅包' : '例如：巷口麵攤') + '" value="' + esc(A.merchant) + '" maxlength="60">' + svgLine(D.hline(202)) + '</div>' +
    '<fieldset style="margin:0;padding:0;border:none;display:flex;flex-direction:column;gap:8px"><legend class="legend" style="padding:0;margin-bottom:8px">分類</legend><div class="grid3">' + cats + '</div></fieldset>' +
    '<fieldset style="margin:0;padding:0;border:none;display:flex;flex-direction:column;gap:8px"><legend class="legend" style="padding:0;margin-bottom:8px">從哪裡付／進哪裡</legend><div class="wrap">' + srcs +
    '<button type="button" data-act="accOpen" aria-expanded="' + A.adding + '" style="height:44px;padding:0 14px;font:400 16px var(--hand);color:#253158;background:transparent;border:1.5px dashed rgba(37,49,88,.7);border-radius:9px 15px 8px 16px / 15px 8px 16px 9px">＋ 新增帳戶</button></div>' + accForm + '</fieldset>' +
    '<div class="field"><label for="whenDate">什麼時候</label><div style="display:flex;gap:16px;align-items:center">' +
    '<input id="whenDate" class="bare num" type="date" value="' + esc(A.when.slice(0, 10)) + '" style="font:400 19px var(--num);flex:1.4">' +
    '<input id="whenTime" class="bare num" inputmode="numeric" aria-label="幾點幾分（24 小時制）" placeholder="14:30" maxlength="5" value="' + esc(A.when.slice(11, 16)) + '" style="font:400 19px var(--num);flex:1">' +
    '</div>' + svgLine(D.hline(203)) + '</div>' +
    (A.saved ? '<p class="note ok" role="status">' + esc(A.saved) + '</p>' : '') +
    '<button type="submit" class="btn" style="height:54px;flex:none;font-size:19px;transform:rotate(-.8deg)"' + (A.busy ? ' disabled' : '') + '>' + (A.busy ? '記錄中…' : '記下來') + '</button>' +
    '</div></form>';
}

function viewStats() {
  const T = S.statType, inc = T === '收入', sel = S.statSel;
  const rows = monthRows().filter((r) => r.type === T);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const by = {};
  rows.forEach((r) => { by[r.category] = (by[r.category] || 0) + r.amount; });
  const cats = Object.keys(by).map((k) => ({ k, v: by[k] })).sort((a, b) => b.v - a.v);
  const maxW = Math.max(80, Math.min(170, (Math.min(innerWidth, 480) - 48) - 64 - 110));
  const bars = cats.map((c, i) => {
    const w = Math.max(10, Math.round(maxW * c.v / cats[0].v)), on = sel === c.k, pct = Math.round(c.v / total * 100);
    return '<button type="button" class="bar" data-act="statSel" data-v="' + esc(c.k) + '" aria-pressed="' + on + '" aria-label="' + esc(c.k + ' NT$' + fmt(c.v) + '，佔 ' + pct + '%') + '">' +
      '<span style="font-size:15px;font-weight:' + (on ? 700 : 400) + '">' + esc(c.k) + '</span><span style="display:flex;align-items:center;gap:8px">' +
      '<svg width="' + (w + 4) + '" height="24" viewBox="-2 -2 ' + (w + 4) + ' 26" aria-hidden="true"><path d="' + D.box(0, 2, w, 18, 30 + i) + '" fill="' + D.ramp(c.v / cats[0].v, inc) + '" stroke="#253158" stroke-width="' + (on ? 3 : 1.8) + '" stroke-linejoin="round"/></svg>' +
      '<span class="num" style="font-size:17px;white-space:nowrap">' + fmt(c.v) + '</span><span class="mute" style="font-size:12px;white-space:nowrap">' + pct + '%</span></span></button>' +
      (on ? statDetail(rows.filter((r) => r.category === c.k)) : '');
  }).join('');
  const note = !cats.length ? '這個月還沒有' + T + '。' : sel && by[sel] ? '' : '點一下長條，看那一類花在哪裡。';
  const bs = {};
  rows.forEach((r) => { bs[r.source] = (bs[r.source] || 0) + r.amount; });
  const srcList = Object.keys(bs).map((k) => ({ k, v: bs[k] })).sort((a, b) => b.v - a.v);
  const srcMax = Math.max(70, maxW - 30);
  const srcs = srcList.map((s, i) => {
    const w = Math.max(10, Math.round(srcMax * s.v / srcList[0].v));
    return '<div style="min-height:40px;display:grid;grid-template-columns:104px minmax(0,1fr);align-items:center;gap:8px"><span style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(s.k) + '</span><span style="display:flex;align-items:center;gap:8px">' +
      '<svg width="' + (w + 4) + '" height="20" viewBox="-2 -2 ' + (w + 4) + ' 22" aria-hidden="true" style="overflow:visible;flex:none"><path d="' + D.box(0, 2, w, 15, 80 + i) + '" fill="' + D.ramp(s.v / srcList[0].v, inc) + '" stroke="#253158" stroke-width="1.8" stroke-linejoin="round"/></svg>' +
      '<span class="num" style="font-size:17px;white-space:nowrap">' + fmt(s.v) + '</span></span></div>';
  }).join('');

  // 總資產
  const bal = S.accounts.map((a) => ({ a, v: balanceOf(a) }));
  const assets = bal.reduce((x, b) => x + (b.v || 0), 0);
  const missing = bal.filter((b) => b.v == null).length;
  const accts = bal.map((b) => {
    const on = S.balEdit === b.a.name, label = b.a.card ? b.a.name + ' 未繳' : b.a.name;
    const v = b.v == null ? '還沒填' : (b.v < 0 ? '− ' : '') + fmt(Math.abs(b.v));
    return '<button type="button" class="acct" data-act="balEdit" data-v="' + esc(b.a.name) + '" aria-expanded="' + on + '" aria-label="' + esc(label + ' 餘額 ' + v + '，點一下修改') + '">' +
      '<span style="font-size:13px;color:#3B3631;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(label) + '</span>' +
      '<span class="' + (b.v == null ? 'mute' : 'num') + '" style="font-size:' + (b.v == null ? 12 : 16) + 'px;white-space:nowrap;color:' + (b.v != null && b.v < 0 ? '#A8432C' : b.v == null ? '#625950' : '#253158') + '">' + esc(v) + '</span></button>';
  }).join('');
  const cur = bal.filter((b) => b.a.name === S.balEdit)[0];
  const editBox = cur ? '<div style="display:flex;align-items:flex-end;gap:8px;margin-top:4px"><div class="field" style="flex:1;gap:4px">' +
    '<label for="balInput" style="font-size:13px">' + esc(cur.a.name) + (cur.a.card ? ' 還沒繳多少' : ' 現在有多少') + '</label>' +
    '<input id="balInput" class="box num" inputmode="numeric" value="' + esc(S.balText) + '" autocomplete="off"></div>' +
    '<button type="button" class="btn" data-act="balSave" style="height:42px;padding:0 14px;font-size:15px;font-weight:400">存起來</button></div>' : '';

  const tabs = ['支出', '收入'].map((k, i) => '<button type="button" class="chip" data-act="statType" data-v="' + k + '" aria-pressed="' + (T === k) + '" style="border-width:2px;border-color:#253158;' + chipStyle(i) + '">' + k + '</button>').join('');

  return '<div class="scroll"><div class="pad" style="padding-top:20px;padding-bottom:40px;gap:20px">' +
    '<header style="display:flex;flex-direction:column;gap:14px"><div style="display:flex;align-items:baseline;justify-content:space-between"><h1>統計</h1><span class="num mute" style="font-size:17px">' + S.y + ' / ' + S.m + '</span></div>' +
    '<section class="card" aria-label="總資產" style="padding:14px 18px;transform:rotate(-.5deg);display:flex;flex-direction:column;gap:6px">' + sketch(91) +
    '<span style="font-size:15px;color:#3B3631">總資產</span><span class="num" style="font-size:40px;line-height:1;color:' + (assets < 0 ? '#A8432C' : '#253158') + '">' + (assets < 0 ? '− ' : '') + 'NT$ ' + fmt(Math.abs(assets)) + '</span>' +
    '<div class="grid2" style="gap:0 16px;margin-top:6px;padding-top:8px;border-top:1.5px dashed rgba(37,49,88,.4)">' + accts + '</div>' + editBox +
    '<span class="mute" style="font-size:12px">' + (missing ? '還有 ' + missing + ' 個帳戶沒填餘額，點一下帳戶就能填。' : '點一下帳戶可以改餘額。') + '</span></section>' +
    '<div class="grid2" role="group" aria-label="看支出或收入">' + tabs + '</div></header>' +
    '<section aria-label="依分類" style="display:flex;flex-direction:column;gap:4px"><div style="display:flex;align-items:baseline;justify-content:space-between;padding-bottom:4px"><h2>' + (inc ? '錢從哪來的' : '錢花去哪了') + '</h2><span class="num" style="font-size:17px">NT$ ' + fmt(total) + '</span></div>' +
    bars + (note ? '<div class="note" style="margin-top:8px;transform:rotate(.6deg)">' + esc(note) + '</div>' : '') + '</section>' +
    (srcs ? '<section aria-label="依來源" style="display:flex;flex-direction:column;gap:4px"><h2 style="margin-bottom:4px">' + (inc ? '回到哪個口袋' : '從哪個口袋出去') + '</h2>' + srcs + '</section>' : '') +
    '</div></div>';
}

// 統計頁點了長條：就在那條下面打開，列出這一類的筆數、平均和最大的幾筆
function statDetail(items) {
  items = items.slice().sort((a, b) => b.amount - a.amount);
  const total = items.reduce((a, r) => a + r.amount, 0);
  const top = items.slice(0, 5);
  return '<div class="note" style="margin:2px 0 8px;transform:rotate(.4deg);display:flex;flex-direction:column;gap:2px">' +
    '<span>' + items.length + ' 筆' + (items.length > 1 ? '，平均 NT$ ' + fmt(total / items.length) : '') + '</span>' +
    top.map((r) => '<span style="display:flex;justify-content:space-between;gap:12px;font-size:14px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(md(r) + ' ' + r.merchant) + '</span><span class="num" style="font-size:16px;white-space:nowrap">' + fmt(r.amount) + '</span></span>').join('') +
    (items.length > top.length ? '<span class="mute" style="font-size:13px">還有 ' + (items.length - top.length) + ' 筆比較小的</span>' : '') +
    '</div>';
}

function viewWelcome() {
  const G = D.guard(), W = S.welcome;
  return '<div class="scroll"><div style="min-height:100%;padding:40px 32px calc(40px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:22px">' +
    '<svg width="160" height="196" viewBox="22 0 136 166" style="overflow:visible;flex:none" aria-hidden="true">' +
    '<path d="' + G.face + '" fill="#FBF6EA" stroke="#253158" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="' + G.body + '" fill="none" stroke="#253158" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="' + G.sketch + '" fill="none" stroke="#3B3631" stroke-width="1.1" stroke-opacity=".5" stroke-linecap="round"/>' +
    '<path d="' + G.nose + '" fill="#E9B949" stroke="#253158" stroke-width="1.8"/><path d="' + G.bell + '" fill="#E9B949" stroke="#253158" stroke-width="1.8"/>' +
    '<circle cx="72" cy="81" r="2.3" fill="#253158"/><circle cx="89" cy="81" r="2.3" fill="#253158"/>' +
    '<path d="' + G.ground + '" fill="none" stroke="#253158" stroke-width="2" stroke-linecap="round"/></svg>' +
    '<div style="text-align:center;display:flex;flex-direction:column;gap:8px"><h1>站住！哪位？</h1><p style="font-size:15px;line-height:1.7;color:#3B3631">我是小鎮門口的守衛，<br>請出示通關密語（secret）。</p></div>' +
    '<form id="secForm" class="card" aria-label="輸入 secret" style="width:100%;padding:16px;transform:rotate(-.5deg);display:flex;flex-direction:column;gap:12px">' + sketch(51) +
    '<label for="sec" style="font-size:14px;color:#625950">通關密語</label>' +
    '<input id="sec" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" style="height:46px;padding:0 12px;border:1.5px solid rgba(37,49,88,.6);border-radius:6px 12px 5px 11px / 11px 5px 12px 6px;background:#F4EDDC;font:400 17px var(--num);color:#253158;width:100%">' +
    '<button type="submit" class="btn"' + (W.busy ? ' disabled' : '') + '>' + (W.busy ? '守衛在看…' : '是我啦') + '</button>' +
    (W.ok ? '<a href="#town" data-act="enter" style="font-size:15px;color:#46632F">' + esc(W.msg) + '</a>' : W.msg ? '<p role="alert" style="font-size:15px;color:#A8432C">' + esc(W.msg) + '</p>' : '') +
    '</form>' +
    '<p style="margin-top:auto;font-size:13px;line-height:1.7;color:#625950;text-align:center">密語換了的話，我會再攔你一次。</p>' +
    '</div></div>';
}

// 只改有變的地方，沒變的按鈕和輸入框留在原位（整頁重做的話，正按著的按鈕會消失，鍵盤也會閃）
function morph(from, to) {
  let a = from.firstChild, b = to.firstChild;
  while (b) {
    const nextB = b.nextSibling;
    if (!a) { from.appendChild(b); b = nextB; continue; }
    const nextA = a.nextSibling;
    if (a.nodeName !== b.nodeName || (a.id || '') !== (b.id || '')) from.replaceChild(b, a);
    else if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; }
    else {
      if (!a.isEqualNode(b)) {
        [...a.attributes].forEach((x) => { if (!b.hasAttribute(x.name)) a.removeAttribute(x.name); });
        [...b.attributes].forEach((x) => { if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value); });
        morph(a, b);
      }
      if (a.nodeName === 'INPUT' && a.value !== b.value) a.value = b.value;
    }
    a = nextA; b = nextB;
  }
  while (a) { const n = a.nextSibling; a.remove(); a = n; }
}

function render() {
  owed = false;
  const app = $('app');
  const sc = app.querySelector('.scroll'), top = sc ? sc.scrollTop : 0;
  const t = document.createElement('template');
  if (!S.secret || S.view === 'welcome') t.innerHTML = viewWelcome();
  else t.innerHTML = (S.view === 'list' ? viewList() : S.view === 'add' ? viewAdd() : S.view === 'stats' ? viewStats() : viewTown()) + navBar();
  morph(app, t.content);
  const sc2 = app.querySelector('.scroll');
  if (sc2) sc2.scrollTop = render.keepScroll ? top : 0;
  render.keepScroll = true;
}

// 背景更新用 paint：手指還按著就先等一下，免得那一下按到別的東西
let touching = false, owed = false, touchTimer;
function paint() { if (touching) owed = true; else render(); }
document.addEventListener('pointerdown', () => { touching = true; clearTimeout(touchTimer); }, true);
['pointerup', 'pointercancel'].forEach((ev) => document.addEventListener(ev, () => {
  clearTimeout(touchTimer);
  touchTimer = setTimeout(() => { touching = false; if (owed) render(); }, 300);
}, true));
// iPhone 要有這個，按下去的變色（:active）才會出現
document.addEventListener('touchstart', () => {}, { passive: true });

function go(view) {
  const v = ['town', 'list', 'add', 'stats'].indexOf(view) >= 0 ? view : 'town';
  if (S.view !== v) { S.view = v; S.open = null; S.balEdit = null; render.keepScroll = false; }
  render();
}

// ───────── 按鈕 ─────────
function shiftMonth(n) {
  let m = S.m + n, y = S.y;
  if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
  S.m = m; S.y = y; S.open = null; S.statSel = null; render.keepScroll = false;
  render();
}

const leaving = []; // 正在刪、還沒收到後端回覆的
const ACTIONS = {
  prev: () => shiftMonth(-1),
  next: () => shiftMonth(1),
  filter: (v) => { S.listFilter = v; S.open = null; render(); },
  open: (v) => {
    const row = +v;
    if (S.open === row) { S.open = null; } else {
      const r = S.rows.filter((x) => x.row === row)[0];
      if (!r) return;
      S.open = row; S.confirmDel = false; S.edit = { merchant: r.merchant, category: r.category, source: r.source };
    }
    render();
  },
  close: () => { S.open = null; render(); },
  edCat: (v) => { S.edit.category = v; render(); },
  edSrc: (v) => { S.edit.source = v; render(); },
  // 存檔和刪除：畫面先改，後端在背後慢慢存；沒存成就改回來
  saveEdit: async () => {
    const r = S.rows.filter((x) => x.row === S.open)[0];
    if (!r) return;
    const old = { merchant: r.merchant, category: r.category, source: r.source };
    const now = { merchant: S.edit.merchant.trim() || r.merchant, category: S.edit.category, source: S.edit.source };
    Object.assign(r, now); S.open = null;
    toast('存檔中…', true); render();
    try {
      await mutate(() => Object.assign({ action: 'update', row: r.row, time: r.time, amount: r.amount }, now), (d) => Object.assign(r, d.entry));
      toast('改好了');
    } catch (e) { Object.assign(r, old); toast('沒存成：' + e.message); }
    paint();
  },
  del: async () => {
    if (!S.confirmDel) { S.confirmDel = true; render(); return; }
    const r = S.rows.filter((x) => x.row === S.open)[0];
    if (!r) return;
    S.rows = S.rows.filter((x) => x !== r); S.open = null; leaving.push(r);
    toast('刪除中…', true); render();
    try {
      await mutate(() => ({ action: 'delete', row: r.row, time: r.time, amount: r.amount }), () => {
        // 試算表少了一列，下面的列號都往上移一格
        S.rows.concat(leaving).forEach((x) => { if (x !== r && x.row > r.row) x.row--; });
        if (S.open > r.row) S.open--;
      });
      toast('刪掉了');
    } catch (e) { S.rows.push(r); toast('沒刪成：' + e.message); }
    leaving.splice(leaving.indexOf(r), 1);
    paint();
  },
  addType: (v) => { S.add.type = v; S.add.cat = CATS[v][0]; S.add.saved = ''; render(); },
  addCat: (v) => { S.add.cat = v; S.add.saved = ''; render(); },
  addSrc: (v) => { S.add.src = v; S.add.saved = ''; render(); },
  accOpen: () => { S.add.adding = !S.add.adding; render(); },
  accClose: () => { S.add.adding = false; render(); },
  accCard: () => { S.add.acc.card = !S.add.acc.card; render(); },
  accSave: async () => {
    const a = S.add.acc, name = a.name.trim();
    if (!name) { toast('帳戶要取個名字'); return; }
    S.add.busy = true; render();
    try {
      const d = await mutate(() => ({ action: 'account', name, tails: a.tail, card: a.card, balance: a.bal === '' ? undefined : a.bal }));
      S.accounts = d.accounts; S.add.src = name; S.add.adding = false; S.add.acc = { name: '', tail: '', bal: '', card: false };
      toast('「' + name + '」加進去了');
    } catch (e) { toast(e.message); }
    S.add.busy = false; paint();
  },
  statType: (v) => { S.statType = v; S.statSel = null; render(); },
  statSel: (v) => { S.statSel = S.statSel === v ? null : v; render(); },
  balEdit: (v) => {
    S.balEdit = S.balEdit === v ? null : v;
    const a = S.accounts.filter((x) => x.name === S.balEdit)[0], b = a ? balanceOf(a) : null;
    S.balText = b == null ? '' : String(Math.abs(Math.round(b)));
    render();
    if (S.balEdit && $('balInput')) $('balInput').focus();
  },
  balSave: async () => {
    const name = S.balEdit, raw = S.balText, v = Number(raw.replace(/[^\d.-]/g, ''));
    if (raw.trim() === '' || isNaN(v)) { toast('填個數字吧'); return; }
    const a = S.accounts.filter((x) => x.name === name)[0];
    if (!a) return;
    const old = { balance: a.balance, since: a.since };
    a.balance = a.card ? -Math.abs(v) : v; a.since = new Date().toISOString(); S.balEdit = null;
    toast('存檔中…', true); render();
    try {
      await mutate(() => ({ action: 'account', name, balance: v }), (d) => { if (S.pending === 1) S.accounts = d.accounts; });
      toast(name + ' 的餘額存好了');
    } catch (e) { Object.assign(a, old); toast('沒存成：' + e.message); }
    paint();
  },
  enter: () => { S.view = 'town'; S.welcome = { msg: '', ok: false, busy: false }; render.keepScroll = false; render(); },
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  if (el.tagName !== 'A') ev.preventDefault();
  fn(el.dataset.v != null ? el.dataset.v : el.dataset.row);
});

// 輸入框的字先記在狀態裡，重畫時才不會不見
document.addEventListener('input', (ev) => {
  const t = ev.target, A = S.add;
  if (t.id === 'amt') A.amount = t.value;
  else if (t.id === 'who') A.merchant = t.value;
  else if (t.id === 'whenDate') A.when = (t.value || nowLocal().slice(0, 10)) + A.when.slice(10);
  else if (t.id === 'whenTime') {
    // 只打數字也可以：2130 → 21:30
    const digits = t.value.replace(/\D/g, '').slice(0, 4);
    const v = digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
    if (t.value !== v) t.value = v;
    A.when = A.when.slice(0, 11) + v;
  }
  else if (t.id === 'accName') A.acc.name = t.value;
  else if (t.id === 'accTail') A.acc.tail = t.value;
  else if (t.id === 'accBal') A.acc.bal = t.value;
  else if (t.id === 'edMerchant') S.edit.merchant = t.value;
  else if (t.id === 'balInput') S.balText = t.value;
  else return;
  if (A.saved && (t.id === 'amt' || t.id === 'who')) A.saved = '';
});

document.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (ev.target.id === 'secForm') {
    const sec = ($('sec').value || '').trim();
    if (!sec) { S.welcome.msg = '密語是空的喔。'; render(); return; }
    S.welcome = { msg: '', ok: false, busy: true }; render();
    try {
      const d = await load(sec);
      if (d.ok) {
        S.secret = sec; store.set(K_SECRET, sec);
        S.rows = d.rows; S.accounts = d.accounts || []; S.guard = d.guard || null; S.loaded = true; S.lastLoad = Date.now();
        store.set(K_CACHE, JSON.stringify({ rows: S.rows, accounts: S.accounts, guard: S.guard }));
        const n = monthRows().filter((r) => r.type !== '轉帳').length;
        S.view = 'welcome';
        S.welcome = { msg: '原來是你！這個月有 ' + n + ' 筆 → 進小鎮', ok: true, busy: false };
      } else {
        S.welcome = { msg: d.error === '驗證失敗' ? '不對喔，再想一想。' : '守衛看不懂：' + d.error, ok: false, busy: false };
      }
    } catch (e) {
      S.welcome = { msg: '連不上小鎮，等一下再試試。', ok: false, busy: false };
    }
    render();
    return;
  }
  if (ev.target.id === 'addForm') {
    const A = S.add;
    const amount = Number(String(A.amount).replace(/[,\s]/g, ''));
    if (!(amount > 0)) { toast('先填金額'); $('amt') && $('amt').focus(); return; }
    A.busy = true; render();
    try {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{1,2}):(\d{2})$/.exec(A.when);
      if (!m || +m[2] > 23 || +m[3] > 59) { A.busy = false; render(); toast('時間看不懂，要像 21:30 這樣'); return; }
      const time = m[1] + 'T' + pad2(m[2]) + ':' + m[3] + ':00+08:00';
      const body = { amount, merchant: A.merchant.trim(), category: A.cat, type: A.type, source: A.src, raw: 'App 手記', time };
      const d = await mutate(() => body);
      A.amount = ''; A.merchant = ''; A.when = nowLocal();
      A.saved = A.type === '支出' ? '記好了！小鎮那邊會多一點點。' : '記好了！錢錢回家了。';
      toast(d.message || '記好了');
    } catch (e) { toast(e.message); }
    A.busy = false; paint();
  }
});

addEventListener('hashchange', () => {
  if (location.hash === '#town' && S.view === 'welcome') S.view = 'town';
  go(location.hash.slice(1));
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(false); });

// ───────── 開始 ─────────
S.view = location.hash ? location.hash.slice(1) : 'town';
if (['town', 'list', 'add', 'stats'].indexOf(S.view) < 0) S.view = 'town';
render();
refresh(true);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
