// Kelime Düellosu — Akşam Düellosu ile aynı oda kodunu, isimleri, avatarları ve skor tablosunu kullanır.
import { firebaseConfig } from "./config.js?v=1";
import { AV, AV_LBL, DEFAULT_AV, EDITOR_TABS, avatarSVG, normalizeAv } from "./avatar.js?v=1";
import { KELIMELER } from "./kelimeler.js?v=1";

/* ===== Sabitler ===== */
const H = 3600e3, D = 24 * H;
const REPO = location.hostname.split(".")[0] + "/" + location.pathname.split("/")[1]; // günün kelimesi dosyası bu depodan da okunur
const REF_NO = 2012, REF_DAY = "2026-12-22";   // Wordle Türkçe #2012 = 22 Aralık 2026
const ABC = "abcçdefgğhıijklmnoöprsştuüvyz";
const KEYS = ["ertyuıopğü", "asdfghjklşi", "zcvbnmöç"];
const IDS = ["m", "e"], DEFAULT_NAMES = { m: "1. Oyuncu", e: "2. Oyuncu" };
const REACTS = ["😂", "🔥", "😏", "❤️", "🤍", "😘", "💋", "😤", "👀", "🥱"];   // Düello ile aynı
const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const FLIP_MS = 1450;

/* ===== Oda (Düello ile aynı kurallar) ===== */
const params = new URLSearchParams(location.search);
const LOCAL = params.has("local"), TEST = params.has("test") || LOCAL;
const ROOM_KEY = "duello-room", ME_KEY = "duello-me";
const validRoom = (c) => /^[A-Za-z0-9_-]{6,40}$/.test(c || "");
function getRoom() {
  if (LOCAL) return "yerel-deneme";
  let h = ""; try { h = decodeURIComponent(location.hash.slice(1)).trim(); } catch {}
  if (validRoom(h)) { try { localStorage.setItem(ROOM_KEY, h); } catch {} return h; }
  const s = localStorage.getItem(ROOM_KEY);
  return validRoom(s) ? s : null;
}
const ROOM = getRoom();
const fullPath = (p) => `rooms/${ROOM}/` + (p === "users" || p.startsWith("users/") ? p : `${TEST ? "test" : "live"}/${p}`);
const store = TEST ? sessionStorage : localStorage;
const other = (id) => (id === "m" ? "e" : "m");
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const up = (s) => s.toLocaleUpperCase("tr");

/* ===== Zaman: kelime her gece 00:00'da (İstanbul) yenilenir ===== */
let db = null;
const now = () => (db ? db.now() : Date.now());
const dayOf = (t) => new Date(t + 3 * H).toISOString().slice(0, 10);
const nextMidnight = (day) => Date.parse(day) + D - 3 * H;
const prevKey = (k) => new Date(Date.parse(k) - D).toISOString().slice(0, 10);
const noOf = (day) => REF_NO + Math.round((Date.parse(day) - Date.parse(REF_DAY)) / D);
const dayLabel = (k) => { const [, m, d] = k.split("-").map(Number); return `${d} ${AYLAR[m - 1]}`; };
function hms(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":");
}

