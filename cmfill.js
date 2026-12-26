// ============================================================
// cmfill.js — 過去のレースの history.json の予想印(cm)を Kドリームスのレース詳細から読み直す(hikitsugi §4-80・§4-81)
//
// 2026-11-25〜12-21 は出走表の印が読めておらず(印のあとに数字の行が入った)、cm がほとんど印1つ・◎なしだった。
// 終わったレースのページにも出走表(印つき)と結果の表(1列目が予想印)が残っているので、それを読む。
//   ・出走表の印: hotconf.js の marksFromText(直したもの)
//   ・結果の表の印: table.result_table の1列目(raceres.js と同じ表)。出走表で◎が読めないときに使う
// 書き換えるのは「新しい印に◎があって、前の cm に◎が無いか、印の数が増える」ときだけ(良い記録を悪くしない)。件数が減ったら書かない。
//
// 使い方: node cmfill.js --from=20261124 --to=20261221 [--apply] [--conc=2 --wait=300]
//   ログは数だけ(どのレースの印かは出さない)
// ============================================================
"use strict";
const fs = require("fs");
const path = require("path");
const { TRACK_NAMES } = require("./bankdata.js");
const { htmlToText, withNarabiText } = require("./cardtext.js");
const HOTCONF = require("./hotconf.js");

