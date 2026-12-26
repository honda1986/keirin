// ridcheck.js — Kドリームスのレースの番号(16桁)の読み方の確かめ(順延のレースを捨てない)。合わなければ終了コード1
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const { TRACK_NAMES } = require("./bankdata.js");
let bad = 0; const ng = (...a) => { bad++; console.log("★NG", ...a); };
const page = (l) => l.map(([roma, rid]) => `<a href="/${roma}/racedetail/${rid}/">x</a>`).join("\n");
const X = [["sasebo", "8520261226010007", "佐世保", 7], ["toride", "2320261225010101", "取手", 1], ["toride", "2320261225010112", "取手", 12], ["matsusaka", "4720261224010207", "松阪", 7], ["seibuen", "2620261224030001", "西武園", 1]];   // 2026-12-26 の本物の番号
const want = X.map((x) => x[2] + x[3] + "R").join(" ");
// 関数だけを取り出して動かす(fetch.js などは読み込むと取得が始まるため)
for (const [f, name] of [["fetch.js", "parseDayIndex"], ["raceres.js", "dayIndex"], ["cmfill.js", "dayIndex"], ["pastcard.js", "dayIndex"]]) {
  const s = fs.readFileSync(path.join(__dirname, f), "utf8"), i = s.indexOf("function " + name + "(html) {"); if (i < 0) { ng(f, name, "が無い"); continue; }
  const src = s.slice(i, s.indexOf("\n}", i) + 2), pids = s.match(/const VENUE_PIDS = (\[[\d, ]+\]);/); if (!pids) { ng(f, "場コードが無い"); continue; }
  const P = {}; JSON.parse(pids[1]).forEach((p, k) => { P[p] = TRACK_NAMES[k]; });
  const got = vm.runInNewContext("(" + src + ")", { PID2NAME: P, console })(page(X)).map((r) => r.place + r.rno + "R").join(" ");
  if (got !== want) ng(f, got, "期待", want);
}
for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith(".js") && x !== "ridcheck.js")) if (/\.slice\(-4\), 10\)/.test(fs.readFileSync(path.join(__dirname, f), "utf8"))) ng(f, "後ろ4桁をレース番号にしている");
if (bad) process.exit(1);
console.log("一致(順延を含む 5レース × 4つの読み取り)");
