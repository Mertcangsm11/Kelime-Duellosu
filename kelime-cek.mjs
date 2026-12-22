// Günün kelimesini Wordle Türkçe'den alıp gunluk.json'a (şifreli) yazar.
// GitHub Actions çalıştırır (.github/workflows/kelime.yml). Kelimeler ekrana/loga yazılmaz.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const FILE = "gunluk.json", D = 864e5;
const REF_NO = 2012, REF_DAY = "2026-12-22";                 // #2012 = 22 Aralık 2026
const ANCHOR = ["evrak", "zaman", "kekik", "disko"];         // #2009–#2012
const AHEAD = 7;                                              // kaç gün ilerisi hazır tutulsun
const HARF = "a-zçğıöşüA-ZÇĞİÖŞÜ";

export const noOf = (day) => REF_NO + Math.round((Date.parse(day) - Date.parse(REF_DAY)) / D);
export const dayOf = (no) => new Date(Date.parse(REF_DAY) + (no - REF_NO) * D).toISOString().slice(0, 10);
export const trDay = (t = Date.now()) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const kucuk = (w) => w.toLocaleLowerCase("tr");
const ABC = "abcçdefgğhıijklmnoöprsştuüvyz";
export const gizle = (w, no) => [...w].map((c, i) => String((ABC.indexOf(c) + no * 7 + i * 11) % 29).padStart(2, "0")).join("");

export function listeler(js) {
  const s = js.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const out = [];
  // ["kelime","kelime",...]
  for (const m of s.matchAll(new RegExp(`\\[(?:\\s*["'\`][${HARF}]{5}["'\`]\\s*,?){20,}\\s*\\]`, "g")))
    out.push(m[0].match(new RegExp(`[${HARF}]{5}`, "g")).map(kucuk));
  // "kelime,kelime,..." ya da boşluk / | ile ayrılmış
  for (const m of s.matchAll(new RegExp(`(?:[${HARF}]{5}[,| ]){20,}[${HARF}]{5}`, "g")))
    out.push(m[0].split(/[,| ]/).map(kucuk));
  return out;
}
export function listedenSec(lists, no) {
  for (const l of lists) {
    for (let i = l.indexOf(ANCHOR[0]); i >= 0; i = l.indexOf(ANCHOR[0], i + 1)) {
      if (ANCHOR.every((w, k) => l[(i + k) % l.length] === w)) {
        const L = l.length; return l[(((i + 3 + no - REF_NO) % L) + L) % L];
      }
    }
  }
  return null;
}
const AY = ["ocak", "şubat", "mart", "nisan", "mayıs", "haziran", "temmuz", "ağustos", "eylül", "ekim", "kasım", "aralık"];
export function siteden(html) {
  const t = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\*/g, " ").replace(/\s+/g, " ");
  const m = t.match(/(\d{1,2}) ([A-Za-zÇĞİÖŞÜçğıöşü]+) (\d{4}) Wordle cevab[ıi]\s*:?\s*([A-ZÇĞİÖŞÜ]{5})(?![A-ZÇĞİÖŞÜa-zçğıöşü])/);
  if (!m) return null;
  const ay = AY.indexOf(kucuk(m[2])); if (ay < 0) return null;
  return { day: `${m[3]}-${String(ay + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`, w: kucuk(m[4]) };
}

const UA = { "user-agent": "Mozilla/5.0 (compatible; kisisel-kelime-oyunu)" };
async function al(u) { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status + " " + u); return r.text(); }
async function bundleListeleri() {
  const base = "https://wordleturkce.bundle.app/";
  const html = await al(base), lists = listeler(html), seen = new Set();
  const jsIn = (s, from) => [...s.matchAll(/["'(=]([^"'()=\s<>]+?\.js(?:\?[^"'()\s<>]*)?)["')\s>]/g)].map((m) => { try { return new URL(m[1], from).href; } catch { return null; } })
    .filter((u) => u && /(^|\.)bundle\.app$/.test(new URL(u).hostname));
  let q = jsIn(html, base);
  for (let depth = 0; depth < 2; depth++) {
    const next = [];
    for (const u of q) {
      if (seen.has(u) || seen.size >= 25) continue; seen.add(u);
      try { const js = await al(u); lists.push(...listeler(js)); next.push(...jsIn(js, u)); } catch (e) { console.log("atlandı:", e.message); }
    }
    q = next;
  }
  console.log(`Oyunun sayfası: ${seen.size} dosya, ${lists.length} kelime listesi bulundu`);
  return lists;
}

async function main() {
  const db = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
  db.k ||= {};
  const bugun = noOf(trDay());
  const var_ = (no) => !!db.k[no];
  const yaz = (no, w, src) => { if (w && w.length === 5 && [...w].every((c) => ABC.includes(c))) { db.k[no] = gizle(w, no); db.kaynak = src; return true; } return false; };
  const kaydet = () => {
    for (const n of Object.keys(db.k)) if (Number(n) < bugun - 2) delete db.k[n];
    const yeni = JSON.stringify(db, null, 1) + "\n";
    if (!existsSync(FILE) || readFileSync(FILE, "utf8") !== yeni) writeFileSync(FILE, yeni);
  };

  // 1) Oyunun kendi listesi: önümüzdeki günleri önceden hazırlar
  try {
    const lists = await bundleListeleri(); let n = 0;
    for (let i = 0; i <= AHEAD; i++) if (yaz(bugun + i, listedenSec(lists, bugun + i), "oyun")) n++;
    if (n) { kaydet(); console.log(`Tamam: #${bugun}–#${bugun + AHEAD} hazır`); return; }
    console.log("Oyunun listesinde sıra bulunamadı, yedek siteye geçiliyor");
  } catch (e) { console.log("Oyunun sayfası okunamadı:", e.message); }

  // 2) Yedek: kelimeyi gün içinde yayımlayan site. Gece çalışıyorsa yeni kelime çıkana kadar bekler.
  const saatUTC = new Date().getUTCHours(), gece = saatUTC >= 20;
  const hedef = saatUTC === 20 ? bugun + 1 : bugun;
  const son = Date.now() + (gece && !process.env.BEKLEME_YOK ? 60 * 60e3 : 0);
  for (;;) {
    try {
      const r = siteden(await al("https://www.oyungunlugu.com/araclar/wordle"));
      if (r && Math.abs(noOf(r.day) - bugun) <= 1) yaz(noOf(r.day), r.w, "yedek");
      else console.log("Yedek sitede kelime okunamadı");
    } catch (e) { console.log("Yedek site hatası:", e.message); }
    if (var_(hedef) || Date.now() >= son) break;
    await new Promise((ok) => setTimeout(ok, 120e3));
  }
  kaydet();
  if (!var_(hedef)) { console.log(`#${hedef} bulunamadı`); process.exitCode = 1; } else console.log(`#${hedef} hazır (yedek)`);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) await main();