const argv = process.argv.slice(2);
const opt = (k, d) => { const a = argv.find((x) => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : d; };
const FROM = opt("from", "20261124"), TO = opt("to", "20261221"), APPLY = argv.includes("--apply");
const CONC = Math.max(1, Math.min(4, parseInt(opt("conc", "2"), 10))), WAIT = Math.max(0, parseInt(opt("wait", "300"), 10));
if (!/^\d{8}$/.test(FROM) || !/^\d{8}$/.test(TO) || FROM > TO) { console.error("--from=YYYYMMDD --to=YYYYMMDD を指定"); process.exit(1); }
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const VENUE_PIDS = [11,12,13,21,22,23,24,25,26,27,28,31,32,34,35,36,37,38,42,43,44,45,46,47,48,51,53,54,55,56,61,62,63,71,73,74,75,81,83,84,85,86,87];
const PID2NAME = {};
if (TRACK_NAMES.length !== VENUE_PIDS.length) { console.error("場名と場コードの数が合わない"); process.exit(1); }
TRACK_NAMES.forEach((n, i) => { PID2NAME[VENUE_PIDS[i]] = n; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let a = 0; ; a++) {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 25000);
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ja" }, signal: c.signal });
      if (res.status === 429 || res.status === 503) throw Object.assign(new Error(String(res.status)), { retry: true });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (e) {
      if (a >= 3) throw e;
      await sleep((e.retry ? 5000 : 2000) * (a + 1));
    } finally { clearTimeout(t); }
  }
}
function dayIndex(html) {
  const seen = new Set(), out = [];
  for (const m of html.matchAll(/\/([a-z]+)\/racedetail\/(\d{16})\//g)) {
    const rid = m[2]; if (seen.has(rid)) continue; seen.add(rid);
    const place = PID2NAME[parseInt(rid.slice(0, 2), 10)], rno = parseInt(rid.slice(-2), 10);
    if (place && rno >= 1 && rno <= 12) out.push({ place, rno, url: `https://keirin.kdreams.jp/${m[1]}/racedetail/${rid}/` });
  }
  return out;
}
const strip = (s) => s.replace(/<br\s*\/?>/gi, "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
// 結果の表の1列目(予想印) → { 車番: 印 }
function resultMarks(html) {
  const i = html.indexOf('class="result_table"');
  if (i < 0) return {};
  const tb = html.slice(i, html.indexOf("</table>", i)), cm = {};
  for (const tr of tb.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const td = [...tr[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => strip(m[1]));
    if (td.length < 9) continue;
    const car = parseInt(td[2], 10), mk = td[0];
    if (car >= 1 && car <= 9 && HOTCONF.MK.includes(mk)) cm[car] = mk;
  }
  return cm;
}
const hasHon = (cm) => Object.values(cm).includes("◎");
const nMarks = (s) => (String(s || "").match(/[◎○▲△×注]/g) || []).length;

async function main() {
  const histPath = path.join(__dirname, "history.json");
  const hist = JSON.parse(fs.readFileSync(histPath, "utf8"));
  const before = hist.entries.length;
  const byId = new Map();
  for (const e of hist.entries) {
    const id = e.id || (e.date + "_" + e.place + "_" + e.raceNo);
    if (id.slice(0, 8) >= FROM && id.slice(0, 8) <= TO) byId.set(id, e);
  }
  const c = { inRange: byId.size, pages: 0, noPage: 0, fail: 0, cardHon: 0, tableHon: 0, agree: 0, both: 0, updated: 0, alreadyOk: 0, noHon: 0, honBefore: 0, honAfter: 0 };
  for (const e of byId.values()) if (/◎/.test(e.cm || "")) c.honBefore++;
  const done = new Set();
  for (let t = Date.UTC(+FROM.slice(0, 4), +FROM.slice(4, 6) - 1, +FROM.slice(6, 8)); ; t += 864e5) {
    const d8 = new Date(t).toISOString().slice(0, 10).replace(/-/g, "");
    if (d8 > TO) break;
    let list;
    try { list = dayIndex(await get(`https://keirin.kdreams.jp/odds/${d8.slice(0, 4)}/${d8.slice(4, 6)}/${d8.slice(6, 8)}/`)); }
    catch (e) { console.log(d8, "日別一覧が取れない:", e.message); continue; }
    list = list.filter((it) => byId.has(d8 + "_" + it.place + "_" + it.rno + "R"));
    let i = 0, dayFail = 0;
    await Promise.all(Array.from({ length: Math.min(CONC, list.length) }, async () => {
      while (i < list.length) {
        const it = list[i++], id = d8 + "_" + it.place + "_" + it.rno + "R", e = byId.get(id);
        try {
          const html = await get(it.url);
          c.pages++; done.add(id);
          const card = HOTCONF.marksFromText(htmlToText(withNarabiText(html))).cm, table = resultMarks(html);
          if (hasHon(card)) c.cardHon++;
          if (hasHon(table)) c.tableHon++;
          if (Object.keys(card).length && Object.keys(table).length) { c.both++; if (JSON.stringify(card) === JSON.stringify(table)) c.agree++; }
          const pick = hasHon(card) ? card : hasHon(table) ? table : null;
          if (!pick) { c.noHon++; continue; }
          const s = HOTCONF.toStr(pick);
          if (/◎/.test(e.cm || "") && nMarks(e.cm) >= nMarks(s)) { c.alreadyOk++; continue; }
          if (APPLY) e.cm = s;
          c.updated++;
        } catch (err) { dayFail++; c.fail++; }
        await sleep(WAIT);
      }
    }));
    console.log(d8, "対象", list.length, "R・失敗", dayFail);
  }
  c.noPage = byId.size - done.size;
  for (const e of byId.values()) if (/◎/.test(e.cm || "")) c.honAfter++;
  console.log("集計", JSON.stringify(c));
  console.log("  出走表と結果の表の印が一致: " + c.agree + " / " + c.both + " レース");
  if (hist.entries.length < before) { console.error("件数が減っています。書き込まずに中止します。"); process.exit(1); }
  if (!APPLY) { console.log("点検のみのため書き込みませんでした(書き換える予定 " + c.updated + " 件)。--apply を付けると書き込みます。"); return; }
  if (c.updated) { fs.writeFileSync(histPath, JSON.stringify(hist)); console.log("history.json を書き込みました(" + c.updated + " 件)"); }
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { resultMarks, dayIndex };