/* ===== Veritabanı ===== */
async function makeFirebase(cfg) {
  const V = "10.12.2";
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
  const d = F.getDatabase(A.initializeApp(cfg));
  let off = 0, connT = null;
  F.onValue(F.ref(d, ".info/serverTimeOffset"), (s) => { off = s.val() || 0; });
  F.onValue(F.ref(d, ".info/connected"), (s) => {
    clearTimeout(connT);
    if (s.val()) setConn(true); else connT = setTimeout(() => setConn(false), 4000);
  });
  const r = (p) => F.ref(d, fullPath(p));
  return {
    now: () => Date.now() + off,
    on: (p, cb) => F.onValue(r(p), (s) => cb(s.val()), () => toast("Bu odanın verisi okunamadı", 6000)),
    get: async (p) => (await F.get(r(p))).val(),
    set: (p, v) => F.set(r(p), v),
    update: (p, v) => F.update(r(p), v),
    remove: (p) => F.remove(r(p)),
    push: (p, v) => F.push(r(p), v),
    tx: (p, fn) => F.runTransaction(r(p), fn),
  };
}
function makeLocal() {
  const KEY = "duello-local-db";
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let tree = load();
  const subs = new Set();
  const split = (p) => fullPath(p).split("/").filter(Boolean);
  const getAt = (p) => { let c = tree; for (const k of split(p)) { if (c == null || typeof c !== "object") return null; c = c[k]; } return c === undefined ? null : c; };
  const setAt = (p, v) => {
    const ks = split(p); let c = tree;
    for (let i = 0; i < ks.length - 1; i++) { if (c[ks[i]] == null || typeof c[ks[i]] !== "object") c[ks[i]] = {}; c = c[ks[i]]; }
    if (v == null) delete c[ks[ks.length - 1]]; else c[ks[ks.length - 1]] = clone(v);
  };
  const notify = () => { for (const s of subs) { const v = clone(getAt(s.p)), j = JSON.stringify(v); if (j !== s.last) { s.last = j; s.cb(v); } } };
  const commit = () => { localStorage.setItem(KEY, JSON.stringify(tree)); notify(); };
  window.addEventListener("storage", (e) => { if (e.key === KEY) { tree = load(); notify(); } });
  return {
    now: () => Date.now(),
    on: (p, cb) => { const s = { p, cb, last: undefined }; subs.add(s); setTimeout(() => { const v = clone(getAt(p)); s.last = JSON.stringify(v); cb(v); }); return () => subs.delete(s); },
    get: async (p) => { tree = load(); return clone(getAt(p)); },
    set: async (p, v) => { tree = load(); setAt(p, v); commit(); },
    update: async (p, o) => { tree = load(); for (const k in o) setAt(p + "/" + k, o[k]); commit(); },
    remove: async (p) => { tree = load(); setAt(p, null); commit(); },
    push: async (p, v) => { tree = load(); setAt(p + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), v); commit(); },
    tx: async (p, fn) => { tree = load(); const nv = fn(clone(getAt(p))); if (nv !== undefined) { setAt(p, nv); commit(); return { committed: true }; } return { committed: false }; },
  };
}

/* ===== Günün kelimesi ===== */
const coz = (s, no) => (s.match(/\d\d/g) || []).map((x, i) => ABC[(((Number(x) - no * 7 - i * 11) % 29) + 29) % 29]).join("");
let words = {}, wordBusy = false, wordNext = 0;
async function loadWord() {
  const no = noOf(S.day); if (words[no] || wordBusy || Date.now() < wordNext) return;
  wordBusy = true; wordNext = Date.now() + 45000;
  const src = [
    ["gunluk.json?t=" + Date.now(), {}],
    ...(LOCAL ? [] : [
      [`https://raw.githubusercontent.com/${REPO}/main/gunluk.json?t=${Date.now()}`, {}],
      [`https://api.github.com/repos/${REPO}/contents/gunluk.json`, { accept: "application/vnd.github.raw+json" }],
    ]),
  ];
  for (const [u, headers] of src) {
    try {
      const r = await fetch(u, { headers, cache: "no-store" }); if (!r.ok) continue;
      const j = await r.json();
      for (const [k, v] of Object.entries(j.k || {})) { const w = coz(v, Number(k)); if (w.length === 5) words[k] = w; }
      if (words[no]) break;
    } catch {}
  }
  wordBusy = false; S.tried = true; onData();
}
const answer = () => words[noOf(S.day)] || null;

/* ===== Durum ===== */
const S = { me: null, users: {}, days: {}, w: null, loaded: false, day: null, page: "oyun", cur: "", anim: -1, animT: null, tried: false, seenOpp: -1, draft: null, avTab: "yuz", editNames: false, bot: false, botT: null, unsub: null, unsubReact: null, seenReact: null, tray: false, lastBn: "", sending: false };
const name = (id) => S.users?.[id]?.name || DEFAULT_NAMES[id];
const avOf = (id) => normalizeAv(S.users?.[id]?.av, DEFAULT_AV[id]);
const avHTML = (id, size, cls = "") => `<span class="av ${cls}">${avatarSVG(avOf(id), size)}</span>`;
const namesSet = () => !!(S.users?.m?.name && S.users?.e?.name);
const guesses = (id) => { const g = S.w?.[id]?.g || {}, o = []; for (let i = 0; i < 6; i++) if (g[i]) o.push(g[i]); return o; };
const result = (id) => S.w?.[id]?.n || 0;       // 1–6: kaçıncı tahminde, 7: bilemedi
const wp = (p = "") => `wordle/${S.day}${p ? "/" + p : ""}`;
const nTxt = (n) => (n === 7 ? "X/6" : n + "/6");

