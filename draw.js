// 手繪線條：同一個 seed 每次畫出來都一樣，所以畫面重畫時線不會亂跳。
// 從 mockup 搬過來的，數字不要亂改，不然房子、守衛會長得不一樣。
const Draw = {
  rnd(seed) {
    let s = seed % 2147483647; if (s <= 0) s += 2147483646;
    return () => { s = s * 16807 % 2147483647; return (s - 1) / 2147483646; };
  },
  wob(pts, seed, amp) {
    const r = this.rnd(seed), a = amp == null ? 1.6 : amp;
    const j = (v) => (v + (r() - 0.5) * a).toFixed(1);
    let d = 'M' + j(pts[0][0]) + ' ' + j(pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      const mx = (p[0] + q[0]) / 2 + (r() - 0.5) * a * 1.6, my = (p[1] + q[1]) / 2 + (r() - 0.5) * a * 1.6;
      d += ' Q' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + j(q[0]) + ' ' + j(q[1]);
    }
    return d;
  },
  shaky(pts, seed, amp, seg) {
    const r = this.rnd(seed * 3 + 1), out = [pts[0]], s = seg || 12;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.sqrt(dx * dx + dy * dy) || 1;
      const n = Math.max(1, Math.ceil(len / s)), nx = -dy / len, ny = dx / len;
      for (let k = 1; k <= n; k++) {
        const t = k / n, o = k === n ? 0 : (r() - 0.5) * amp;
        out.push([p[0] + dx * t + nx * o, p[1] + dy * t + ny * o]);
      }
    }
    return this.wob(out, seed, amp * 0.5);
  },
  blob(cx, cy, rx, ry, seed, amp) {
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16 * Math.PI * 2; pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
    return this.shaky(pts, seed, amp, 8) + ' Z';
  },
  ring(cx, cy, rad, seed) {
    const r = this.rnd(seed), start = r() * 6.28, pts = [];
    for (let i = 0; i <= 17; i++) {
      const t = start + i / 16 * 6.283, rr = rad + (r() - 0.5) * rad * 0.1;
      pts.push([cx + Math.cos(t) * rr, cy + Math.sin(t) * rr]);
    }
    return this.wob(pts, seed + 7, rad * 0.05);
  },
  dot(cx, cy, r) {
    return 'M' + (cx - r).toFixed(1) + ' ' + cy.toFixed(1) + ' a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0 a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0';
  },
  petal(x, y, t, len) {
    const c = Math.cos(t), s = Math.sin(t), w = len * 0.45;
    const tx = x + c * len, ty = y + s * len, nx = -s * w, ny = c * w, mx = x + c * len * 0.5, my = y + s * len * 0.5;
    return 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + ' Q' + (mx + nx).toFixed(1) + ' ' + (my + ny).toFixed(1) + ' ' + tx.toFixed(1) + ' ' + ty.toFixed(1) +
      ' Q' + (mx - nx).toFixed(1) + ' ' + (my - ny).toFixed(1) + ' ' + x.toFixed(1) + ' ' + y.toFixed(1) + ' Z';
  },
  cloud(x, y, rs) {
    let d = 'M' + x + ' ' + y, cx = x;
    rs.forEach((r) => { d += ' a' + r + ' ' + r + ' 0 0 1 ' + (2 * r) + ' 0'; cx += 2 * r; });
    return d + ' Q' + ((x + cx) / 2) + ' ' + (y + 5) + ' ' + x + ' ' + y + ' Z';
  },
  box(x, y, w, h, seed) { return this.wob([[x, y + h], [x, y], [x + w, y], [x + w, y + h], [x, y + h]], seed, 1.3) + ' Z'; },
  cardSketch(seed) { return this.wob([[1, 2], [99, 0], [100, 98], [0, 100], [1, 2]], seed, 0.9); },
  hline(seed, amp) { return this.wob([[0, 4], [85, 3], [170, 5], [255, 3], [342, 4]], seed, amp == null ? 1.4 : amp); },

  // 支出用橘黃、收入用綠色；比例越大顏色越深，但不會深到變黑
  ramp(t, income) {
    const stops = income ? [[220, 234, 196], [164, 200, 124], [104, 152, 72], [58, 98, 40]] : [[248, 228, 168], [242, 190, 92], [226, 138, 46], [184, 86, 26]];
    const x = Math.sqrt(Math.max(0, Math.min(1, t))) * 3, i = Math.min(2, Math.floor(x)), f = x - i, a = stops[i], b = stops[i + 1];
    return 'rgb(' + a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(', ') + ')';
  },

  // 四季的天空：1–3 月櫻花、4–6 月毛毛雨、7–9 月大太陽、10–12 月下雪
  sky(m) {
    const r = this.rnd(700 + m);
    const out = { birds: '', skyA: '', skyB: '', skyLine: '', skyAFill: 'none', skyBFill: 'none', skyAW: 1.2, skyBW: 1.2, skyLineW: 1.6, skyLineOp: 1 };
    let i, x, y;
    if (m <= 3) {
      const branch = this.shaky([[352, 4], [302, 16], [246, 24]], 701, 1.6, 10) + ' ' + this.shaky([[304, 15], [284, 36]], 702, 1, 8) + ' ' + this.shaky([[274, 20], [258, 5]], 703, 1, 8);
      let flowers = '';
      [[324, 10], [306, 20], [288, 32], [281, 39], [262, 8], [250, 26], [296, 9], [336, 5], [270, 22]].forEach((p, k) => {
        for (let q = 0; q < 5; q++) { const t = q / 5 * 6.283 + k; flowers += this.dot(p[0] + Math.cos(t) * 3.2, p[1] + Math.sin(t) * 3.2, 2.6) + ' '; }
      });
      let petals = '';
      for (i = 0; i < 22; i++) { x = 60 + r() * 270; y = 30 + r() * 170; petals += this.petal(x, y, r() * 6.283, 5 + r() * 2) + ' '; }
      Object.assign(out, { skyLine: branch, skyLineW: 2.2, skyB: flowers, skyBFill: '#EBA9B8', skyBW: 1, skyA: petals, skyAFill: '#EBA9B8', skyAW: 1 });
    } else if (m <= 6) {
      const clouds = this.cloud(96, 30, [10, 14, 9]) + ' ' + this.cloud(226, 24, [9, 13, 11, 8]);
      let rain = '';
      for (i = 0; i < 60; i++) { x = 10 + r() * 330; y = 42 + r() * 168; rain += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + ' l-1.6 ' + (5 + r() * 2).toFixed(1) + ' '; }
      Object.assign(out, { skyA: clouds, skyAFill: '#FBF6EA', skyAW: 1.8, skyLine: rain, skyLineW: 1.3, skyLineOp: 0.6 });
    } else if (m <= 9) {
      let rays = '';
      for (i = 0; i < 12; i++) { const t = i / 12 * 6.283 + 0.2; rays += this.wob([[290 + Math.cos(t) * 29, 40 + Math.sin(t) * 29], [290 + Math.cos(t) * (i % 2 ? 37 : 42), 40 + Math.sin(t) * (i % 2 ? 37 : 42)]], 720 + i, 0.8) + ' '; }
      const heat = this.wob([[20, 70], [26, 66], [32, 70], [38, 66], [44, 70]], 731, 0.6) + ' ' + this.wob([[150, 52], [156, 48], [162, 52], [168, 48], [174, 52]], 732, 0.6);
      Object.assign(out, { skyA: this.ring(290, 40, 21, 733), skyAFill: '#E9B949', skyAW: 1.8, skyLine: rays + heat, skyLineW: 1.7,
        birds: 'M34 30 Q39 24 44 30 Q49 24 54 30 M70 18 Q73 14 77 18 Q80 14 84 18' });
    } else {
      let flakes = '', stars = '';
      for (i = 0; i < 52; i++) {
        x = 8 + r() * 330; y = 6 + r() * 200;
        if (i % 3) flakes += this.dot(x, y, 2 + r() * 1.4) + ' ';
        else for (let q = 0; q < 3; q++) { const a = q / 3 * 3.1416 + 0.3; stars += 'M' + (x - Math.cos(a) * 3.5).toFixed(1) + ' ' + (y - Math.sin(a) * 3.5).toFixed(1) + ' L' + (x + Math.cos(a) * 3.5).toFixed(1) + ' ' + (y + Math.sin(a) * 3.5).toFixed(1) + ' '; }
      }
      const mound = this.shaky([[-6, 220], [-6, 214], [60, 210], [130, 213], [200, 208], [270, 212], [348, 209], [348, 220]], 741, 1.6, 12);
      Object.assign(out, { skyA: mound, skyAFill: '#FBF6EA', skyAW: 1.6, skyB: flakes, skyBFill: '#FBF6EA', skyBW: 1.1, skyLine: stars, skyLineW: 1.2, skyLineOp: 0.8 });
    }
    return out;
  },

  // 一個分類一棟房子，花越多越高。i 決定屋頂樣式和歪的方向。
  house(label, amount, i, maxV) {
    const r = this.rnd(101 + i * 37);
    const w = 38, h = Math.round(30 + 104 * Math.sqrt(amount / maxV)), H = h + 20;
    const lean = (r() - 0.5) * 3, lean2 = (r() - 0.5) * 3, tilt = (r() - 0.5) * 3, roof = i % 3, rot = ((r() - 0.5) * 1.6).toFixed(1);
    const L = [2, H], LT = [2 + lean, H - h], RT = [w - 2 + lean2, H - h + tilt], R = [w - 2, H];
    const pts = roof === 1 ? [L, LT, [w / 2 + (lean + lean2) / 2, H - h - 16], RT, R] : [L, LT, RT, R];
    let extra = '';
    if (roof === 2) { const cx = w * 0.6; extra = this.wob([[cx, H - h + tilt * 0.6 + 1], [cx, H - h - 9], [cx + 7, H - h - 9], [cx + 7, H - h + tilt * 0.7]], 400 + i, 1); }
    if (roof === 0) extra = this.wob([[LT[0] - 3, LT[1]], [RT[0] + 3, RT[1]]], 450 + i, 1.2);
    let win = '', lit = '';
    for (let y = H - h + 12; y < H - 28; y += 22) {
      [8, 22].forEach((x) => {
        if (r() < 0.5) {
          const p = this.wob([[x, y], [x + 8, y], [x + 8, y + 10], [x, y + 10], [x, y]], Math.floor(r() * 1000) + 1, 0.9);
          win += p + ' ';
          if (r() < 0.45) lit += p + ' Z ';
        }
      });
    }
    if (!win) { win = this.wob([[26, H - h + 6], [33, H - h + 6], [33, H - h + 15], [26, H - h + 15], [26, H - h + 6]], 77 + i, 0.8); lit = win + ' Z'; }
    return {
      w, H, rot, extra, win, lit,
      outline: this.shaky(pts, 200 + i, 1.2, 10),
      sketch: this.shaky(pts.map((q) => [q[0] + 1.4, q[1] - 1]), 300 + i, 1.8, 12),
      door: this.wob([[12, H], [12, H - 14], [21, H - 14], [21, H]], 500 + i, 1),
      label, amount,
    };
  },

  // 門口的小精靈守衛（鼻子尖尖的）
  guard() {
    const line = (pts, seed, amp) => this.shaky(pts, seed, amp == null ? 1.6 : amp, 9);
    const body = [
      line([[50, 60], [64, 34], [88, 12], [114, 16], [124, 30]], 601, 1.8),
      line([[98, 26], [112, 58]], 602),
      line([[46, 58], [80, 54], [116, 58]], 603), line([[48, 64], [80, 60], [114, 64]], 604),
      line([[59, 76], [34, 62], [58, 91]], 605, 1.2), line([[101, 76], [126, 62], [102, 91]], 606, 1.2),
      line([[64, 72], [77, 77]], 607, 0.6), line([[97, 72], [84, 77]], 608, 0.6),
      line([[68, 103], [74, 101], [80, 103]], 609, 0.6),
      line([[64, 108], [57, 144], [103, 144], [96, 108]], 610),
      line([[60, 126], [100, 126]], 611, 1), line([[76, 122], [84, 122], [84, 130], [76, 130], [76, 122]], 612, 0.6),
      line([[64, 112], [44, 104], [36, 90]], 613),
      line([[96, 112], [138, 118]], 614),
      line([[140, 34], [138, 160]], 615, 1.4),
      line([[140, 34], [133, 22], [140, 6], [147, 22], [140, 34]], 616, 0.8),
      line([[71, 144], [69, 158], [56, 160], [52, 153]], 617, 1),
      line([[89, 144], [91, 158], [104, 160], [108, 153]], 618, 1),
    ].join(' ') + ' ' + this.blob(35, 85, 6, 6, 619, 0.8);
    const sketch = [
      line([[52, 62], [66, 37], [89, 16]], 621, 2.4),
      line([[66, 111], [59, 146]], 622, 2.2), line([[98, 111], [105, 146]], 623, 2.2),
      line([[143, 40], [141, 158]], 624, 2),
    ].join(' ');
    return {
      face: this.blob(80, 84, 22, 21, 631, 1.4), body, sketch,
      nose: this.shaky([[77, 86], [99, 96], [78, 98], [77, 86]], 632, 0.7, 8) + ' Z',
      bell: this.blob(125, 35, 5, 5, 633, 0.6),
      ground: this.shaky([[22, 161], [90, 160], [156, 162]], 634, 2, 10),
    };
  },
};
