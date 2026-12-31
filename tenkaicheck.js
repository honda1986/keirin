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
// calib(表示の%を実際に合わせる・§4-85): 順番・印は同じ / 15%までは何もしない / 確率の合計が1・3連複と着順と筋書きが3連単の足し算と合う / 元の結果は書き換えない
{
  const ng = (...a) => { bad++; console.log("★calib", ...a); }, C = T.CALIB, ev = (z, n) => { let i = 0; const m = {}; for (const [a, b, c, p] of z.tri) { const k = [a, b, c].sort((u, v) => u - v).join("="); m[k] = (m[k] || 0) + p; } const o = []; for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) for (let c = b + 1; c <= n; c++) o.push(m[a + "=" + b + "=" + c] ? 0.75 / m[a + "=" + b + "=" + c] : 9999.9); return o; };
  if (T.model.version !== C.model) ng("展開モデルの版が変わった。表示の%の曲線(CALIB)を決め直す", T.model.version, C.model);
  for (let p = 0.005, q = 0; p < 0.95; p += 0.005) { const y = T.calibTop(p); if (y < q || y < p - 1e-12 || y >= 1 || (p <= C.x[0] && y !== p)) ng("曲線", p, y); q = y; }
  C.x.forEach((x, i) => { if (Math.abs(T.calibTop(x) - C.y[i]) > 1e-9) ng("結び目", x, T.calibTop(x)); });
  let nc = 0, n0 = 0; const one = (r, id) => {
    const keep = JSON.stringify([r.tri, r.fuku, r.place, r.pw, r.scenarios]), y = T.calib(r);
    if (JSON.stringify([r.tri, r.fuku, r.place, r.pw, r.scenarios]) !== keep) ng("元の結果を書き換えた", id);
    if (r.tri[0][3] <= C.x[0]) { n0++; if (y !== r) ng("15%以下なのに直した", id); return; }
    nc++; const near = (a, b, e) => Math.abs(a - b) <= e, sum = (o) => o.reduce((a, v) => a + v, 0);
    if (!near(y.tri[0][3], T.calibTop(r.tri[0][3]), 1e-6)) ng("1番手の%", id, y.tri[0][3]);
    if (!near(sum(y.tri.map((t) => t[3])), 1, 1e-9)) ng("合計", id);
    if (y.tri.some((t, i) => t.slice(0, 3).join() !== r.tri[i].slice(0, 3).join() || (i && t[3] > y.tri[i - 1][3] + 1e-12))) ng("3連単の順番", id);
    if (y.fuku.some((f, i) => f[0] !== r.fuku[i][0] || (i && f[1] > y.fuku[i - 1][1]))) ng("3連複の順番", id);
    if (T.marks(y).map((m) => m.mark + m.car).join() !== T.marks(r).map((m) => m.mark + m.car).join()) ng("印", id);
    for (const c of Object.keys(y.place)) { if (!near(y.place[c][0], y.pw[c], 1e-9)) ng("1着", id, c); if (!near(sum(y.scenarios.map((x) => x.p * (x.win[c] || 0))), y.pw[c], 1e-6)) ng("筋書きの1着", id, c); }
    if (y.scenarios.some((x, i) => x.p !== r.scenarios[i].p) || y.pS !== r.pS || y.lead !== r.lead) ng("筋書き・前受け・主導権の確率が変わった", id);
    if (y.fuku[0][1] < y.tri[0][3]) ng("3連複より3連単が高い", id);
    if (!near(y.kimari.nige + y.kimari.makuri + y.kimari.sashi, 1, 1e-9)) ng("決まり手の合計", id);
  };
  for (const x of X) { const r = T.predict(x.input), n = x.input.n; one(r, x.id); const m = T.withOdds(r, ev(r, n), n); if (m) one(m, x.id + " オッズ込み"); for (let s = 0; s < r.lines.length; s++) one(T.given(x.input, s, s), x.id + " 選択"); }
  if (nc < 10 || n0 < 10) ng("確かめた数が少ない", nc, n0);
  console.log(`calib: 直した ${nc}・そのまま ${n0}(順番と印は同じ・足し算が合う)`);
}
// pass(番手に差される確率・§4-86): 2人以上のラインごとに1つ・競りは計算しない / 3連単の足し算と合う / 元の結果は書き換えない・オッズ込みを渡しても同じ
{
  const ng = (...a) => { bad++; console.log("★pass", ...a); }, C = T.PASS, f = (k, q) => { const c = Math.min(0.99, Math.max(0.01, q)); return 1 / (1 + Math.exp(-C[k][0]) * Math.pow((1 - c) / c, C[k][1])); };
  if (T.model.version !== C.model) ng("展開モデルの版が変わった。差される確率の補正(PASS)を決め直す", T.model.version, C.model);
  let np = 0, ns = 0;
  for (const x of X) {
    const r = T.predict(x.input), keep = JSON.stringify(r), o = T.pass(x.input, r), big = x.input.lines.filter((l) => l.length >= 2);
    if (JSON.stringify(r) !== keep) ng("元の結果を書き換えた", x.id);
    if (JSON.stringify(T.pass(x.input)) !== JSON.stringify(o) || JSON.stringify(T.pass(x.input, Object.assign({}, r, { oddsMixed: true, tri: [] }))) !== JSON.stringify(o)) ng("渡す結果で変わる", x.id);
    if (x.input.klass !== "girls" && o.length !== big.length) ng("本数", x.id, o.length, big.length);
    for (const y of o) {
      const l = x.input.lines[y.li]; if (l[0] !== y.head || l[1] !== y.second) ng("先頭・番手", x.id);
      if (y.seri) { ns++; if (y.all != null || y.led != null) ng("競りなのに計算した", x.id); continue; }
      np++;
      const q = (tri) => { const at = (t, c) => { const i = t.slice(0, 3).indexOf(c); return i < 0 ? 9 : i; }; let u = 0, d = 0; for (const t of tri) { const i = at(t, y.head), j = at(t, y.second); if (i === j) continue; d += t[3]; if (j < i) u += t[3]; } return u / d; };
      if (Math.abs(y.all - f("all", q(T.calib(r).tri))) > 1e-9 || Math.abs(y.led - f("led", q(T.calib(T.given(x.input, null, y.li)).tri))) > 1e-9) ng("足し算が合わない", x.id, y);
      if (!(y.all > 0 && y.all < 1 && y.led > 0 && y.led < 1)) ng("範囲", x.id, y);
    }
    if (big.length) { const l = big[0], z = T.pass(Object.assign({}, x.input, { seri: [[l[1], 99]] })).find((y) => y.head === l[0]); if (x.input.klass !== "girls" && !(z && z.seri && z.all == null)) ng("競りを外していない", x.id); }
    if (T.pass(Object.assign({}, x.input, { klass: "girls" })).length) ng("ガールズで出した", x.id);
  }
  if (np < 20) ng("確かめた数が少ない", np);
  console.log(`pass: ${np}本のラインで確かめた(競りで計算しない ${ns}本)`);
}
console.log(`${X.length}レース 差の最大 ${worst.toExponential(2)}`);
if (bad || worst > 1e-5) { console.log("★一致しません"); process.exit(1); }
console.log("一致");