function colors(g, a) {
  const c = Array(5).fill("x"), left = [];
  for (let i = 0; i < 5; i++) if (g[i] === a[i]) c[i] = "g"; else left.push(a[i]);
  for (let i = 0; i < 5; i++) if (c[i] !== "g") { const k = left.indexOf(g[i]); if (k >= 0) { c[i] = "y"; left.splice(k, 1); } }
  return c;
}
function keyColors(skipRow) {
  const m = {}, rank = { x: 0, y: 1, g: 2 }, a = answer(); if (!a) return m;
  guesses(S.me).forEach((g, r) => { if (r === skipRow) return; colors(g, a).forEach((c, i) => { if (!m[g[i]] || rank[c] > rank[m[g[i]]]) m[g[i]] = c; }); });
  return m;
}
const sent = (id, hide) => (hide && id === S.me && S.anim >= 0 ? S.anim : guesses(id).length);   // hide: dönen satırı henüz sayma
const fin = (id, hide) => (hide && id === S.me && S.anim >= 0 ? 0 : result(id));
/* Kazanan: az tahminde bulan; tahmin sayısı aynıysa saat olarak ilk bulan. İkisi de bilemezse berabere.
   Rakip artık daha az tahminde bulamayacaksa, o bitirmeden de belli olur. Belli değilse null. */
function winner(hide = false) {
  const m = fin("m", hide), e = fin("e", hide);
  if (m && e) return m !== e ? (m < e ? "m" : "e") : m === 7 ? "d" : (S.w.m.ts || 0) <= (S.w.e.ts || 0) ? "m" : "e";
  for (const id of IDS) { const n = fin(id, hide); if (n && n < 7 && !fin(other(id), hide) && sent(other(id), hide) >= n - 1) return id; }
  return null;
}
const saat = (id) => { const t = S.w?.[id]?.ts; return t ? new Date(t + 3 * H).toISOString().slice(11, 19) : ""; };

/* Kazanan belli olunca sonucu Düello'nun skor tablosuna bir kez yazar.
   00:00'da gelen kelime, bir önceki akşam 19:00'da açılan düello gününe aittir.
   Elle girilmiş bir skor varsa ona dokunmaz; sonradan Düello'dan değiştirilebilir. */
let settling = false;
async function settle() {
  const w = winner();
  if (!w || S.w?.sc || settling) return;
  settling = true;
  const day = S.day;
  try {
    await db.tx(`days/${prevKey(day)}/wordle`, (cur) => (cur ? undefined : w));
    await db.set(`wordle/${day}/sc`, true);
  } catch { toast("Skor Düello'ya yazılamadı"); }
  settling = false;
}

