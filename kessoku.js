// ============================================================
// kessoku.js — 決着しやすさ: 本命ライン(予想1位の選手のライン)の先頭・番手で1・2着(2車複)になる見込み(2026-12-09〜・hikitsugi §4-76)
//   fetch.js(出走表を取るときに races.json の kp に入れる)・index.html(表示)で共用。★表示と記録だけ(買い方は変えない)
//
//   計算式 = ロジスティック回帰。2022-01〜2026-10 の 7車・9車(記者の予想印のあるレース)97,110R で作った(倍率は使わないので朝から分かる)
//     材料: 車立て・並び(本命ラインの人数・ライン数・単騎の数)・先頭と番手の競走得点・ラインの外の最高得点との差・ほかのラインの先行型の数・
//           脚質・決まり手(逃げ・捲り・差し・マーク)・S・B・勝率・2連対率・年齢・級班・予想の順位・同じ府県・地元・バンク・級・段階・記者の印
//     その年を除いて作って当てると AUC 0.722(いちばん決着しやすい10%は約7割が先頭・番手で決着、しにくい10%は約1割)。全体の平均は34%
//   3つに分ける(全レースの3分の1ずつ): しにくい(25%未満)/ ふつう(25〜42%)/ しやすい(42%以上)
//   ★見つけたこと(§4-76): Ⓐ(aifav.js)はアプリの記録 2025-01〜2026-10 で 決着しにくい 135%(430点)/ ふつう 104% / しやすい 90%。
//     2025・2026 とも同じ向き。ただし色々試して見つけた差で、締切前の倍率では確かめていない → まず記録を取る(はむさん 2026-12-09)
//   7車・9車以外・ガールズ・記者の印が無い(先頭に印が無いときも)・本命ラインが1人のレースは出さない(null)
// ============================================================
(function (root) {
  "use strict";
  const M = {"num":["n","hl","nlines","nsingle","a_sc","b_sc","oth_max_sc","d1","d2","d3","n_rival_senko","rival_nige_max","a_nige","a_makuri","a_B","a_S","b_mark","b_sashi","a_win_r","b_win_r","a_niren","b_niren","a_age","b_age","rk_a","rk_b","bank","straight","bank_nige","bank_sashi","a_senko","same_pref","a_loc","b_loc","hon_is_a"],"mean":[7.188323,2.780445,3.230687,0.598754,90.393338,89.845246,90.252601,0.123534,-0.548092,2.207347,1.292524,4.155072,4.931006,3.685192,9.453372,4.632376,2.2917,4.118628,29.158981,14.112375,46.448619,30.736681,29.58303,42.11246,1.565791,2.49792,396.047348,53.931016,25.118222,45.345195,0.853929,0.220235,0.079631,0.13287,0.69723],"std":[0.584109,0.644554,0.606104,0.781855,11.736265,12.311436,11.836055,4.968481,5.788905,5.751731,0.782742,3.32802,3.991554,2.768195,5.468245,4.289486,1.884082,2.900473,18.117553,11.069996,19.040609,14.891558,6.647545,7.086137,1.088175,1.513919,37.634828,7.616361,3.416127,4.859509,0.35318,0.414407,0.270723,0.339436,0.459459],"wn":[-0.085096,0.198588,0.174963,-0.13711,-0.186596,-0.046685,-0.011753,0.408231,0.279013,0.09949,-0.079869,-0.127564,0.088643,0.026616,0.020994,-0.076563,0.026057,0.05983,0.130678,-0.009276,0.050981,0.008971,-0.044343,-0.065528,-0.128861,-0.233694,0.017998,-0.002945,0.046013,-0.038519,0.032953,0.008074,0.025262,0.053359,0.031968],"cat":{"klass":{"?":-0.114655,"A":-0.275904,"S":-0.057972},"stage":{"一般":-0.056663,"予選":0.135192,"他":-0.098159,"決勝":-0.126039,"特選":-0.166005,"選抜":-0.136855},"a_kyaku":{"両":-0.089643,"追":-0.331517,"逃":-0.027371},"b_kyaku":{"両":-0.084836,"追":-0.162482,"逃":-0.201212},"mk_a":{"×":0.149627,"▲":-0.499406,"△":-0.21458,"○":0.395724,"◎":0.119008,"注":-0.398903},"mk_b":{"-":-0.052861,"×":0.047784,"▲":-0.338451,"△":-0.183457,"○":0.402137,"◎":-0.077037,"注":-0.246645},"a_cls":{"A1":-0.048791,"A2":-0.118046,"A3":-0.193329,"S1":-0.064082,"S2":-0.222659,"SS":0.198377},"b_cls":{"A1":-0.029472,"A2":-0.127223,"A3":-0.203471,"S1":0.042891,"S2":0.032562,"SS":-0.163817}},"b":-0.459658,"bands":[0.2496,0.4171]};
  const NAME = ["しにくい", "ふつう", "しやすい"];
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : 0);
  const senko = (e) => e.kyaku === "逃" || num(e.nige) >= 3;
  const STAGES = ["決勝", "準決", "特選", "選抜", "予選", "一般", "初日"];
  // o: { n, lines: [[車番…]…], ranked: [予想の順の車番], riders: { 車番: { score, win, niren, age, pref, cls, nige, makuri, sashi, mark, kyaku, S, B } },
  //      cm: { 車番: 印 }, grade: "Ｓ級予選 …", bank: bankdata.js の T[場], vp: 地元の府県(hotloc.js の VP[場]) }
  // → 材料の値 { 名前: 値 }(作れないときは null)
  function features(o) {
    if (!o || (o.n !== 7 && o.n !== 9) || !Array.isArray(o.ranked) || !o.ranked.length || !o.riders) return null;
    const gr = String(o.grade || "");
    const klass = gr.includes("Ｓ級") ? "S" : gr.includes("Ｌ級") || gr.includes("ガールズ") ? "L" : gr.includes("Ａ級") ? "A" : "?";
    if (klass === "L") return null;
    const cm = o.cm || {};
    if (Object.keys(cm).length < 3) return null;                 // 記者の印が無い(作ったときのデータと合わない)
    const lines = (o.lines || []).filter((l) => Array.isArray(l) && l.length);
    const hon = lines.find((l) => l.includes(o.ranked[0]));
    if (!hon || hon.length < 2) return null;
    const a = hon[0], b = hon[1], R = o.riders, A = R[a] || {}, B = R[b] || {};
    if (!cm[a]) return null;                                      // 先頭に記者の印が無い(作ったときのデータに入っていない)
    const cars = Object.keys(R).map(Number), others = cars.filter((c) => !hon.includes(c));
    const oth = lines.filter((l) => l !== hon), leaders = oth.filter((l) => l.length >= 2).map((l) => l[0]), singles = oth.filter((l) => l.length === 1).map((l) => l[0]);
    const sc = (c) => num((R[c] || {}).score);
    const othMax = others.length ? Math.max(...others.map(sc)) : null, leadMax = leaders.length ? Math.max(...leaders.map(sc)) : null;
    const rk = (c) => { const i = o.ranked.indexOf(c); return i >= 0 ? i + 1 : o.n; };
    const pa = A.pref || "", pb = B.pref || "", bank = Array.isArray(o.bank) ? o.bank : [];
    const f = {
      n: o.n, hl: hon.length, nlines: lines.length, nsingle: lines.filter((l) => l.length === 1).length,
      a_sc: sc(a), b_sc: sc(b), oth_max_sc: othMax, d1: othMax == null ? null : sc(a) - othMax, d2: sc(b) - sc(a),
      d3: (leadMax != null ? leadMax : othMax) == null ? null : sc(a) - (leadMax != null ? leadMax : othMax),
      n_rival_senko: leaders.concat(singles).filter((c) => senko(R[c] || {})).length,
      rival_nige_max: Math.max(0, ...leaders.concat(singles).map((c) => num((R[c] || {}).nige))),
      a_nige: num(A.nige), a_makuri: num(A.makuri), a_B: num(A.B), a_S: num(A.S), b_mark: num(B.mark), b_sashi: num(B.sashi),
      a_win_r: num(A.win), b_win_r: num(B.win), a_niren: num(A.niren), b_niren: num(B.niren), a_age: num(A.age), b_age: num(B.age),
      rk_a: rk(a), rk_b: rk(b), bank: bank[0], straight: bank[1], bank_nige: bank[6], bank_sashi: bank[8],
      a_senko: senko(A) ? 1 : 0, same_pref: pa !== "" && pa === pb ? 1 : 0, a_loc: o.vp && pa === o.vp ? 1 : 0, b_loc: o.vp && pb === o.vp ? 1 : 0,
      hon_is_a: o.ranked[0] === a ? 1 : 0,
      klass, stage: STAGES.find((s) => gr.includes(s)) || "他",
      a_kyaku: A.kyaku || "-", b_kyaku: B.kyaku || "-", mk_a: cm[a] || "-", mk_b: cm[b] || "-", a_cls: A.cls || "-", b_cls: B.cls || "-",
    };
    return f;
  }
  // 材料 → 見込み(0〜1)
  function prob(f) {
    if (!f) return null;
    let z = M.b;
    M.num.forEach((k, i) => { z += M.wn[i] * (num(f[k]) - M.mean[i]) / M.std[i]; });
    for (const c of Object.keys(M.cat)) { const w = M.cat[c][f[c]]; if (typeof w === "number") z += w; }
    return 1 / (1 + Math.exp(-z));
  }
  // 0 = しにくい / 1 = ふつう / 2 = しやすい
  const band = (p) => (typeof p !== "number" ? null : p < M.bands[0] ? 0 : p < M.bands[1] ? 1 : 2);
  // parseCard の選手(entries)から riders を作る(fetch.js 用)
  function ridersOf(entries) {
    const R = {};
    for (const e of entries || []) R[e.car] = { score: e.score, win: e.rate ? e.rate.win : null, niren: e.rate ? e.rate.niren : null, age: e.age, pref: e.pref, cls: e.grade,
      nige: e.k ? e.k.nige : null, makuri: e.k ? e.k.makuri : null, sashi: e.k ? e.k.sashi : null, mark: e.k ? e.k.mark : null, kyaku: e.kyaku, S: e.S, B: e.B };
    return R;
  }
  const api = { M, NAME, features, prob, band, ridersOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KESSOKU = api;
})(typeof window !== "undefined" ? window : this);
