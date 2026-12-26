// cancelcheck.js — 開催中止の見つけ方(live.js の isCancelPage・findCancelled)の確かめ。合わなければ終了コード1
"use strict";
const { isCancelPage, findCancelled } = require("./live.js");
let bad = 0; const eq = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log("★NG", name, g, "期待", w); } };
const CX = '<ul><li>初 日</li></ul><div class="msg">グインしてご利用ください。</div><p>中止になりました。</p>', OK = '<ul><li>ライブ映像</li><li><span>中止</span> レース詳細 (初 日)</li></ul><script>var m="中止になりました";</script><p>1R</p>';   // OK = ほかの日が中止の開催(2026-12-26 西武園の形)
eq("中止のページ", isCancelPage(CX), true); eq("ほかの日だけ中止・スクリプトの中の文字", isCancelPage(OK), false); eq("空", isCancelPage(null), false);
const R = (p, n, h) => Array.from({ length: n }, (_, i) => ({ place: p, raceNo: i + 1 + "R", startTime: h + i + ":05", url: p + "_" + (i + 1) + "R" }));
const run = async (races, done, prev, cancel, fail = [], old = []) => { let pages = 0; const s = await findCancelled(races, new Set(done), new Set(prev), async (u) => { pages++; if (fail.includes(u)) throw new Error("x"); return cancel.includes(u) ? CX : OK; }, 0, (x) => old.includes(x.url)); return [[...s].sort(), pages]; };
const ks = (p, a, b) => Array.from({ length: b - a + 1 }, (_, i) => p + "_" + (a + i) + "R");
(async () => {
  const A = R("甲", 6, 9), B = R("乙", 5, 9);
  eq("中止なし(場ごとに1ページだけ)", await run([...A, ...B], [], [], []), [[], 2]);
  eq("甲だけ全部中止", await run([...A, ...B], [], [], ks("甲", 1, 6)), [ks("甲", 1, 6), 7]);
  eq("2回目は場ごとに1ページ", await run([...A, ...B], [], ks("甲", 1, 6), ks("甲", 1, 6)), [ks("甲", 1, 6), 2]);
  eq("4Rから中止(3Rまで結果あり)", await run(A, ks("甲", 1, 3), [], ks("甲", 4, 6)), [ks("甲", 4, 6), 3]);
  eq("1レースだけ中止", (await run(A, ks("甲", 1, 2), [], ["甲_3R"]))[0], ["甲_3R"]);
  eq("中止が取り消された", await run(A, [], ks("甲", 1, 6), []), [[], 1]);
  eq("ページが取れないときは前のまま", await run(A, [], ks("甲", 1, 6), ks("甲", 1, 6), ["甲_1R"]), [ks("甲", 1, 6), 1]);
  eq("途中の1ページだけ取れない(次の回で足す)", (await run(A, [], [], ks("甲", 1, 6), ["甲_4R"]))[0], ["甲_1R", "甲_2R", "甲_3R", "甲_5R", "甲_6R"]);
  eq("結果の無い古いレースの後の中止", (await run(A, ["甲_1R"], [], ks("甲", 4, 6), [], ["甲_2R", "甲_3R"]))[0], ks("甲", 4, 6));
  eq("結果が出たレースは中止にしない", (await run(A, ["甲_1R"], ks("甲", 1, 6), ks("甲", 2, 6)))[0], ks("甲", 2, 6));
  eq("9時台と10時台の順(9:05 が先)", (await run([{ place: "丙", raceNo: "2R", startTime: "10:05", url: "丙_2R" }, { place: "丙", raceNo: "1R", startTime: "9:05", url: "丙_1R" }], [], [], ["丙_2R"]))[1], 1);
  if (bad) process.exit(1); console.log("一致(ページの見分け 3・場面 11)");
})();