/* ===== Görünümler ===== */
const logo = `<div class="logo">Kelime <span>Düellosu</span></div>`;
function viewRoom() {
  return `<div class="center" style="padding-top:10vh">${logo}
  <div class="card" style="margin-top:28px;text-align:left"><h2 style="margin-bottom:6px">Oyun kodu</h2>
  <p class="mut small">Akşam Düellosu'nda kullandığınız kodu gir. İsimler, avatarlar ve skorlar oradan gelir.</p>
  <form data-act="roomform"><label class="field"><input id="roomin" aria-label="Oyun kodu" autocomplete="off" autocapitalize="off" placeholder="Oyun kodu"></label>
  <p class="small" id="roomerr" style="color:var(--bad);min-height:18px"></p><button class="btn" type="submit">Devam</button></form></div></div>`;
}
function viewNames() {
  return `<div class="center" style="padding-top:8vh">${logo}<div class="card" style="margin-top:24px;text-align:left"><h2 style="margin-bottom:6px">Oyuncuların isimleri</h2>
  <p class="mut small">Düello'da da aynı isimler görünür.</p>
  <form data-act="namesform">${IDS.map((id) => `<label class="field"><span>${DEFAULT_NAMES[id]}</span><input id="nm-${id}" maxlength="20" value="${esc(S.users?.[id]?.name || "")}" placeholder="İsim"></label>`).join("")}
  <p class="small" id="nmerr" style="color:var(--bad);min-height:18px"></p><button class="btn" type="submit">Kaydet</button></form></div></div>`;
}
function viewSelect() {
  return `<div class="center" style="padding-top:8vh">${logo}<h2 style="margin-top:28px">Kullanıcını seç</h2><p class="mut small">Bu seçim bu telefonda hatırlanır.</p>
  <div class="pick">${IDS.map((id) => `<button data-act="pick" data-id="${id}">${avHTML(id, 96)}<span>${esc(name(id))}</span></button>`).join("")}</div>
  <button class="btn ghost" style="margin-top:18px" data-act="editnames">İsimleri düzenle</button></div>`;
}
function testBar() {
  if (!TEST) return "";
  return `<div class="testbar">🧪 TEST MODU — gerçek skorları etkilemez<div class="row"><button data-act="bot" class="${S.bot ? "on" : ""}">🤖 Bot rakip: ${S.bot ? "Açık" : "Kapalı"}</button>
  <button data-act="reset">♻️ Sıfırla</button><button data-act="switch">👥 Kullanıcı değiştir</button></div></div>`;
}
function header() {
  return `${testBar()}<div class="wt"><button class="ic emo" data-act="tray" aria-label="Emojileri aç veya kapat" aria-expanded="${S.tray}">😊</button>
  <div class="ttl">Kelime <span>Düellosu</span><small>${dayLabel(S.day)} · #${noOf(S.day)}</small></div>
  <button class="ic" data-act="page" data-p="profil" aria-label="Profilim">${avHTML(S.me, 36)}</button>${reactBar()}</div>`;
}
const reactBar = () => `<div class="rbar ${S.tray ? "open" : ""}">${REACTS.map((e) => `<button data-act="react" data-e="${e}" aria-label="${e} gönder">${e}</button>`).join("")}</div>`;
function rowHTML(r, gs, a, typing) {
  const g = gs[r]; let cells = "";
  if (g) { const c = colors(g, a), an = S.anim === r && typing; for (let i = 0; i < 5; i++) cells += `<div class="tl ${c[i]} ${an ? "flip" : ""}" style="--i:${i}">${up(g[i])}</div>`; }
  else if (typing && r === gs.length) { for (let i = 0; i < 5; i++) cells += `<div class="tl ${S.cur[i] ? "f" : ""}">${S.cur[i] ? up(S.cur[i]) : ""}</div>`; }
  else cells = `<div class="tl"></div>`.repeat(5);
  return `<div class="rw" data-r="${r}">${cells}</div>`;
}
const board = (id, typing) => { const gs = guesses(id), a = answer(); return `<div class="bd">${[0, 1, 2, 3, 4, 5].map((r) => rowHTML(r, gs, a, typing)).join("")}</div>`; };

