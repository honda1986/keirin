// hotconfcheck.js — hotconf.js の marksFromText(出走表の予想印を読む)の確かめ。合わなければ終了コード1
//   ページ全体のテキスト(2026-12 の Kドリームス: 印のあとに数字が1行入る)と、短くしたテキスト(raw: 印のすぐあとが枠番・1番車の印は入らない)の両方
"use strict";
const H = require("./hotconf.js");
const pad = (n) => Array.from({ length: n }, (_, i) => String((i * 7) % 50) + ".0");   // 選手ごとの成績の行(印・枠番と紛れない数字)
const R = [   // [印, 印のあとの数字, 枠番, 車番, 名前, 府県/年齢/期](2026-12-19 川崎1R の並び)
  ["×", "5", 1, 1, "佐々木 堅次", "福　島/32/113"], ["▲", "5", 2, 2, "山崎 泰己", "岡　山/37/101"], ["◎", "4", 3, 3, "安倍 大成", "埼　玉/28/121"],
  ["△", "5", 4, 4, "稲毛 知也", "和歌山/28/123"], ["注", "5", 5, 5, "鷲田 幸司", "福　井/41/92"], [null, null, 6, 6, "出澤 拓也", "神奈川/35/111"],
  ["○", "5", 6, 7, "柴田 洋輔", "東　京/40/92"], [null, null, 6, 8, "佐藤 成人", "奈　良/52/71"]];
const page = (extra, withCar1Mark) => {
  const L = ["川崎競輪 レース詳細", "2026年12月19日 レース詳細 1R", "3連", "対率"];
  R.forEach(([m, x, w, c, nm, pf], k) => {
    if (m && (k > 0 || withCar1Mark)) { L.push(m); if (extra) L.push(x); }
    L.push(String(w), String(c), nm, pf, ...pad(17));
  });
  R.forEach(([m, x, w, c, nm, pf]) => { L.push("走り評"); if (m) { L.push(m); if (extra) L.push(x); } L.push(String(w), String(c), nm, pf, "詳細"); });   // 2周目(別タブ)
  return L.join("\n");
};
const want = { 1: "×", 2: "▲", 3: "◎", 4: "△", 5: "注", 7: "○" };
let bad = 0;
const check = (name, got, inferred) => {
  const ok = JSON.stringify(got.cm) === JSON.stringify(want) && got.inferred === inferred && got.cars === 8;
  console.log((ok ? "OK " : "★NG ") + name + " " + JSON.stringify(got));
  if (!ok) bad++;
};
check("ページ全体(印のあとに数字)", H.marksFromText(page(true, true)), false);
check("前の形(印のすぐあとが枠番)", H.marksFromText(page(false, true)), false);
check("短くしたテキスト(1番車の印なし → 推定)", H.marksFromText(page(false, false)), true);
// ◎の位置: 本命ライン 3-1-5(◎は3 = 先頭)・1-3-5(◎は番手)・ほかのライン
const cm = H.toStr(H.marksFromText(page(true, true)).cm);
const pos = [H.posOf([[3, 1, 5], [2, 4], [7, 6, 8]], "1=3=5", cm), H.posOf([[1, 3, 5], [2, 4]], "1=3=5", cm), H.posOf([[2, 4, 7], [3, 1, 5]], "2=4=7", cm)];
console.log((JSON.stringify(pos) === "[1,2,4]" ? "OK " : "★NG ") + "◎の位置 " + JSON.stringify(pos) + " (" + cm + ")");
if (JSON.stringify(pos) !== "[1,2,4]") bad++;
if (bad) { console.log("★一致しません"); process.exit(1); }
console.log("一致");
