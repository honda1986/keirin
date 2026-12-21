// ============================================================
// d3t.js — Ⓓ(モデルD)の3人を「いちばんありそうな順番」の三連単1点で買ったつもりの記録(★買わない・記録だけ。2026-12-22〜・hikitsugi §4-82)
//   fetch.js : 出走表を取ったときに、3人の組ごとの1番手の順番を展開予想(tenkai.js・倍率は使わない)から出して races.json の o3 に書く
//   results.js: 夜の集計で、Ⓓが選んだ組に当てはめて daily.json の d の行の 12番目(買い目)・13番目(払戻)に書く
//   index.html: 成績タブの「Ⓓ モデルD」に参考として出す(合計・収支には入れない)
//
//   o3 = 3連複の組の並び(1=2=3, 1=2=4, … evd.js の trioCombos と同じ)で1文字ずつ。文字は小さい車番から並べた3人 x<y<z の順番の番号
//        0 = x-y-z / 1 = x-z-y / 2 = y-x-z / 3 = y-z-x / 4 = z-x-y / 5 = z-y-x。7車なら35文字・9車なら84文字
// ============================================================
(function (root) {
  "use strict";
  const PERM = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  function combos(n) { const o = []; for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) for (let c = b + 1; c <= n; c++) o.push([a, b, c]); return o; }
  // tri = tenkai.js の predict の三連単 [[1着, 2着, 3着, 確率], …](全組)。車番が 1〜n そろっていて、どの組にも確率があるときだけ。だめなら null
  function encode(tri, n) {
    if (!Array.isArray(tri) || !(n >= 3 && n <= 9)) return null;
    const p = {}; for (const [a, b, c, v] of tri) p[a + "-" + b + "-" + c] = v;
    let s = "";
    for (const t of combos(n)) {
      let bi = -1, bv = 0;
      PERM.forEach((q, i) => { const v = p[q.map((k) => t[k]).join("-")]; if (v > bv) { bv = v; bi = i; } });
      if (bi < 0) return null;
      s += bi;
    }
    return s;
  }
  // 3連複の組 "1=3=5" → その3人の1番手の順番 "3-1-5"。記録が無い・形が合わないときは null
  function ticket(o3, trio, n) {
    if (typeof o3 !== "string" || typeof trio !== "string") return null;
    const cs = combos(n); if (cs.length !== o3.length) return null;
    const i = cs.findIndex((c) => c.join("=") === trio), q = i >= 0 ? PERM[+o3[i]] : null;
    return q ? q.map((k) => cs[i][k]).join("-") : null;
  }
  const api = { encode, ticket, combos };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.D3T = api;
})(typeof window !== "undefined" ? window : this);