// Rakip: ilk tahmin gizli, sonrakilerde yalnızca renkler görünür; harf hiç gösterilmez.
function miniBoard(id) {
  const gs = guesses(id), a = answer(), fresh = S.seenOpp >= 0 && gs.length > S.seenOpp ? gs.length - 1 : -1;
  return `<div class="mb" role="img" aria-label="${esc(name(id))}: ${gs.length} tahmin">${[0, 1, 2, 3, 4, 5].map((r) => {
    const g = gs[r]; let c;
    if (!g) c = `<i></i>`.repeat(5);
    else if (r === 0) c = `<i class="h">?</i>`.repeat(5);
    else c = colors(g, a).map((x) => `<i class="${x}"></i>`).join("");
    return `<div class="mr ${r === fresh ? "new" : ""}">${c}</div>`;
  }).join("")}</div>`;
}
function oppPanel() {
  const op = other(S.me), n = result(op), k = guesses(op).length;
  const st = n ? (n === 7 ? "Bilemedi" : `${nTxt(n)} ile buldu`) : k ? `${k + 1}. tahminde` : "Henüz başlamadı";
  return `<div class="op">${avHTML(op, 54, k && !n ? "pulse" : "")}<div class="nm">${esc(name(op))}</div>${miniBoard(op)}<div class="st ${n && n < 7 ? "ok" : ""}">${st}</div></div>`;
}
function keyboard() {
  const kc = keyColors(S.anim);
  const b = (c) => `<button class="${kc[c] || ""}" data-k="${c}">${up(c)}</button>`;
  return `<div class="kb"><div class="kr">${[...KEYS[0]].map(b).join("")}</div><div class="kr mid">${[...KEYS[1]].map(b).join("")}</div>
  <div class="kr"><button class="w" data-k="enter">ENTER</button>${[...KEYS[2]].map(b).join("")}<button class="w" data-k="back" aria-label="Sil"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" style="vertical-align:middle"><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z"/><path d="m12 9 5 6m0-6-5 6"/></svg></button></div></div>`;
}
function countdown() {
  return `<div class="card center"><div class="mut small">Yeni kelime saat 00:00'da</div><div class="cdbig" data-to="${nextMidnight(S.day)}">${hms(nextMidnight(S.day) - now())}</div></div>`;
}
function tally() {
  const c = { m: 0, e: 0 }; for (const k in S.days || {}) { const w = S.days[k]?.wordle; if (w === "m" || w === "e") c[w]++; }
  return `<p class="mut small" style="margin:12px 0 0">Wordle skoru: ${esc(name(S.me))} ${c[S.me]} – ${c[other(S.me)]} ${esc(name(other(S.me)))}</p>`;
}
function banner() {
  const w = winner(true), me = S.me, op = other(me);
  if (w === me) return `<div class="bn win">👑 Kazandın!<small>${esc(name(op))} kelimeyi bulmaya devam ediyor</small></div>`;
  if (w === op) return `<div class="bn">👑 ${esc(name(op))} kazandı · ${nTxt(result(op))}<small>Sen kelimeyi bulmaya devam edebilirsin</small></div>`;
  const n = fin(op, true);
  if (n && !fin(me, true)) return n === 7 ? `<div class="bn">${esc(name(op))} bilemedi<small>Bulursan sen kazanırsın</small></div>`
    : `<div class="bn">${esc(name(op))} ${nTxt(n)} ile buldu<small>${n === 2 ? "İlk" : `En geç ${n - 1}.`} tahminde bulursan sen kazanırsın</small></div>`;
  return "";
}
function viewGame() {
  const a = answer(), me = S.me, op = other(me);
  if (!a) return `${header()}<div class="wait"><h2>${S.tried ? "Günün kelimesi henüz gelmedi" : "Kelime yükleniyor"}<span class="dots"></span></h2><p class="mut">${S.tried ? "Gelir gelmez oyun kendiliğinden açılacak." : ""}</p></div>`;
  const mine = result(me), his = result(op), bn = banner();
  if (bn !== S.lastBn) { S.lastBn = bn; if (bn) S.tray = false; }      // yeni sonuç yazısı emojilerin altında kalmasın
  const slot = `<div class="slot">${bn}</div>`;                        // emojiler de burada açılır; yeri hep ayrılı
  if (!mine || S.anim >= 0) return `${header()}${slot}<div class="play">${board(me, true)}${oppPanel()}</div>${keyboard()}`;
  if (!his) return `${header()}${slot}<div class="play">${board(me, false)}${oppPanel()}</div>
    <div class="card center" style="margin:12px 0 0"><h2>${mine === 7 ? "Bu sefer olmadı" : `${nTxt(mine)} ile buldun!`}</h2>
    ${mine === 7 ? `<div class="ansr">${up(a)}</div>` : ""}<p class="mut" style="margin:6px 0 0">${esc(name(op))} bitirince tahminler açılacak<span class="dots"></span></p></div>`;
  const w = winner(), tie = result("m") === result("e") && w !== "d";
  const col = (id) => `<div class="c ${w === id ? "win" : ""}">${avHTML(id, 56, w === id ? "gold" : "")}<div class="nm">${esc(name(id))}</div><div class="n">${nTxt(result(id))}</div><div class="mut small">${saat(id)}</div>${board(id, false)}</div>`;
  return `${header()}<div class="card res"><h2>${w === "d" ? "🤝 Berabere!" : `👑 ${esc(name(w))} kazandı!`}</h2>${tie ? `<div class="mut small" style="margin-bottom:8px">İkiniz de ${result(w)}. tahminde bildiniz, ilk bilen kazandı</div>` : ""}<div class="mut small">Günün kelimesi</div><div class="ansr">${up(a)}</div>
    <div class="duo">${col(me)}${col(op)}</div>${tally()}</div>
    ${countdown()}`;
}
function viewProfile() {
  if (!S.draft) S.draft = { name: name(S.me), av: avOf(S.me) };
  const d = S.draft, a = d.av, tab = EDITOR_TABS.find((t) => t.id === S.avTab) || EDITOR_TABS[0];
  const swatches = (f, none) => `<div class="opts-row">${none ? `<button class="sty none ${!Number.isInteger(a[f]) ? "on" : ""}" data-act="av" data-f="${f}" data-v="-1" data-n="1"><span>${none}</span></button>` : ""}${AV[f].map((c, i) => `<button class="sw ${a[f] === i ? "on" : ""}" style="background:${c}" data-act="av" data-f="${f}" data-v="${i}" data-n="1"></button>`).join("")}</div>`;
  const styles = (f) => `<div class="opts-row">${AV[f].map((v) => `<button class="sty ${a[f] === v ? "on" : ""}" data-act="av" data-f="${f}" data-v="${v}">${avatarSVG({ ...a, [f]: v }, 54)}<span>${AV_LBL[v]}</span></button>`).join("")}</div>`;
  return `<button class="overlay-back" data-act="page" data-p="oyun" style="padding:10px 0;text-align:left">‹ Oyuna dön</button>
  <div class="prof-head"><span class="av">${avatarSVG(a, 112)}</span><div class="avtabs">${EDITOR_TABS.map((t) => `<button class="${t.id === tab.id ? "on" : ""}" data-act="avtab" data-t="${t.id}">${t.label}</button>`).join("")}</div></div>
  <div class="card prof">${tab.id === "yuz" ? `<label class="field" style="margin-top:0"><span>Kullanıcı adı</span><input id="nm" maxlength="20" value="${esc(d.name)}"></label>` : ""}
  ${tab.sections.map(([t, f, kind, none]) => `<div class="sec"><h3>${t}</h3>${kind === "color" ? swatches(f, none) : styles(f)}</div>`).join("")}
  <button class="btn" style="margin-top:18px" data-act="save">Kaydet</button><p class="mut small" id="saved" style="min-height:18px"></p></div>`;
}

