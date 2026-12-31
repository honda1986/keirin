// ============================================================
// tenkai.js — 展開から着順を予想する(hikitsugi §4-24)
//
//   ① 前受け(スタートを取るライン)  モデル A
//   ② 主導権(最終バックを先頭で通るライン)| 前受け  モデル B   … 前受けのラインが取れば「突っ張り」
//   ③ 1着 | 前受け・主導権  モデル W                       … ①②の全部の筋書きを確率で重ねて 1着率
//   ④ 2着 | 1着  モデル S2 / 3着 | 1・2着  モデル S3        … 1着→2着→3着 の順に予想(3連単の確率)
//   ⑥ ラインで前について行けない(離れる)確率  モデル D        … 表示だけ(予想に足しても当たりは変わらなかった)
//   given(race, 前受け, 主導権): 展開を選んで(決め打ちして)③④を出し直す(アプリの「展開を選んでシミュレーション」・2026-12-10〜)
//
// ★学習・木は analysis/tenkai(Python・sklearn の HistGradientBoosting)。木は tenkai-model.json。
//   特徴の作り方は analysis/tenkai/tkcore.py と同じ。node tenkaicheck.js で Python と突き合わせる
// ★2022〜2026年9月(約11万レース)で学習。2022〜24年で作って2025〜26年で試すと
//   評価値の順: 1着41.6% 3連単4.4% 3連複14.4% → この予想: 1着44% 3連単11.8% 3連複25.6%
//   (倍率と組み合わせても儲けは増えなかったので、買い方(🔥・モデルD)には使わない。予想印と展開の説明に使う)
//
// 入力 race = { n, bank, klass, seri:[[前,後],…], lines:[[車番,…],…](並び予想の順・前から),
//               R:{ 車番: [脚質, 逃, 捲, 差, マ, S, B, 競走得点, 評価順位, 3連対率, 年齢] } }
// ============================================================
(function (root) {
  "use strict";
  let MODEL = null;
  function load(json) { MODEL = json; return api; }

  function style(nige, maku) { const J = nige + maku; return J <= 2 ? 3 : nige / J >= 0.6 ? 0 : nige / J <= 0.4 ? 2 : 1; }  // 0逃げ型 1両立 2捲り 3自力弱
  const STYLE_NAME = ["逃げ型", "両立型", "捲り型", "自力弱"];
  const KYAKU = { "逃": 0, "両": 1, "追": 2 };
  // 1着の選手が「主導権ライン(最終バック先頭のライン b)」から見てどこにいたか → 決まり手(逃げ・捲り・差し)の割合。
  //   2022〜2026年 109,531R の実際(hikitsugi §4-28)。bHead=主導権ラインの先頭 / bBan=番手 / bRest=3番手以降 / oHead=他のラインの先頭 / oFol=他のラインの番手以降 / tanki=単騎
  //   これを筋書き(s,b)ごとの1着の確率に掛けて足すと、レースの決まり手の確率になる(2025〜26年で試すと 予想25〜35%→実際27% など確率どおり)
  const KIMARI = { bHead: [0.800, 0.199, 0.001], bBan: [0.001, 0.042, 0.957], bRest: [0.001, 0.037, 0.963],
    oHead: [0.007, 0.707, 0.287], oFol: [0.000, 0.102, 0.898], tanki: [0.156, 0.510, 0.335] };   // [逃, 捲, 差]
  const posClass = (r, b) => (r.role === 3 ? "tanki" : r.li === b ? (r.k === 0 ? "bHead" : r.k === 1 ? "bBan" : "bRest") : (r.k === 0 ? "oHead" : "oFol"));
  // 決まり手(逃げ・捲り・差し)の確率: 筋書きごとに 1着の位置 → 決まり手 の割合を掛けて足す
  function kimariOf(sc, riders) {
    const km = [0, 0, 0];
    for (const x of sc) for (const r of riders) { const q = KIMARI[posClass(r, x.b)], w = x.p * (x.win[r.car] || 0); km[0] += w * q[0]; km[1] += w * q[1]; km[2] += w * q[2]; }
    const kt = km[0] + km[1] + km[2] || 1;
    return { nige: km[0] / kt, makuri: km[1] / kt, sashi: km[2] / kt };
  }

  // 木の計算(sklearn の HistGradientBoosting と同じ: x <= しきい値 なら左、欠けていれば missing_go_to_left)
  function prob(md, x) {
    let s = md.base;
    for (const t of md.trees) {
      let n = 0;
      while (t.f[n] >= 0) {
        const v = x[t.f[n]];
        n = (v == null || Number.isNaN(v)) ? (t.m[n] ? t.l[n] : t.r[n]) : (v <= t.t[n] ? t.l[n] : t.r[n]);
      }
      s += t.v[n];
    }
    return 1 / (1 + Math.exp(-s));
  }
  const vec = (md, o) => md.feats.map((k) => o[k]);
  const P = (name, o) => prob(MODEL.models[name], vec(MODEL.models[name], o));

  // 特徴(tkcore.py / tk_model.py と同じ)
  function features(race) {
    const L = race.lines, R = race.R, nl = L.length;
    const cars = Object.keys(R).map(Number);
    const sc = cars.map((c) => +R[c][7] || 0), m = sc.reduce((a, b) => a + b, 0) / sc.length;
    const sd = Math.sqrt(sc.reduce((a, b) => a + (b - m) * (b - m), 0) / sc.length) || 1;
    const z = (c) => ((+R[c][7] || 0) - m) / sd;
    const big = L.map((x, i) => (x.length >= 2 ? i : -1)).filter((i) => i >= 0);
    const rear = big.length ? Math.max(...big) : nl - 1;
    const base = { n: race.n, nl, ntank: L.filter((x) => x.length === 1).length, bank: race.bank || 400, ks: race.klass === "s" ? 1 : 0, seri: (race.seri || []).length > 0 ? 1 : 0 };
    const lines = L.map((x, i) => {
      const h = R[x[0]], s2 = x.length > 1 ? R[x[1]] : null;
      const zs = x.slice(0, 3).map(z);
      return Object.assign({}, base, {
        pos: i, first: i === 0 ? 1 : 0, rear: i === rear ? 1 : 0, size: x.length, style: style(h[1], h[2]),
        h_nige: h[1], h_maku: h[2], h_S: h[5], h_B: h[6], h_z: z(x[0]), h_rank: h[8], h_kn: h[0] === "逃" ? 1 : 0,
        s_oik: s2 && s2[0] === "追" ? 1 : 0, s_mark: s2 ? s2[4] : 0, s_z: s2 ? z(x[1]) : 0,
        l_best: Math.min(...x.map((c) => R[c][8])), l_z: zs.reduce((a, b) => a + b, 0) / zs.length,
      });
    });
    const riders = [];
    L.forEach((x, i) => x.forEach((c, k) => {
      const q = R[c];
      riders.push(Object.assign({}, base, {
        car: c, li: i, k, role: x.length === 1 ? 3 : Math.min(k, 2), lsize: x.length, lpos: i, lrear: i === rear ? 1 : 0,
        kyaku: KYAKU[q[0]] != null ? KYAKU[q[0]] : 1, nige: q[1], maku: q[2], sashi: q[3], mark: q[4], S: q[5], B: q[6],
        z: z(c), rank: q[8], san: q[9] || 0, age: q[10], lh_style: lines[i].style, lh_z: lines[i].h_z,
      }));
    }));
    return { lines, riders };
  }

  // ⑥ ラインで前の選手について行けない(離れる)確率。番手・3番手…ごと(先頭・単騎は無し)。モデル D
  //   勝敗因が全員に付いているレース(2022〜2026年・約17万人)の「離れ」「千切れ」「続けず」「追えず」「連結外す」で学習。平均 8.4%
  //   (前の選手が離れた「前が離れて」・自分が千切った「捲り千切る」などは数えない)
  function detach(race) {
    if (!MODEL || !MODEL.models.D) return {};
    const L = race.lines, R = race.R, out = {};
    const cars = Object.keys(R).map(Number);
    const sc = cars.map((c) => +R[c][7] || 0), m = sc.reduce((a, b) => a + b, 0) / sc.length;
    const sd = Math.sqrt(sc.reduce((a, b) => a + (b - m) * (b - m), 0) / sc.length) || 1;
    const z = (c) => ((+R[c][7] || 0) - m) / sd;
    const ky = (q) => (KYAKU[q[0]] != null ? KYAKU[q[0]] : 1);
    L.forEach((x, i) => {
      if (x.length < 2) return;
      const h = R[x[0]];
      for (let k = 1; k < x.length; k++) {
        const f = x[k], fr = x[k - 1], q = R[f], p = R[fr];
        out[f] = P("D", { k, size: x.length, pos: i, nl: L.length, n: race.n, bank: race.bank || 400, ks: race.klass === "s" ? 1 : 0,
          f_kyaku: ky(q), f_mark: q[4], f_sashi: q[3], f_nige: q[1], f_maku: q[2], f_S: q[5], f_B: q[6], f_z: z(f), f_rank: q[8], f_san: q[9] || 0, f_age: q[10],
          p_kyaku: ky(p), p_nige: p[1], p_maku: p[2], p_B: p[6], p_z: z(fr), p_age: p[10], p_style: style(p[1], p[2]),
          h_style: style(h[1], h[2]), h_nige: h[1], h_maku: h[2], h_B: h[6], h_z: z(x[0]), h_age: h[10], dz: z(f) - z(fr), dage: q[10] - p[10] });
      }
    });
    return out;
  }

  // ① 前受け・② 主導権|前受け
  function startLead(lines) {
    const nl = lines.length;
    let pS = lines.map((o) => P("A", o)); const sS = pS.reduce((a, b) => a + b, 0); pS = pS.map((v) => v / sS);
    const pB = [];   // pB[s][b]
    for (let s = 0; s < nl; s++) {
      const S = lines[s];
      let row = lines.map((o) => P("B", Object.assign({}, o, { isS: o.pos === S.pos ? 1 : 0, rel: o.pos - S.pos, S_size: S.size, S_style: S.style, S_hB: S.h_B, S_hnige: S.h_nige, S_hz: S.h_z, S_pos: S.pos })));
      const t = row.reduce((a, b) => a + b, 0); pB.push(row.map((v) => v / t));
    }
    const lead = lines.map((_, b) => pS.reduce((a, ps, s) => a + ps * pB[s][b], 0));   // 主導権を取る確率(全部の筋書き)
    return { pS, pB, lead };
  }
  // ③ 筋書き(s = 前受け, b = 主導権)ごとの 1着 → 確率 x.p で重ねる(x.p は合計1にしてから渡す)
  function winMix(lines, riders, sc) {
    const pw = {}; riders.forEach((r) => { pw[r.car] = 0; });
    for (const x of sc) {
      const B = lines[x.b], S = lines[x.s];
      const w = riders.map((r) => P("W", Object.assign({}, r, { inS: r.li === x.s ? 1 : 0, inB: r.li === x.b ? 1 : 0, tsup: x.s === x.b ? 1 : 0, relB: r.lpos - B.pos,
        B_size: B.size, B_style: B.style, B_hz: B.h_z, S_size: S.size, S_style: S.style })));
      const t = w.reduce((a, b) => a + b, 0);
      x.win = {}; riders.forEach((r, i) => { x.win[r.car] = w[i] / t; pw[r.car] += x.p * w[i] / t; });
    }
    sc.sort((a, b) => b.p - a.p);
    return pw;
  }
  // ④ 2着 | 1着、3着 | 1・2着 → 3連単・3連複・着順ごとの確率
  function orders(riders, pw) {
    const rel1 = (j, i, sfx) => ({ ["role" + sfx]: i.role, ["lsize" + sfx]: i.lsize, ["z" + sfx]: i.z, ["kyaku" + sfx]: i.kyaku,
      ["same" + sfx]: j.li === i.li ? 1 : 0, ["behind" + sfx]: j.li === i.li && j.k === i.k + 1 ? 1 : 0, ["ahead" + sfx]: j.li === i.li && j.k === i.k - 1 ? 1 : 0, ["dz" + sfx]: j.z - i.z });
    const tri = [];
    for (const i of riders) {
      const js = riders.filter((r) => r !== i);
      let p2 = js.map((j) => P("S2", Object.assign({}, j, rel1(j, i, "_1"), { maku_1: i.maku, nige_1: i.nige })));
      const t2 = p2.reduce((a, b) => a + b, 0); p2 = p2.map((v) => v / t2);
      js.forEach((j, jj) => {
        const ks = js.filter((r) => r !== j);
        let p3 = ks.map((k) => P("S3", Object.assign({}, k, rel1(k, i, "_1"), { maku_1: i.maku, nige_1: i.nige }, rel1(k, j, "_2"), { same12: i.li === j.li ? 1 : 0 })));
        const t3 = p3.reduce((a, b) => a + b, 0);
        ks.forEach((k, kk) => tri.push([i.car, j.car, k.car, pw[i.car] * p2[jj] * p3[kk] / t3]));
      });
    }
    tri.sort((a, b) => b[3] - a[3]);
    const fukuM = {}; for (const [a, b, c, p] of tri) { const key = [a, b, c].sort((x, y) => x - y).join("="); fukuM[key] = (fukuM[key] || 0) + p; }
    const fuku = Object.entries(fukuM).sort((a, b) => b[1] - a[1]);
    const place = {}; riders.forEach((r) => { place[r.car] = [0, 0, 0]; });
    for (const [a, b, c, p] of tri) { place[a][0] += p; place[b][1] += p; place[c][2] += p; }
    return { tri, fuku, place };
  }

  function predict(race) {
    if (!MODEL) throw new Error("tenkai-model.json が読み込まれていません");
    const { lines, riders } = features(race);
    const nl = lines.length, prune = MODEL.prune || 0.003;
    const { pS, pB, lead } = startLead(lines);
    let sc = [];
    for (let s = 0; s < nl; s++) for (let b = 0; b < nl; b++) { const p = pS[s] * pB[s][b]; if (p >= prune) sc.push({ s, b, p }); }
    const tot = sc.reduce((a, x) => a + x.p, 0); sc.forEach((x) => { x.p /= tot; });
    const pw = winMix(lines, riders, sc);
    const kimari = kimariOf(sc, riders);
    const { tri, fuku, place } = orders(riders, pw);
    const det = detach(race);
    // ラインの上から3人が切れずに続く確率(番手・3番手が離れない)
    const keep3 = race.lines.map((x) => x.slice(1, 3).reduce((a, c) => a * (1 - (det[c] || 0)), 1));
    return { det, keep3, lines: race.lines, lineInfo: lines.map((o) => ({ size: o.size, style: STYLE_NAME[o.style] })), pS, pB, lead, scenarios: sc, pw, place, tri, fuku, kimari,
      riders: riders.map((r) => ({ car: r.car, li: r.li, k: r.k, role: r.role })) };
  }

  // 展開を選んだシミュレーション(2026-12-10〜・hikitsugi §4-78): 前受け sSel・主導権 bSel(ラインの番号。null = おまかせ)を決め打ちしたときの着順。
  //   その展開の筋書きだけで 1着を重ね(③)、2着・3着は 1着からのモデル(④)。pSel = モデルが見るその展開の見込み(選ばなければ1)
  //   両方 null なら predict と同じ(小さい筋書きを捨てるところまで同じ)。選んだときは見込みが小さい筋書きも捨てない
  function given(race, sSel, bSel) {
    if (!MODEL) throw new Error("tenkai-model.json が読み込まれていません");
    const { lines, riders } = features(race);
    const nl = lines.length, prune = MODEL.prune || 0.003, any = sSel == null && bSel == null;
    const { pS, pB, lead } = startLead(lines);
    let sc = [];
    for (let s = 0; s < nl; s++) for (let b = 0; b < nl; b++) {
      if ((sSel != null && s !== sSel) || (bSel != null && b !== bSel)) continue;
      const p = pS[s] * pB[s][b]; if (!any || p >= prune) sc.push({ s, b, p });
    }
    const pSel = any ? 1 : sc.reduce((a, x) => a + x.p, 0);
    const tot = sc.reduce((a, x) => a + x.p, 0); if (!(tot > 0)) return null;
    sc.forEach((x) => { x.p /= tot; });
    const pw = winMix(lines, riders, sc);
    const { tri, fuku, place } = orders(riders, pw);
    return { pSel, pS, pB, lead, lines: race.lines, scenarios: sc, pw, tri, fuku, place, kimari: kimariOf(sc, riders),
      riders: riders.map((r) => ({ car: r.car, li: r.li, k: r.k, role: r.role })) };
  }

  // オッズ(3連複の倍率)を 1着・2着・3着の段ごとに足す(hikitsugi §4-29・§4-30)。q = 3連複の倍率から見た3人の確率(1/倍率を全組で割り戻す)
  //   1着: P1(a) ∝ 1着率^0.7 × M1(a)^1.0         M1 = a を含む組の q の和(市場で a が3着以内に来る確率)
  //   2着: P2(b|a) ∝ 2着率^0.7 × M2(a,b)^0.6     M2 = a・b を含む組の q の和
  //   3着: P3(c|a,b) ∝ 3着率^0.5 × q(a,b,c)^0.5
  //   重みは 2022-24 で作った展開・2025年の対数確率で決めた。2026年で試すと(展開だけ → 3連単にまとめて混ぜる(§4-29) → 段ごと):
  //   ◎1着 45.4 → 46.5 → 47.0%・○2着 29.6 → 30.3 → 30.4%・▲3着 25.7 → 26.7 → 26.6%・3連単 11.9 → 12.4 → 12.4%・3連複 25.0 → 26.8 → 26.9%・対数確率 −4.201 → −4.139 → −4.106
  //   odds = 3連複の倍率(1=2=3, 1=2=4, … の順。odds-live の latest.json の o と同じ)、n = 車立て。使えなければ null
  //   1着が変わるので、筋書き(④)・主導権ラインからの1着(⑤)・決まり手(⑥)も 1着の確率の比で掛け直す(①〜③の前受け・主導権はそのまま)
  const ODDS_MIX = { w1: [0.7, 1.0], w2: [0.7, 0.6], w3: [0.5, 0.5] };
  const lg = (v) => Math.log(Math.max(v, 1e-12));
  function withOdds(res, odds, n) {
    if (!res || !Array.isArray(odds) || !(n >= 3)) return null;
    const idx = {}; let i = 0;
    for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) for (let c = b + 1; c <= n; c++) idx[a + "=" + b + "=" + c] = i++;
    if (odds.length !== i) return null;
    const qv = odds.map((v) => (typeof v === "number" && v > 0 && v < 9999 ? 1 / v : 0));
    const qs = qv.reduce((x, y) => x + y, 0); if (!qs) return null;
    const qOf = (a, b, c) => { const j = idx[[a, b, c].sort((x, y) => x - y).join("=")]; return j == null ? null : qv[j] / qs; };
    if (res.tri.some(([a, b, c]) => qOf(a, b, c) == null)) return null;
    // 展開の段ごとの確率を 3連単の確率から戻す: 1着率 W(a)・2着率 P2(b|a)・3着率 P3(c|a,b)
    const W = {}, W2 = {}, M1 = {}, M2 = {};
    for (const [a, b, c, p] of res.tri) {
      const q = qOf(a, b, c);
      W[a] = (W[a] || 0) + p; W2[a + "-" + b] = (W2[a + "-" + b] || 0) + p;
      M1[a] = (M1[a] || 0) + q; M2[a + "-" + b] = (M2[a + "-" + b] || 0) + q;
    }
    const cars = Object.keys(W).map(Number);
    let t1 = 0; const P1 = {};
    for (const a of cars) { P1[a] = Math.exp(ODDS_MIX.w1[0] * lg(W[a]) + ODDS_MIX.w1[1] * lg(M1[a])); t1 += P1[a]; }
    cars.forEach((a) => { P1[a] /= t1; });
    const P2 = {}, t2 = {};
    for (const key of Object.keys(W2)) { const a = +key.split("-")[0]; const v = Math.exp(ODDS_MIX.w2[0] * lg(W2[key] / W[a]) + ODDS_MIX.w2[1] * lg(M2[key])); P2[key] = v; t2[a] = (t2[a] || 0) + v; }
    const v3 = res.tri.map(([a, b, c, p]) => Math.exp(ODDS_MIX.w3[0] * lg(p / W2[a + "-" + b]) + ODDS_MIX.w3[1] * lg(qOf(a, b, c))));
    const t3 = {}; res.tri.forEach(([a, b], j) => { t3[a + "-" + b] = (t3[a + "-" + b] || 0) + v3[j]; });
    const tri = res.tri.map(([a, b, c], j) => [a, b, c, P1[a] * (P2[a + "-" + b] / t2[a]) * (v3[j] / t3[a + "-" + b])]);
    tri.sort((x, y) => y[3] - x[3]);
    const fukuM = {}; for (const [a, b, c, p] of tri) { const key = [a, b, c].sort((x, y) => x - y).join("="); fukuM[key] = (fukuM[key] || 0) + p; }
    const place = {}; Object.keys(res.place).forEach((car) => { place[car] = [0, 0, 0]; });
    for (const [a, b, c, p] of tri) { place[a][0] += p; place[b][1] += p; place[c][2] += p; }
    // 筋書き: (筋書き, 1着) の確率に 1着の確率の比 P1/W を掛けて割り戻す → 1着の合計は P1 と同じ
    let ts = 0;
    const scenarios = res.scenarios.map((x) => {
      const win = {}; let p = 0;
      for (const car of Object.keys(x.win)) { const w = x.p * x.win[car] * (W[car] ? P1[car] / W[car] : 0); win[car] = w; p += w; }
      for (const car of Object.keys(win)) win[car] = p ? win[car] / p : 0;
      ts += p; return Object.assign({}, x, { p, win });
    });
    scenarios.forEach((x) => { x.p /= ts || 1; }); scenarios.sort((x, y) => y.p - x.p);
    return Object.assign({}, res, { tri, fuku: Object.entries(fukuM).sort((x, y) => y[1] - x[1]), place, pw: P1, scenarios,
      kimari: res.riders ? kimariOf(scenarios, res.riders) : res.kimari, oddsMixed: true });
  }

  // 表示の%を実際の当たり方に合わせる(2026-12-30〜・hikitsugi §4-85)。★アプリの表示だけ。予想の順番・記録(d3t.js の o3)・買い方には使わない
  //   学習に使っていない 2026-10-01〜12-29 の 6,418R で、3連単の1番手は15%未満なら確率どおり、15%以上は控えめだった(30%以上は 予想33% → 実際58%)。1着・3連複・3着以内も堅いレースほど控えめ
  //   x = 1番手の3連単の確率 → y = 直した後(あいだはロジットの上げ幅を直線でつなぐ。x の最後より上は同じ上げ幅)。1か月ずつ除いて決めても 20%→22〜25・27%→30〜33・33%→59〜64
  //   レースの中は全部の3連単を p^T して割り戻し(T は1番手が y になる値)、3連複・着順・筋書きの1着・決まり手はそこから出し直す(足し算が合う)
  //   ★model = この曲線を決めた展開モデルの版。モデルを作り直したら曲線も決め直す(版が違えば何もしない)
  const CALIB = { model: "T-2026-10b", x: [0.15, 0.20, 0.27, 0.33], y: [0.15, 0.23, 0.31, 0.60] };
  const logit = (p) => Math.log(p / (1 - p));
  function calibTop(p) {
    const { x, y } = CALIB, n = x.length; if (!(p > x[0]) || p >= 1) return p;
    let i = 1; while (i < n - 1 && p > x[i]) i++;
    const d = (j) => logit(y[j]) - logit(x[j]), f = Math.min(1, (logit(p) - logit(x[i - 1])) / (logit(x[i]) - logit(x[i - 1])));
    return 1 / (1 + Math.exp(-(logit(p) + d(i - 1) + (d(i) - d(i - 1)) * f)));
  }
  function calib(res) {
    if (!res || !Array.isArray(res.tri) || !res.tri.length || !MODEL || MODEL.version !== CALIB.model) return res;
    const p0 = res.tri[0][3], goal = calibTop(p0); if (!(goal > p0 + 1e-9)) return res;
    const rel = res.tri.map((t) => Math.log(Math.max(t[3], 1e-12) / p0)), z = (T) => rel.reduce((a, v) => a + Math.exp(T * v), 0);
    let lo = 1, hi = 12; for (let i = 0; i < 50; i++) { const T = (lo + hi) / 2; if (1 / z(T) < goal) lo = T; else hi = T; }
    const T = (lo + hi) / 2, zt = z(T), tri = res.tri.map((t, i) => [t[0], t[1], t[2], Math.exp(T * rel[i]) / zt]);
    const fk = {}, place = {}, pw = {}; for (const c of Object.keys(res.place)) { place[c] = [0, 0, 0]; pw[c] = 0; }
    for (const [a, b, c, p] of tri) { const k = [a, b, c].sort((u, v) => u - v).join("="); fk[k] = (fk[k] || 0) + p; place[a][0] += p; place[b][1] += p; place[c][2] += p; pw[a] += p; }
    // 3連複の順番は元のまま(ほぼ同じ確率の2組が逆になるときは、上の組の%にそろえる)
    let up = 1; const fuku = res.fuku.map(([k]) => { up = Math.min(up, fk[k] || 0); return [k, up]; });
    // 筋書き: 筋書きの確率はそのまま(①〜③と同じ)、筋書きごとの1着だけを直して、重ねた合計を新しい1着の確率に合わせる
    const scenarios = res.scenarios.map((x) => Object.assign({}, x, { win: Object.assign({}, x.win) })), ps = scenarios.reduce((a, x) => a + x.p, 0) || 1;
    for (let it = 0; it < 60; it++) {
      const m = {}; for (const x of scenarios) for (const c of Object.keys(x.win)) m[c] = (m[c] || 0) + x.p / ps * x.win[c];
      let worst = 0; for (const c of Object.keys(m)) worst = Math.max(worst, Math.abs(m[c] - (pw[c] || 0))); if (worst < 1e-7) break;
      for (const x of scenarios) { let s = 0; for (const c of Object.keys(x.win)) s += x.win[c] *= m[c] ? (pw[c] || 0) / m[c] : 0; if (s) for (const c of Object.keys(x.win)) x.win[c] /= s; }
    }
    return Object.assign({}, res, { tri, fuku, place, pw, scenarios, kimari: res.riders ? kimariOf(scenarios, res.riders) : res.kimari,
      markCars: marks(res).map((m) => m.car), calibrated: true, calibT: T });
  }

  // 番手に差される確率(ゴールで番手が先頭より先。2026-12-31〜・hikitsugi §4-86)。★アプリの表示だけ。予想の順番・記録・買い方には使わない
  //   3連単の確率(展開だけ・calib 済み)から「2人のどちらかが3着以内に来たとき、番手が先」の割合 q を出し、実際の着順に合わせて直す(logit y = a + b × logit q)
  //     all = 展開おまかせ / led = そのラインが主導権を取った展開(given)で、先頭が逃げたとき
  //   2026-10-01〜12-15 の 5,045R・12,717本(全員の着順が分かるレース)で決めた。1か月ずつ除いて決めても 予想25→実際25・45→46・65→65・84→85%。どちらが先かの正解率は65%(先頭が逃げたとき68%)
  //   先頭がバテて下がったときも「番手が先」に入る。競りのライン(先頭か番手に競り)は計算しない(seri: true だけ返す)。ガールズ・単騎は無し
  //   ★model = 決めた展開モデルの版。モデルを作り直したら決め直す(版が違えば何も出さない)
  const PASS = { model: "T-2026-10b", all: [0.338, 0.951], led: [0.432, 1.104] };
  function passRaw(tri, a, b) {
    let r1 = 0, r0 = 0;
    for (const [x, y, z, p] of tri) { const o = [x, y, z], i = o.indexOf(a), j = o.indexOf(b); if (j >= 0 && (i < 0 || j < i)) r1 += p; else if (i >= 0) r0 += p; }
    return r1 + r0 > 0 ? r1 / (r1 + r0) : null;
  }
  const passFix = (k, q) => (q == null ? null : 1 / (1 + Math.exp(-(PASS[k][0] + PASS[k][1] * logit(Math.min(0.99, Math.max(0.01, q)))))));
  function pass(race, res) {
    if (!MODEL || MODEL.version !== PASS.model || race.klass === "girls") return [];
    const base = calib(res && !res.oddsMixed && !res.calibrated ? res : predict(race)), seri = race.seri || [], out = [];
    race.lines.forEach((l, i) => {
      if (l.length < 2) return;
      const [a, b] = l, o = { li: i, head: a, second: b };
      if (seri.some((q) => q.includes(a) || q.includes(b))) { out.push(Object.assign(o, { seri: true, all: null, led: null })); return; }
      const g = calib(given(race, null, i));
      out.push(Object.assign(o, { all: passFix("all", passRaw(base.tri, a, b)), led: g ? passFix("led", passRaw(g.tri, a, b)) : null }));
    });
    return out;
  }

  // 予想印: 3連単の1番手の 1着-2着-3着 に ◎○▲、残りは3着以内の確率の順に △ ×(%を直した結果 calib は、直す前の印のまま)
  function marks(res) {
    const [a, b, c] = res.tri[0];
    const in3 = (car) => res.place[car][0] + res.place[car][1] + res.place[car][2];
    if (res.markCars) return res.markCars.map((car, i) => ({ mark: "◎○▲△×"[i], car, win: res.place[car][0], top3: in3(car) }));
    const rest = Object.keys(res.place).map(Number).filter((x) => x !== a && x !== b && x !== c).sort((x, y) => in3(y) - in3(x));
    return [["◎", a], ["○", b], ["▲", c], ["△", rest[0]], ["×", rest[1]]].filter((x) => x[1] != null).map(([m, car]) => ({ mark: m, car, win: res.place[car][0], top3: in3(car) }));
  }

  const api = { load, predict, given, detach, marks, withOdds, calib, calibTop, CALIB, pass, passRaw, PASS, ODDS_MIX, features, style, STYLE_NAME, get model() { return MODEL; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TENKAI = api;
})(typeof self !== "undefined" ? self : this);
