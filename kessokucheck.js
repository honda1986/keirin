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
// 出さないはずの例: ガールズ・並びが全員単騎・4車
const r0 = fx.rows.find((r) => Object.values(r.in.cm).includes("◎")).in, base = { ...r0, bank: T[r0.place], vp: VP[r0.place] };
const none = [
  ["ガールズ", { ...base, grade: "Ｌ級ガールズ予選" }], ["並びが全員単騎", { ...base, lines: base.ranked.map((c) => [c]) }], ["4車", { ...base, n: 4 }],
];
for (const [nm, o] of none) if (KS.features(o) !== null || !KS.reason(o)) { bad++; console.log("✗", nm, "なのに出した"); }
// 出す例: 記者の印が無い(印を使わない式)・予想1位が単騎(予想順位がいちばん上の選手がいるライン)
const fNo = KS.features({ ...base, cm: {} });
if (!fNo || fNo._mk !== false || KS.prob(fNo) == null) { bad++; console.log("✗ 印が無いと出ない"); }
const multi = base.lines.filter((l) => l.length >= 2);
if (multi.length) {
  const solo = 99, lines = base.lines.concat([[solo]]), riders = { ...base.riders, [solo]: base.riders[base.ranked[0]] };
  const f1 = KS.features({ ...base, n: base.n, lines, riders, ranked: [solo].concat(base.ranked) });
  if (!f1 || f1.hon_single !== 1) { bad++; console.log("✗ 予想1位が単騎のとき"); }
}
if (KS.band(0.2) !== 0 || KS.band(0.3) !== 1 || KS.band(0.5) !== 2) { bad++; console.log("✗ 3つの分け方"); }
const nMk = fx.rows.filter((r) => Object.values(r.in.cm).includes("◎")).length;
console.log(bad ? "✗ 合わない " + bad + " 件" : "✓ " + fx.rows.length + "レース(印あり " + nMk + "・印なしの式 " + (fx.rows.length - nMk) + ")で一致(差の最大 " + max.toExponential(1) + ")・出さない例 " + none.length + "つ・印が無い・予想1位が単騎・3つの分け方も OK");
process.exitCode = bad ? 1 : 0;