/* ===== Çizim ===== */
let last = "";
function render(force = false) {
  const app = $("#app"); let html, cls = "scroll";
  if (S.editNames || (S.usersLoaded && !namesSet())) { if (!force && last === "names") return; last = "names"; html = viewNames(); }
  else if (!S.me) { last = "select"; html = viewSelect(); }
  else if (S.page === "profil") { if (!force && last === "profil") return; last = "profil"; html = viewProfile(); }
  else {
    if (!S.loaded) return;
    const playing = answer() && !(result(S.me) && result(other(S.me)) && S.anim < 0);
    cls = playing ? "" : "scroll"; last = "oyun"; html = viewGame();
  }
  const y = scrollY; app.className = "w " + cls + (html.includes('class="bn') ? " b" : ""); app.innerHTML = html; scrollTo(0, y);
}
function drawRow(pop) {
  const r = guesses(S.me).length, el = $(`.play .bd .rw[data-r="${r}"]`); if (!el) return;
  el.outerHTML = rowHTML(r, guesses(S.me), answer(), true);
  if (pop) $(`.play .bd .rw[data-r="${r}"]`).children[S.cur.length - 1]?.classList.add("pop");
}
function toast(t, ms = 1900) {
  const fx = $("#fx"); $$(".toast", fx).forEach((x) => x.remove());
  const d = document.createElement("div"); d.className = "toast"; d.textContent = t; d.style.animationDuration = ms + "ms";
  fx.appendChild(d); setTimeout(() => d.remove(), ms);
}
let connEl = null;
function setConn(ok) {
  if (ok) { connEl?.remove(); connEl = null; return; }
  if (!connEl) { connEl = document.createElement("div"); connEl.className = "conn"; connEl.textContent = "Bağlantı yok — tekrar bağlanıyor…"; document.body.appendChild(connEl); }
}

/* ===== Oyun ===== */
const canPlay = () => S.me && S.loaded && S.page === "oyun" && answer() && !result(S.me) && S.anim < 0 && !S.sending && namesSet() && !S.editNames;
function press(k) {
  if (!canPlay()) return;
  if (k === "enter") return submit();
  if (k === "back") { if (S.cur) { S.cur = S.cur.slice(0, -1); drawRow(); } return; }
  if (S.cur.length < 5 && ABC.includes(k)) { S.cur += k; drawRow(true); }
}
function shake(msg) {
  toast(msg); const el = $(`.play .bd .rw[data-r="${guesses(S.me).length}"]`);
  if (el) { el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }
}
const PRAISE = ["Dahice!", "Muhteşem!", "Çok iyi!", "Güzel!", "İyi!", "Ucu ucuna!"];
async function submit() {
  const w = S.cur, a = answer(), r = guesses(S.me).length;
  if (w.length < 5) return shake("Yeterli harf yok");
  if (w !== a && !KELIMELER.has(w)) return shake("Kelime listesinde yok");
  const n = w === a ? r + 1 : r === 5 ? 7 : 0;
  S.sending = true; S.cur = ""; S.anim = r;
  clearTimeout(S.animT);
  S.animT = setTimeout(() => { S.anim = -1; if (n) toast(n === 7 ? up(a) : PRAISE[n - 1]); render(); setTimeout(render, n ? 0 : 1); }, FLIP_MS);
  const v = { [`g/${r}`]: w, ts: now() }; if (n) v.n = n;
  try { const p = db.update(wp(S.me), v); S.sending = false; await p; }
  catch { S.sending = false; S.anim = -1; clearTimeout(S.animT); toast("Kaydedilemedi, tekrar dene", 3000); render(); }
}
function onData() {
  if (!S.loaded) return;
  const k = S.me ? guesses(other(S.me)).length : 0;
  if (S.anim >= 0 && $(".flip")) {            // kendi satırım dönerken yalnızca rakip panelini tazele
    const el = $(".op"); if (el) el.outerHTML = oppPanel();   // üst yazı, dönme bitince güncellenir
  } else render();
  if (S.me) S.seenOpp = k;
  settle();
  runBot();
}
function runBot() {
  if (!TEST || !S.bot || !S.me || S.botT || !answer()) return;
  const op = other(S.me), gs = guesses(op); if (result(op) || (!gs.length && !guesses(S.me).length)) return;
  S.botT = setTimeout(async () => {
    S.botT = null; const r = guesses(op).length, all = [...KELIMELER]; if (result(op) || r > 5) return;
    const a = answer(), ok = r >= 2 && Math.random() < 0.4, w = ok ? a : all[Math.floor(Math.random() * all.length)];
    const n = w === a ? r + 1 : r === 5 ? 7 : 0, v = { [`g/${r}`]: w, ts: now() }; if (n) v.n = n;
    await db.update(wp(op), v); runBot();
  }, 3000 + Math.random() * 4000);
}

