// ============================================================
// girlsfill.js — 過去のガールズのレースが history.json で A級(klass "a12")になっているのを直す(hikitsugi §4-88)
//
// Kドリームスの出走表はガールズの見出しに「級」の字が無く、grade が空 → A級として記録していた(2026-08-28〜10-22・11-15〜12-31)。
// 出走表の生データ(pastcard ブランチの pcraw-YYYYMM・dayraw-YYYYMM)で、出走表の選手が全員 L級のレースだけを直す。
//   klass → "girls"・grade → 出走表の見出し(無ければ「Ｌ級」)・score → null・verdict → "対象外"(ふだんのガールズの記録と同じ形)
//   ★当時の予想(ranks・riders・印・gap)と着順・払戻は書き換えない。件数が減ったら書かない。出走表が無いレースは数だけ出して触らない
//
// 使い方: node girlsfill.js --dir=/tmp/pc --from=20260801 --to=20261231 [--apply]     ログは数だけ
// ============================================================
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { parseCard } = require("./engine.js");
const { TRACK_NAMES } = require("./bankdata.js");

const isGirls = (p) => !!p && p.entries.length >= 5 && p.entries.every((e) => /^[LＬ]/.test(e.grade || ""));
// 1レース分。直したら true
function fixEntry(e, p) {
  if (e.klass === "girls" || !isGirls(p)) return false;
  e.klass = "girls"; e.grade = p.grade || "Ｌ級"; e.score = null; e.verdict = "対象外";
  return true;
}
function readCards(dir, from, to) {
  const raw = {}, files = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^(pcraw|dayraw)-\d{6}\.json\.gz$/.test(x)).sort()) {
    const ym = f.match(/\d{6}/)[0]; if (ym < from.slice(0, 6) || ym > to.slice(0, 6)) continue;
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))), r = j.races || j;
    for (const k of Object.keys(r)) if (!raw[k]) raw[k] = r[k];
    files.push(f);
  }
  return { raw, files };
}
function main() {
  const argv = process.argv.slice(2), opt = (k, d) => { const a = argv.find((x) => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : d; };
  const FROM = opt("from", "20260801"), TO = opt("to", "20261231"), DIR = opt("dir", ""), HIST = opt("hist", path.join(__dirname, "history.json")), APPLY = argv.includes("--apply");
  if (!/^\d{8}$/.test(FROM) || !/^\d{8}$/.test(TO) || FROM > TO || !DIR) { console.error("--dir=出走表のフォルダ --from=YYYYMMDD --to=YYYYMMDD を指定"); process.exit(1); }
  const { raw, files } = readCards(DIR, FROM, TO);
  const hist = JSON.parse(fs.readFileSync(HIST, "utf8")), before = hist.entries.length;
  const c = { inRange: 0, card: 0, noCard: 0, soloNoCard: 0, bad: 0, girlsBefore: 0, girlsAfter: 0, updated: 0 }, by = {};
  for (const e of hist.entries) {
    if (!(e.date >= FROM && e.date <= TO)) continue;
    c.inRange++; if (e.klass === "girls") c.girlsBefore++;
    const t = raw[e.id];
    if (!t) { c.noCard++; if (e.klass !== "girls" && Array.isArray(e.lines) && e.lines.length && e.lines.every((l) => l.length === 1)) c.soloNoCard++; }
    else {
      c.card++; let p = null; try { p = parseCard(t, TRACK_NAMES); } catch (err) { c.bad++; }
      if (fixEntry(e, p)) { c.updated++; const m = e.date.slice(0, 6); by[m] = (by[m] || 0) + 1; }
    }
    if (e.klass === "girls") c.girlsAfter++;
  }
  console.log("出走表", files.join(" ")); console.log("集計", JSON.stringify(c)); console.log("月ごとの直す数", JSON.stringify(by));
  if (!files.length || !c.card) { console.error("出走表が読めていません。書き込まずに中止します。"); process.exit(1); }
  if (hist.entries.length !== before || c.girlsAfter !== c.girlsBefore + c.updated) { console.error("件数が合いません。書き込まずに中止します。"); process.exit(1); }
  if (!APPLY) { console.log("点検のみのため書き込みませんでした(直す予定 " + c.updated + " 件)。--apply を付けると書き込みます。"); return; }
  if (c.updated) { fs.writeFileSync(HIST, JSON.stringify(hist)); console.log("history.json を書き込みました(" + c.updated + " 件)"); }
}
if (require.main === module) main();
module.exports = { isGirls, fixEntry };
