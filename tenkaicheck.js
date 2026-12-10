// tenkaicheck.js — tenkai.js(アプリの展開予想)が Python(analysis/tenkai)と同じ確率を出すか。ずれたら終了コード1
"use strict";
const T = require("./tenkai.js").load(require("./tenkai-model.json"));
const X = require("./test/tenkai_fixture.json");
let worst = 0, bad = 0;
for (const x of X) {
  const r = T.predict(x.input);
  for (const [c, v] of Object.entries(x.pw)) worst = Math.max(worst, Math.abs(r.pw[c] - v));
  for (const [c, v] of Object.entries(x.det || {})) worst = Math.max(worst, Math.abs((r.det[c] || 0) - v));
  if (x.det && Object.keys(x.det).length !== Object.keys(r.det).length) { bad++; console.log("離れる確率の人数が違う", x.id); }
  x.top.forEach(([a, b, c, p], i) => {
    const t = r.tri.find((q) => q[0] === a && q[1] === b && q[2] === c);
    if (!t) { bad++; console.log("組が無い", x.id, a, b, c); return; }
    worst = Math.max(worst, Math.abs(t[3] - p));
    if (i === 0 && (r.tri[0][0] !== a || r.tri[0][1] !== b || r.tri[0][2] !== c)) { bad++; console.log("1番手が違う", x.id, r.tri[0], [a, b, c]); }
  });
}
// given: 選ばなければ predict と同じ。前受け・主導権を選ぶと、その筋書きだけで確率の合計が1・見込みは pS×pB
let gWorst = 0;
for (const x of X) {
  const r = T.predict(x.input), g = T.given(x.input, null, null);
  r.tri.forEach((t, i) => { gWorst = Math.max(gWorst, Math.abs(t[3] - g.tri[i][3])); if (t[0] !== g.tri[i][0] || t[1] !== g.tri[i][1] || t[2] !== g.tri[i][2]) { bad++; console.log("given の並びが違う", x.id); } });
  const nl = r.lines.length;
  for (let s = 0; s < nl; s++) for (let b = 0; b < nl; b++) {
    const h = T.given(x.input, s, b); if (!h) { bad++; console.log("given が出せない", x.id, s, b); continue; }
    const sum1 = Object.values(h.place).reduce((a, v) => a + v[0], 0), sumT = h.tri.reduce((a, t) => a + t[3], 0);
    if (Math.abs(sum1 - 1) > 1e-9 || Math.abs(sumT - 1) > 1e-9 || Math.abs(h.pSel - r.pS[s] * r.pB[s][b]) > 1e-12) { bad++; console.log("given の合計が合わない", x.id, s, b, sum1, sumT); }
  }
}
console.log(`given: 選ばないときの predict との差の最大 ${gWorst.toExponential(2)}・全部の前受け×主導権で合計1`);
if (gWorst > 1e-12) bad++;
console.log(`${X.length}レース 差の最大 ${worst.toExponential(2)}`);
if (bad || worst > 1e-5) { console.log("★一致しません"); process.exit(1); }
console.log("一致");
