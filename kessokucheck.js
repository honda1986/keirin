// kessoku.js の突き合わせ(test/kessoku_fixture.json = 分析で Python が出した決着しやすさ)。node kessokucheck.js
"use strict";
const KS = require("./kessoku.js");
const { T } = require("./bankdata.js");
const { VP } = require("./hotloc.js");
const fx = require("./test/kessoku_fixture.json");
let bad = 0, max = 0;
for (const r of fx.rows) {
  const p = KS.prob(KS.features({ ...r.in, bank: T[r.in.place], vp: VP[r.in.place] }));
  if (p == null) { bad++; console.log("✗", r.id, "出せない"); continue; }
  max = Math.max(max, Math.abs(p - r.p));
  if (Math.abs(p - r.p) > 1e-4) { bad++; console.log("✗", r.id, p, r.p); }
}
// 出さないはずの例: 6車・ガールズ・印が無い・本命ラインが1人
const r0 = fx.rows[0].in, base = { ...r0, bank: T[r0.place], vp: VP[r0.place] };
const none = [
  ["6車", { ...base, n: 6 }], ["ガールズ", { ...base, grade: "Ｌ級ガールズ予選" }], ["印が無い", { ...base, cm: {} }],
  ["本命ラインが1人", { ...base, lines: base.ranked.map((c) => [c]) }],
];
for (const [nm, o] of none) if (KS.features(o) !== null) { bad++; console.log("✗", nm, "なのに出した"); }
if (KS.band(0.2) !== 0 || KS.band(0.3) !== 1 || KS.band(0.5) !== 2) { bad++; console.log("✗ 3つの分け方"); }
console.log(bad ? "✗ 合わない " + bad + " 件" : "✓ " + fx.rows.length + "レースで一致(差の最大 " + max.toExponential(1) + ")・出さない例 " + none.length + "つ・3つの分け方も OK");
process.exitCode = bad ? 1 : 0;