/* ===== Emojiler ===== */
function sendReact(e) {
  floatEmoji(e);
  db.push(`tepki/${S.day}`, { f: S.me, em: e, ts: now() }).catch(() => toast("Emoji gönderilemedi"));
  if (TEST && S.bot) setTimeout(() => db.push(`tepki/${S.day}`, { f: other(S.me), em: REACTS[Math.floor(Math.random() * REACTS.length)], ts: now() }), 1500);
}
function floatEmoji(e, from) {
  const fx = $("#fx");
  for (let k = 0; k < (from ? 5 : 3); k++) {
    const d = document.createElement("div"); d.className = "fly"; d.textContent = e;
    d.style.left = 10 + Math.random() * 80 + "%"; d.style.animationDelay = k * 0.15 + "s";
    fx.appendChild(d); setTimeout(() => d.remove(), 3400);
  }
  if (from) toast(`${from}: ${e}`, 2600);
}
function onReact(r) {
  r = r || {};
  if (!S.seenReact) { S.seenReact = new Set(Object.keys(r)); return; }   // sayfa açılmadan önce atılanları oynatma
  for (const [k, v] of Object.entries(r)) {
    if (S.seenReact.has(k)) continue;
    S.seenReact.add(k);
    if (S.me && v && v.f === other(S.me) && REACTS.includes(v.em)) floatEmoji(v.em, name(v.f));
  }
}

