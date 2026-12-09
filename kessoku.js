// ============================================================
// kessoku.js — 決着しやすさ: 本命ライン(予想1位の選手のライン)の先頭・番手で1・2着(2車複)になる見込み(2026-12-09〜・hikitsugi §4-76)
//   fetch.js(出走表を取るときに races.json の kp に入れる)・index.html(表示)で共用。★表示と記録だけ(買い方は変えない)
//
//   計算式 = ロジスティック回帰。2022-01〜2026-10 のガールズ以外 112,253R で作った(倍率は使わないので朝から分かる)。2本ある:
//     印あり(mk): 記者の◎があるレース。印なし(nomk): 印がまだ・無い・◎が読めない出走表のとき(全部のレースで作った。少しだけ当たりにくい)
//     材料: 車立て・並び(本命ラインの人数・ライン数・単騎の数)・先頭と番手の競走得点・ラインの外の最高得点との差・ほかのラインの先行型の数・
//           脚質・決まり手(逃げ・捲り・差し・マーク)・S・B・勝率・2連対率・年齢・級班・予想の順位・同じ府県・地元・バンク・級・段階・記者の印
//     その年を除いて作って当てると AUC 0.727(印あり)/ 0.720(印なし)。全体で先頭・番手で決着は34%
//   予想1位の選手が単騎のときは、2人以上のラインのうち予想順位がいちばん上の選手がいるラインを本命ラインとみなす(材料 hon_single = 1)
//   3つに分ける(全レースの3分の1ずつ): しにくい(24.4%未満)/ ふつう / しやすい(41.7%以上)
//   ★見つけたこと(§4-76): Ⓐ(aifav.js)はアプリの記録 2025-01〜2026-10 で 決着しにくい 128%(521点)/ ふつう 96% / しやすい 105%。
//     2025・2026 とも「しにくい」がいちばん良い。ただし色々試して見つけた差で、確定オッズでの判定 → まず記録を取る(はむさん 2026-12-09)
//   出せないのは ガールズ(ラインが無い)と、並びが全員単騎のレース(並び予想がまだのときも)だけ。reason() がその理由を返す
// ============================================================
(function (root) {
  "use strict";
  const M = {"mk":{"num":["n","hl","nlines","nsingle","a_sc","b_sc","oth_max_sc","d1","d2","d3","n_rival_senko","rival_nige_max","a_nige","a_makuri","a_B","a_S","b_mark","b_sashi","a_win_r","b_win_r","a_niren","b_niren","a_age","b_age","rk_a","rk_b","bank","straight","bank_nige","bank_sashi","a_senko","same_pref","a_loc","b_loc","hon_is_a","hon_single"],"mean":[7.094846,2.774862,3.203618,0.618384,89.871875,89.465763,89.887885,-0.058625,-0.406111,2.02452,1.255131,4.009433,4.770296,3.532102,9.268874,4.557639,2.242358,4.003175,27.947803,13.717148,44.951907,29.995478,29.912144,42.248268,1.624084,2.475868,395.904953,53.947062,25.120133,45.339194,0.844912,0.21877,0.079227,0.130036,0.681535,0.005947],"std":[0.688865,0.647294,0.635154,0.805611,11.982416,12.580952,12.232711,5.19596,5.929494,6.062369,0.797314,3.324268,3.942378,2.7468,5.473535,4.282669,1.865977,2.88868,17.971978,11.061333,19.2088,15.042752,6.800047,7.145089,1.177362,1.504856,37.596567,7.633055,3.412845,4.864339,0.36199,0.413414,0.270095,0.336344,0.465883,0.07689],"wn":[-0.170902,0.205847,0.192733,-0.140492,-0.170555,-0.037043,-0.028602,0.429557,0.266063,0.079073,-0.092968,-0.128222,0.085917,0.02803,0.026111,-0.078859,0.030744,0.063793,0.135352,-0.008755,0.047685,0.008174,-0.042697,-0.063206,-0.16131,-0.235949,0.014939,0.004868,0.03713,-0.055472,0.039311,0.012772,0.020646,0.051716,0.022928,0.038159],"cat":{"ncat":{"5":0.134503,"6":-0.223035,"7":-0.221357,"8":-0.054798,"9":-0.027058},"klass":{"?":-0.071591,"A":-0.268442,"S":-0.051712},"stage":{"一般":-0.02108,"予選":0.143337,"他":-0.102657,"決勝":-0.119674,"特選":-0.156427,"選抜":-0.135243},"a_kyaku":{"両":-0.073762,"追":-0.29778,"逃":-0.020203},"b_kyaku":{"両":-0.065711,"追":-0.141026,"逃":-0.185008},"mk_a":{"-":-0.294547,"×":0.171751,"▲":-0.378264,"△":-0.132896,"○":0.392799,"◎":0.182112,"注":-0.3327},"mk_b":{"-":-0.026,"×":0.004781,"▲":-0.32744,"△":-0.16436,"○":0.383985,"◎":-0.010274,"注":-0.252436},"a_cls":{"A1":-0.028135,"A2":-0.103919,"A3":-0.183858,"S1":-0.058462,"S2":-0.206908,"SS":0.189537},"b_cls":{"A1":-0.016612,"A2":-0.109017,"A3":-0.190283,"S1":0.046922,"S2":0.044296,"SS":-0.167051}},"b":-0.399329},"nomk":{"num":["n","hl","nlines","nsingle","a_sc","b_sc","oth_max_sc","d1","d2","d3","n_rival_senko","rival_nige_max","a_nige","a_makuri","a_B","a_S","b_mark","b_sashi","a_win_r","b_win_r","a_niren","b_niren","a_age","b_age","rk_a","rk_b","bank","straight","bank_nige","bank_sashi","a_senko","same_pref","a_loc","b_loc","hon_is_a","hon_single"],"mean":[7.079731,2.774786,3.199237,0.620607,89.793976,89.37878,89.7914,-0.042849,-0.415196,2.036445,1.248822,3.989916,4.761975,3.521634,9.255726,4.557215,2.240394,3.990931,27.876887,13.664976,44.870362,29.919363,29.951556,42.289373,1.621168,2.473716,395.745699,53.924039,25.128106,45.31686,0.843594,0.218685,0.079713,0.131213,0.682227,0.006102],"std":[0.703573,0.647232,0.636697,0.806063,12.00543,12.600356,12.271937,5.219563,5.946906,6.090657,0.798528,3.323323,3.940841,2.745099,5.476825,4.28534,1.866061,2.888015,17.9674,11.054968,19.224193,15.051632,6.82406,7.151074,1.173617,1.500839,37.654888,7.635125,3.409744,4.862008,0.363241,0.413356,0.270849,0.337634,0.465613,0.077879],"wn":[-0.176019,0.224314,0.236337,-0.169924,-0.168254,-0.030652,-0.054707,0.52556,0.274721,0.101572,-0.111086,-0.146759,0.097243,0.03743,0.025726,-0.09869,0.032953,0.068834,0.142739,-0.010481,0.056845,-0.002249,-0.043209,-0.063725,-0.232493,-0.269602,0.015568,0.006422,0.045383,-0.049442,0.046019,0.011746,0.026681,0.055301,0.039532,0.054832],"cat":{"ncat":{"5":0.104784,"6":-0.152174,"7":-0.16703,"8":-0.066941,"9":-0.011426},"klass":{"?":-0.051893,"A":-0.240832,"S":-6.2e-05},"stage":{"一般":-0.002639,"予選":0.166528,"他":-0.092465,"決勝":-0.113517,"特選":-0.146926,"選抜":-0.103769},"a_kyaku":{"両":-0.000481,"追":-0.351397,"逃":0.05909},"b_kyaku":{"両":-0.028526,"追":-0.094205,"逃":-0.170056},"a_cls":{"A1":0.000973,"A2":-0.098092,"A3":-0.165566,"S1":-0.034495,"S2":-0.233556,"SS":0.237948},"b_cls":{"A1":0.001095,"A2":-0.093327,"A3":-0.170453,"S1":0.06381,"S2":0.071219,"SS":-0.165132}},"b":-0.298204},"bands":[0.2435,0.4169]};
  const NAME = ["しにくい", "ふつう", "しやすい"];
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : 0);
  const senko = (e) => e.kyaku === "逃" || num(e.nige) >= 3;
  const STAGES = ["決勝", "準決", "特選", "選抜", "予選", "一般", "初日"];
  const girlsOf = (o) => { const gr = String(o.grade || ""); const R = o.riders || {}, cs = Object.keys(R);
    return gr.includes("Ｌ級") || gr.includes("ガールズ") || (cs.length > 0 && cs.every((c) => String((R[c] || {}).cls || "").startsWith("L"))); };
  // 本命ライン: 予想1位の選手のライン。予想1位が単騎なら、2人以上のラインのうち予想順位がいちばん上の選手がいるライン
  function honOf(lines, ranked) {
    const h = lines.find((l) => l.includes(ranked[0]));
    if (h && h.length >= 2) return { hon: h, single: 0 };
    const rk = (c) => { const i = ranked.indexOf(c); return i >= 0 ? i : 99; };
    const multi = lines.filter((l) => l.length >= 2);
    if (!multi.length) return null;
    return { hon: multi.reduce((best, l) => (Math.min(...l.map(rk)) < Math.min(...best.map(rk)) ? l : best)), single: 1 };
  }
  // 出せない理由(出せるなら null)
  function reason(o) {
    if (!o || !o.riders || !Array.isArray(o.ranked) || !o.ranked.length || !(o.n >= 5 && o.n <= 9)) return "出走表が読めない";
    if (girlsOf(o)) return "ガールズはラインが無い";
    const lines = (o.lines || []).filter((l) => Array.isArray(l) && l.length);
    if (!honOf(lines, o.ranked)) return "並びが全員単騎・並び予想がまだ";
    return null;
  }
  // o: { n, lines: [[車番…]…], ranked: [予想の順の車番], riders: { 車番: { score, win, niren, age, pref, cls, nige, makuri, sashi, mark, kyaku, S, B } },
  //      cm: { 車番: 印 }(◎が無ければ印なしの式), grade: "Ｓ級予選 …", bank: bankdata.js の T[場], vp: 地元の府県(hotloc.js の VP[場]) }
  // → 材料の値 { 名前: 値 }(出せないときは null。理由は reason)
  function features(o) {
    if (reason(o)) return null;
    const gr = String(o.grade || "");
    const klass = gr.includes("Ｓ級") ? "S" : gr.includes("Ａ級") ? "A" : "?";
    const cm = o.cm || {}, hasMk = Object.values(cm).includes("◎");   // 記者の◎があれば印ありの式(作ったときと同じ決め方)
    const lines = (o.lines || []).filter((l) => Array.isArray(l) && l.length);
    const { hon, single } = honOf(lines, o.ranked);
    const a = hon[0], b = hon[1], R = o.riders, A = R[a] || {}, B = R[b] || {};
    const cars = Object.keys(R).map(Number), others = cars.filter((c) => !hon.includes(c));
    const oth = lines.filter((l) => l !== hon), leaders = oth.filter((l) => l.length >= 2).map((l) => l[0]), singles = oth.filter((l) => l.length === 1).map((l) => l[0]);
    const sc = (c) => num((R[c] || {}).score);
    const othMax = others.length ? Math.max(...others.map(sc)) : null, leadMax = leaders.length ? Math.max(...leaders.map(sc)) : null;
    const rk = (c) => { const i = o.ranked.indexOf(c); return i >= 0 ? i + 1 : o.n; };
    const pa = A.pref || "", pb = B.pref || "", bank = Array.isArray(o.bank) ? o.bank : [];
    return {
      _mk: hasMk,
      n: o.n, hl: hon.length, nlines: lines.length, nsingle: lines.filter((l) => l.length === 1).length,
      a_sc: sc(a), b_sc: sc(b), oth_max_sc: othMax, d1: othMax == null ? null : sc(a) - othMax, d2: sc(b) - sc(a),
      d3: (leadMax != null ? leadMax : othMax) == null ? null : sc(a) - (leadMax != null ? leadMax : othMax),
      n_rival_senko: leaders.concat(singles).filter((c) => senko(R[c] || {})).length,
      rival_nige_max: Math.max(0, ...leaders.concat(singles).map((c) => num((R[c] || {}).nige))),
      a_nige: num(A.nige), a_makuri: num(A.makuri), a_B: num(A.B), a_S: num(A.S), b_mark: num(B.mark), b_sashi: num(B.sashi),
      a_win_r: num(A.win), b_win_r: num(B.win), a_niren: num(A.niren), b_niren: num(B.niren), a_age: num(A.age), b_age: num(B.age),
      rk_a: rk(a), rk_b: rk(b), bank: bank[0], straight: bank[1], bank_nige: bank[6], bank_sashi: bank[8],
      a_senko: senko(A) ? 1 : 0, same_pref: pa !== "" && pa === pb ? 1 : 0, a_loc: o.vp && pa === o.vp ? 1 : 0, b_loc: o.vp && pb === o.vp ? 1 : 0,
      hon_is_a: o.ranked[0] === a ? 1 : 0, hon_single: single,
      ncat: String(o.n), klass, stage: STAGES.find((s) => gr.includes(s)) || "他",
      a_kyaku: A.kyaku || "-", b_kyaku: B.kyaku || "-", mk_a: cm[a] || "-", mk_b: cm[b] || "-", a_cls: A.cls || "-", b_cls: B.cls || "-",
      _a: a, _b: b,
    };
  }
  // 材料 → 見込み(0〜1)。印があれば印ありの式、無ければ印なしの式
  function prob(f) {
    if (!f) return null;
    const W = f._mk ? M.mk : M.nomk;
    let z = W.b;
    W.num.forEach((k, i) => { z += W.wn[i] * (num(f[k]) - W.mean[i]) / W.std[i]; });
    for (const c of Object.keys(W.cat)) { const w = W.cat[c][f[c]]; if (typeof w === "number") z += w; }
    return 1 / (1 + Math.exp(-z));
  }
  // 0 = しにくい / 1 = ふつう / 2 = しやすい
  const band = (p) => (typeof p !== "number" ? null : p < M.bands[0] ? 0 : p < M.bands[1] ? 1 : 2);
  // parseCard の選手(entries)から riders を作る(fetch.js・アプリ用)
  function ridersOf(entries) {
    const R = {};
    for (const e of entries || []) R[e.car] = { score: e.score, win: e.rate ? e.rate.win : null, niren: e.rate ? e.rate.niren : null, age: e.age, pref: e.pref, cls: e.grade,
      nige: e.k ? e.k.nige : null, makuri: e.k ? e.k.makuri : null, sashi: e.k ? e.k.sashi : null, mark: e.k ? e.k.mark : null, kyaku: e.kyaku, S: e.S, B: e.B };
    return R;
  }
  const api = { M, NAME, features, prob, band, reason, ridersOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KESSOKU = api;
})(typeof window !== "undefined" ? window : this);
