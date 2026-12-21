// d3tcheck.js — Ⓓの三連単1点の記録(d3t.js・results.js の writeDaily)の確かめ。合わなければ終了コード1
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const D3T = require("./d3t.js"), EVD = require("./evd.js");
const TK = require("./tenkai.js").load(require("./tenkai-model.json"));
let bad = 0, n3 = 0; const ng = (...a) => { bad++; console.log("★NG", ...a); };
// ① 全部の3人の組で、記録した順番 = 展開予想の6通りのうち確率がいちばん高い順番(そのまま数え直して比べる)
const X = require("./test/tenkai_fixture.json"); let races = 0;
for (const x of X) {
  const n = x.input.n, tri = TK.predict(x.input).tri, cars = Object.keys(x.input.R).map(Number).sort((a, b) => a - b);
  const s = D3T.encode(tri, n);
  if (cars.some((c, i) => c !== i + 1)) { if (s !== null) ng("車番がそろわないのに記録がある", x.id); continue; }
  races++;
  if (typeof s !== "string" || s.length !== D3T.combos(n).length) { ng("長さ", x.id, s); continue; }
  for (const c of EVD.trioCombos(n)) {
    const best = tri.filter((t) => c.includes(t[0]) && c.includes(t[1]) && c.includes(t[2])).sort((a, b) => b[3] - a[3]);
    if (best.length !== 6) ng("6通り無い", x.id, c);
    if (D3T.ticket(s, c.join("="), n) !== best[0].slice(0, 3).join("-")) ng("順番が違う", x.id, c); n3++;
  }
}
if (races < 30) ng("確かめたレースが少ない", races);
// ② 形がおかしいときは null(記録しない)
for (const [o3, t, n] of [[undefined, "1=2=3", 7], ["0", "1=2=3", 7], ["0".repeat(35), "1=2=8", 7], ["0".repeat(35), "3=2=1", 7], ["9".repeat(35), "1=2=3", 7]]) if (D3T.ticket(o3, t, n) !== null) ng("null のはず", o3, t);
if (D3T.encode([[1, 2, 3, 0.5]], 5) !== null) ng("欠けた三連単は null のはず");
// ③ writeDaily: 順番の記録があるⒹの行だけ 12・13番目が付く(的中・外れ・3着待ち・払戻不明)。無い行は10個のまま・ほかの列は同じ
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "d3t-")), { writeDaily } = require("./results.js");
  const riders = [1, 2, 3, 4, 5, 6, 7].map((c) => [c, 30, 100, 0, c, 50 - c, 90 - c, "東京", 40, 20, null, c]);
  const cs = EVD.trioCombos(7), o = cs.map((_, i) => 30 + i * 6); let pick = null;
  for (let i = 0; i < 35 && !pick; i++) { const q = o.slice(); q[i] = 14; const ps = EVD.picks(EVD.evAll(riders, [[1, 2, 3], [4, 5], [6, 7]], "立川", q, 7), false); if (ps.length) pick = [ps[0].ticket, q]; }
  if (!pick) ng("試験用のⒹの組が作れない");
  else {
    const [tk, q] = pick, [a, b, c] = tk.split("=").map(Number), o3 = cs.map(() => "4").join(""), want = c + "-" + a + "-" + b;   // 4 = z-x-y
    const base = { date: "20270101", place: "立川", klass: "a12", grade: "", riders, lines: [[1, 2, 3], [4, 5], [6, 7]], ranks: [1, 2, 3], p3fpay: 1400, p2pay: 300 };
    const E = [["1R", c, a, b, 5000, o3], ["2R", a, b, c, 5000, o3], ["3R", c, a, null, null, o3], ["4R", c, a, b, null, o3], ["5R", c, a, b, 5000, undefined]].map(([r, f, s, t, p, z]) => ({ ...base, raceNo: r, id: "20270101_立川_" + r, f, s, t, p3pay: p, o3: z }));
    fs.writeFileSync(path.join(dir, "odds-202701.json"), JSON.stringify({ races: Object.fromEntries(E.map((e) => [e.id, { cars: 7, o: q }])) }));
    const log = console.log; console.log = () => {}; try { writeDaily(dir, { 20270101: E }, () => []); } finally { console.log = log; }
    const d = JSON.parse(fs.readFileSync(path.join(dir, "daily.json"), "utf8")).days["20270101"].d, get = (r) => d.find((x) => x[1] === r && x[3] === tk);
    const exp = { "1R": 5000, "2R": 0, "3R": null, "4R": null };
    for (const [r, pay] of Object.entries(exp)) { const x = get(r); if (!x || x.length !== 13 || x[10] !== null || x[11] !== want || x[12] !== pay) ng("writeDaily", r, JSON.stringify(x), "期待", want, pay); }
    if (!get("5R") || get("5R").length !== 10) ng("記録が無い行は10個のはず", JSON.stringify(get("5R")));
    if (JSON.stringify(get("1R").slice(0, 10)) !== JSON.stringify(get("5R").map((v, i) => (i === 1 ? "1R" : v)))) ng("ほかの列が変わった");
  }
  fs.rmSync(dir, { recursive: true });
}
if (bad) process.exit(1);
console.log("一致(" + races + "レース・" + n3 + "組の順番、成績の行 5通り)");