/* ===== Etkileşim ===== */
document.addEventListener("pointerdown", (ev) => { const b = ev.target.closest("[data-k]"); if (b) { ev.preventDefault(); press(b.dataset.k); } });
document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest?.("input")) return;
  if (ev.key === "Enter") { if (!ev.target.closest?.("a,button:not([data-k])")) { ev.preventDefault(); press("enter"); } }
  else if (ev.key === "Backspace") press("back");
  else if (ev.key.length === 1) press(ev.key.toLocaleLowerCase("tr"));
});
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b || b.tagName === "FORM") return;
  switch (b.dataset.act) {
    case "pick": S.me = b.dataset.id; store.setItem(ME_KEY, S.me); S.draft = null; S.seenOpp = -1; onData(); break;
    case "tray": S.tray = !S.tray; $(".rbar")?.classList.toggle("open", S.tray); b.setAttribute("aria-expanded", S.tray); b.blur(); break;
    case "react": sendReact(b.dataset.e); b.blur(); break;
    case "editnames": S.editNames = true; render(true); break;
    case "page": S.page = b.dataset.p; S.draft = null; render(true); scrollTo(0, 0); break;
    case "avtab": { const nm = $("#nm"); if (nm) S.draft.name = nm.value; S.avTab = b.dataset.t; render(true); break; }
    case "av": {
      const f = b.dataset.f, v = b.dataset.n ? Number(b.dataset.v) : b.dataset.v, nm = $("#nm"); if (nm) S.draft.name = nm.value;
      S.draft.av = { ...S.draft.av, [f]: v }; if (v === -1) delete S.draft.av[f];
      const rows = $$(".opts-row").map((r) => r.scrollLeft); render(true); $$(".opts-row").forEach((r, i) => (r.scrollLeft = rows[i] || 0)); break;
    }
    case "save": {
      const nmEl = $("#nm"), nm = ((nmEl ? nmEl.value : S.draft.name) || "").trim().slice(0, 20) || name(S.me);
      S.draft.name = nm;
      try { await db.update(`users/${S.me}`, { name: nm, av: { ...S.draft.av, v: 2 } }); const s = $("#saved"); if (s) s.textContent = "✅ Kaydedildi, Düello'da da güncellendi"; }
      catch { toast("Kaydedilemedi, tekrar dene", 3000); }
      break;
    }
    case "bot": S.bot = !S.bot; render(true); runBot(); break;
    case "reset": if (!TEST) return; clearTimeout(S.botT); S.botT = null; S.cur = ""; S.seenOpp = -1; await db.remove(wp()); await db.remove(`days/${prevKey(S.day)}/wordle`); break;
    case "switch": store.removeItem(ME_KEY); S.me = null; S.cur = ""; S.page = "oyun"; render(true); break;
  }
});
document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (ev.target.dataset.act === "roomform") {
    const c = ($("#roomin")?.value || "").trim();
    if (!validRoom(c)) { $("#roomerr").textContent = "En az 6 karakter; sadece harf, rakam, - ve _"; return; }
    localStorage.setItem(ROOM_KEY, c); location.hash = encodeURIComponent(c); location.reload(); return;
  }
  if (ev.target.dataset.act === "namesform") {
    const v = {}; for (const id of IDS) v[id] = ($("#nm-" + id)?.value || "").trim().slice(0, 20);
    if (!v.m || !v.e) { $("#nmerr").textContent = "İki ismi de yaz"; return; }
    if (v.m === v.e) { $("#nmerr").textContent = "İsimler farklı olmalı"; return; }
    await db.update("users", { "m/name": v.m, "e/name": v.e }); S.editNames = false; render(true);
  }
});
document.addEventListener("input", (ev) => { if (ev.target.id === "nm" && S.draft) S.draft.name = ev.target.value; });

/* ===== Başlangıç ===== */
function subscribeDay() {
  S.unsub?.(); S.day = dayOf(now()); S.w = null; S.loaded = false; S.cur = ""; S.anim = -1; S.seenOpp = -1; S.tried = false; wordNext = 0;
  const day = S.day;
  S.unsub = db.on(`wordle/${day}`, (v) => { if (day !== S.day) return; S.w = v; S.loaded = true; onData(); });
  S.unsubReact?.(); S.seenReact = null;
  S.unsubReact = db.on(`tepki/${day}`, (v) => { if (day === S.day) onReact(v); });
  loadWord();
}
function tick() {
  if (dayOf(now()) !== S.day) subscribeDay();
  if (!answer()) loadWord();
  for (const el of $$("[data-to]")) el.textContent = hms(Number(el.dataset.to) - now());
}
async function cleanup() {
  try { const all = await db.get("wordle"), keep = new Date(Date.parse(S.day) - 7 * D).toISOString().slice(0, 10); for (const k of Object.keys(all || {})) if (k < keep) db.remove(`wordle/${k}`); } catch {}
  try { const all = await db.get("tepki"); for (const k of Object.keys(all || {})) if (k < S.day) db.remove(`tepki/${k}`); } catch {}
}
async function init() {
  const app = $("#app"); app.className = "w scroll";
  if (!ROOM) { app.innerHTML = viewRoom(); return; }
  if (!LOCAL && !location.hash) history.replaceState(null, "", location.pathname + location.search + "#" + encodeURIComponent(ROOM));
  if (LOCAL) db = makeLocal();
  else {
    try { db = await makeFirebase(firebaseConfig); }
    catch { app.innerHTML = `<div class="card center" style="margin-top:20vh">Bağlanılamadı. İnterneti kontrol edip sayfayı yenile.</div>`; return; }
  }
  S.me = store.getItem(ME_KEY); if (!IDS.includes(S.me)) S.me = null;
  db.on("users", (v) => { S.users = v || {}; S.usersLoaded = true; if (S.anim < 0) render(); });
  db.on("days", (v) => { S.days = v || {}; if (S.anim < 0 && S.page === "oyun" && S.me && result(S.me)) render(); });
  subscribeDay();
  setInterval(tick, 500);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { wordNext = 0; tick(); } });
  cleanup();
}
init();
