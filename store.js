/* 資料層：示範模式（localStorage）與正式模式（Firebase Firestore）用同一組介面 */
(function () {
  const FB_V = "10.12.2";
  const TZ8 = 8 * 3600 * 1000;
  const DEFAULT_STORES = [
    { id: "bnd", name: "桃園闆娘店", pool: "main", rooms: ["南", "西", "北", "中", "發", "白"] },
    { id: "ym", name: "楊梅店", pool: "sister", rooms: ["福", "祿", "壽", "喜", "財", "順", "康", "安", "旺"] },
    { id: "nk", name: "南崁店", pool: "sister", rooms: ["1條", "2條", "3條", "4條", "5條", "6條", "7條"] },
    { id: "gy", name: "觀音店", pool: "sister", rooms: ["一筒", "二筒", "三筒", "四筒", "五筒", "VIP 六筒"] }
  ];
  const DEFAULT_CFG = {
    title: "闆娘店 周年慶",
    subtitle: "自摸抽好禮",
    startAt: Date.UTC(2026, 11, 15) - TZ8,              // 12/15 00:00（台灣）
    endAt: Date.UTC(2026, 11, 21, 23, 59, 59) - TZ8,     // 12/21 23:59（台灣）
    mode: "auto",                                        // auto 依時間 / open 測試開放 / closed 暫停
    stores: DEFAULT_STORES,
    redeemNote: "店家會在 24 小時內把獎品發放到您的會員帳號，可在 App 內查看。",
    prizes: {
      p1: { name: "儲值金 $888", type: "stored", value: 888, rate: 2, stock: 3, sort: 1 },
      p2: { name: "免單（整單金額回饋儲值金）", type: "free", value: 0, rate: 3, stock: 5, sort: 2 },
      p4: { name: "續時券 2 小時", type: "coupon", value: 2, rate: 10, stock: 0, sort: 3 },
      p3: { name: "續時券 1 小時", type: "coupon", value: 1, rate: 20, stock: 0, sort: 4 }
    },
    sisterPrizes: {
      s1: { name: "免費包廂券 2 小時", type: "room", value: 2, rate: 1, stock: 3, sort: 1 },
      s2: { name: "續時券 2 小時", type: "coupon", value: 2, rate: 5, stock: 0, sort: 2 },
      s3: { name: "續時券 1 小時", type: "coupon", value: 1, rate: 10, stock: 0, sort: 3 }
    }
  };
  const TYPE_LABEL = { free: "免單", stored: "儲值金", coupon: "續時券", room: "免費包廂券", hours: "贈送時數", other: "其他" };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function storesOf(cfg) { return (cfg && cfg.stores && cfg.stores.length) ? cfg.stores : DEFAULT_STORES; }
  function storeById(cfg, id) { return storesOf(cfg).find(s => s.id === id) || null; }
  function poolOf(cfg, storeId) {
    const s = storeById(cfg, storeId);
    return s && s.pool === "sister" ? (cfg.sisterPrizes || {}) : (cfg.prizes || {});
  }
  function sortedPrizes(cfg, storeId) {
    const pool = storeId ? poolOf(cfg, storeId) : (cfg.prizes || {});
    return Object.entries(pool).map(([id, p]) => ({ id, ...p }))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }
  function sortedPool(pool) {
    return Object.entries(pool || {}).map(([id, p]) => ({ id, ...p })).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }
  function rand100() {
    const a = new Uint32Array(1);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return (a[0] / 4294967296) * 100;
  }
  /* 依中獎率抽：r 落在某獎品區間且還有庫存＝中；其餘＝未自摸 */
  function pickPrize(cfg, storeId, counts) {
    const r = rand100();
    let acc = 0;
    for (const p of sortedPrizes(cfg, storeId)) {
      acc += Number(p.rate) || 0;
      if (r < acc) {
        const used = counts[p.id] || 0;
        return (!p.stock || used < p.stock) ? p.id : null;
      }
    }
    return null;
  }
  function isOpen(cfg, now = Date.now()) {
    if (!cfg) return false;
    if (cfg.mode === "open") return true;
    if (cfg.mode === "closed") return false;
    return now >= cfg.startAt && now <= cfg.endAt;
  }
  const drawKey = (store, order5, phone) => `${store}_${order5}_${phone}`;
  function makeDraw(store, order5, phone, room, cfg, pid) {
    const p = pid ? poolOf(cfg, store)[pid] : null;
    return {
      store, order5, phone, room,
      status: pid ? "won" : "lose",
      prizeId: pid || null,
      prizeName: p ? p.name : null,
      prizeType: p ? p.type : null,
      prizeValue: p ? Number(p.value) : null
    };
  }
  const tsMs = v => (v && typeof v.toMillis === "function") ? v.toMillis() : (v || null);
  function norm(d) {
    if (!d) return d;
    const o = { ...d };
    ["createdAt", "requestedAt", "grantedAt", "voidedAt"].forEach(k => { if (k in o) o[k] = tsMs(o[k]); });
    return o;
  }

  /* ---------- 示範模式 ---------- */
  function DemoStore() {
    const KEY = "bnd_lottery_demo_v2";
    let mem = {};
    const load = () => {
      try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return mem; }
    };
    const subs = new Set();
    const fire = () => subs.forEach(f => f());
    const save = s => { mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} fire(); };
    const st = () => { const s = load(); s.draws = s.draws || {}; s.stats = s.stats || {}; return s; };
    window.addEventListener("storage", e => { if (e.key === KEY) fire(); });
    let authed = false; const authSubs = new Set();
    return {
      mode: "demo",
      async getConfig() { const s = st(); return s.cfg ? s.cfg : { ...clone(DEFAULT_CFG), _unsaved: true }; },
      async saveConfig(cfg) { const s = st(); const c = clone(cfg); delete c._unsaved; s.cfg = c; save(s); },
      async lookup(store, order5, phone) { return st().draws[drawKey(store, order5, phone)] || null; },
      async draw(store, order5, phone, room, cfg) {
        const s = st(); const id = drawKey(store, order5, phone);
        if (s.draws[id]) return s.draws[id];
        const counts = {}; Object.keys(s.stats).forEach(k => counts[k] = s.stats[k].count);
        const pid = pickPrize(cfg, store, counts);
        const d = { id, ...makeDraw(store, order5, phone, room, cfg, pid), createdAt: Date.now() };
        s.draws[id] = d;
        if (pid) s.stats[pid] = { count: (counts[pid] || 0) + 1 };
        save(s); return d;
      },
      async requestRedeem(id) {
        const s = st(); const d = s.draws[id];
        if (!d || d.status !== "won") throw new Error("STATE");
        d.status = "requested"; d.requestedAt = Date.now(); save(s); return d;
      },
      async login(email, pw) {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pw));
        const hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
        if (hex !== window.APP_CONFIG.demoAdminHash) throw new Error("密碼錯誤");
        authed = true; authSubs.forEach(f => f({ email: email || "demo" }));
      },
      async logout() { authed = false; authSubs.forEach(f => f(null)); },
      onAuth(cb) { authSubs.add(cb); cb(authed ? { email: "demo" } : null); return () => authSubs.delete(cb); },
      watchDraws(cb) {
        const run = () => cb(Object.values(st().draws).sort((a, b) => b.createdAt - a.createdAt));
        subs.add(run); run(); return () => subs.delete(run);
      },
      watchStats(cb) { const run = () => { const s = st(); const o = {}; for (const k in s.stats) o[k] = s.stats[k].count; cb(o); }; subs.add(run); run(); return () => subs.delete(run); },
      async updateDraw(id, patch) {
        const s = st(); const d = s.draws[id]; if (!d) return;
        const now = Date.now();
        Object.entries(patch).forEach(([k, v]) => d[k] = v === "__now" ? now : v);
        save(s);
      },
      async resetAll() { const s = st(); s.draws = {}; s.stats = {}; save(s); }
    };
  }

  /* ---------- 正式模式（Firebase） ---------- */
  async function FirebaseStore(conf) {
    const base = `https://www.gstatic.com/firebasejs/${FB_V}/`;
    const [A, F, U] = await Promise.all([
      import(base + "firebase-app.js"), import(base + "firebase-firestore.js"), import(base + "firebase-auth.js")
    ]);
    const app = A.initializeApp(conf);
    const db = F.getFirestore(app);
    const auth = U.getAuth(app);
    const cfgRef = F.doc(db, "config", "main");
    const resolveNow = patch => {
      const o = {};
      Object.entries(patch).forEach(([k, v]) => o[k] = v === "__now" ? F.serverTimestamp() : v);
      return o;
    };
    return {
      mode: "live",
      async getConfig() {
        const s = await F.getDoc(cfgRef);
        return s.exists() ? s.data() : { ...clone(DEFAULT_CFG), _unsaved: true };
      },
      async saveConfig(cfg) { const c = clone(cfg); delete c._unsaved; await F.setDoc(cfgRef, c); },
      async lookup(store, order5, phone) {
        const s = await F.getDoc(F.doc(db, "draws", drawKey(store, order5, phone)));
        return s.exists() ? norm({ id: s.id, ...s.data() }) : null;
      },
      async draw(store, order5, phone, room, cfg) {
        const id = drawKey(store, order5, phone);
        return await F.runTransaction(db, async tx => {
          const dRef = F.doc(db, "draws", id);
          const ex = await tx.get(dRef);
          if (ex.exists()) return norm({ id, ...ex.data() });
          const counts = {};
          for (const pid of Object.keys(poolOf(cfg, store))) {
            const s = await tx.get(F.doc(db, "stats", pid));
            counts[pid] = s.exists() ? s.data().count : 0;
          }
          const pid = pickPrize(cfg, store, counts);
          const d = makeDraw(store, order5, phone, room, cfg, pid);
          tx.set(dRef, { ...d, createdAt: F.serverTimestamp() });
          if (pid) tx.set(F.doc(db, "stats", pid), { count: counts[pid] + 1 });
          return { id, ...d, createdAt: Date.now() };
        });
      },
      async requestRedeem(id) {
        await F.updateDoc(F.doc(db, "draws", id), { status: "requested", requestedAt: F.serverTimestamp() });
      },
      async login(email, pw) { await U.signInWithEmailAndPassword(auth, email, pw); },
      async logout() { await U.signOut(auth); },
      onAuth(cb) { return U.onAuthStateChanged(auth, u => cb(u ? { email: u.email } : null)); },
      watchDraws(cb) {
        const q = F.query(F.collection(db, "draws"), F.orderBy("createdAt", "desc"), F.limit(3000));
        return F.onSnapshot(q, snap => cb(snap.docs.map(d => norm({ id: d.id, ...d.data() }))), err => console.error(err));
      },
      watchStats(cb) {
        return F.onSnapshot(F.collection(db, "stats"), snap => { const o = {}; snap.forEach(d => o[d.id] = d.data().count); cb(o); });
      },
      async updateDraw(id, patch) { await F.updateDoc(F.doc(db, "draws", id), resolveNow(patch)); },
      async resetAll() {
        for (const col of ["draws", "orders", "stats"]) {
          const snap = await F.getDocs(F.collection(db, col));
          let batch = F.writeBatch(db), n = 0;
          for (const d of snap.docs) {
            batch.delete(d.ref);
            if (++n % 400 === 0) { await batch.commit(); batch = F.writeBatch(db); }
          }
          await batch.commit();
        }
      }
    };
  }

  let ready;
  window.Store = {
    DEFAULT_CFG, DEFAULT_STORES, TYPE_LABEL, sortedPrizes, sortedPool, storesOf, storeById, poolOf, isOpen,
    get() {
      if (!ready) {
        const conf = window.APP_CONFIG && window.APP_CONFIG.firebase;
        ready = conf ? FirebaseStore(conf) : Promise.resolve(DemoStore());
      }
      return ready;
    }
  };
})();
