// ============================================================
// GambooBETの払戻金一覧(日別1ページ)から全レース結果を取得し、
// 予想との答え合わせを history.json / stats.json に蓄積する
// 使い方: node results.js
// ============================================================
const fs = require("fs");
const path = require("path");
const { f3PlanFrom } = require("./engine.js");

const UA = "keirin-local-app (personal use)";
const FETCH_TIMEOUT = 15000;

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ja" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status + " " + url);
    return await res.text();
  } finally { clearTimeout(t); }
}

const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const sameDigits = (a, b) => a.split("").sort().join("") === b.split("").sort().join("");

// 払戻一覧HTML → { "場名_nR": {first,second,third,p3pay,p2pay} }
// 実構造(kdreams harailist): 賭式ごとにテーブルがあり、各行は
//   <td class="race">1R</td>
//   <td class="order"><p class="num"><span class="n1">1</span><span class="symbol">-</span><span class="n3">3</span>...</p></td>
//   <td class="refund">12,130</td>
// span.nX の X が車番。span数=3なら3連単、=2なら2車単。ページ上部が3連単→順に2車単…と並ぶ。
// レースキーは直近の「○○競輪」見出し。同一キーに3連単(p3pay)と2車単(p2pay)をマージする。
function parseHaraiList(html) {
  const out = {};
  // 【方針】① まず「○○競輪」でブロック分割 → ② 各ブロック内で行の開始位置を全部拾い、
  //   ③ 行ごとに独立した区間として読む。
  //   1つの正規表現で通し読みすると、配当が空の行(未発売等)で次の配当まで走ってしまい、
  //   飛び越えた行がまるごと失われる(3連単が23レース欠ける等の原因)。
  const parts = html.split(/([぀-ヿ一-龥]{2,5})競輪/);
  for (let i = 1; i < parts.length; i += 2) {
    const venue = parts[i];
    const block = parts[i + 1] || "";
    // 行の開始位置(レース番号セル)を全部列挙
    const heads = [];
    const raceRe = /class="race"[^>]*>\s*(\d{1,2})R/g;
    let hm;
    while ((hm = raceRe.exec(block))) heads.push({ pos: hm.index, rno: hm[1] });
    for (let k = 0; k < heads.length; k++) {
      // 次の行の開始までを1行分として切り出す(最後の行は1500字まで)
      const segEnd = k + 1 < heads.length ? heads[k + 1].pos : Math.min(block.length, heads[k].pos + 1500);
      const seg = block.slice(heads[k].pos, segEnd);
      // 配当セルはタグごと取り出し、タグを剥がしてから数字を拾う。
      // 高額配当は <span class="attention">58,560</span> のようにタグで囲まれるため、
      // 「> の直後が数字」を前提にすると、高配当の行だけ選択的に取りこぼす。
      // これが3連単の取得率が6割だった原因(2車単も100倍超だとレースごと欠落していた)。
      const payM = seg.match(/class="refund"[^>]*>([\s\S]*?)<\/td>/);
      if (!payM) continue;
      const payNum = payM[1].replace(/<[^>]*>/g, " ").match(/([\d,]+)/);
      if (!payNum) continue;                     // 配当なし(未発売・未確定)はスキップ
      const ordM = seg.match(/class="order"([\s\S]*?)<\/td>/);
      if (!ordM) continue;
      const chunk = ordM[1];
      const pay = +payNum[1].replace(/,/g, "");
      const cars = [...chunk.matchAll(/class="n(\d)"[^>]*>\s*(\d)\s*</g)].map((x) => +x[2]);
      if (!cars.length || !pay) continue;
      // 賭式は区切り文字で判別: "-"=順序あり(3連単/2車単) / "="=順序なし(複式)は無視。
      // 複式は着順ではなく番号順に並ぶため、取り込むと着順データまで壊れる。
      const syms = [...chunk.matchAll(/class="symbol"[^>]*>([\s\S]{0,8}?)<\//g)].map((x) => x[1]);
      // 記号の個数が「車数 - 1」と合わない行は判別不能なので捨てる。
      // これが無いと syms が空のとき素通りし、複式が単式として取り込まれる(着順が番号順に化ける)。
      if (syms.length !== cars.length - 1) continue;
      if (syms.some((s) => s.includes("=") || s.includes("＝"))) continue;
      const key = venue + "_" + heads[k].rno + "R";
      const o = (out[key] = out[key] || {});
      if (cars.length === 3 && o.first == null) {
        o.first = cars[0]; o.second = cars[1]; o.third = cars[2]; o.p3pay = pay;
      } else if (cars.length === 2 && o.p2pay == null) {
        o.p2pay = pay; o.p2first = cars[0]; o.p2second = cars[1];
      }
    }
  }
  return out;
}
function toMd(html) { return html; } // 生HTMLをそのまま parseHaraiList に渡す(互換のため関数は残す)

// レース日を "YYYY-MM-DD" で返す。取れなければ null。
// 2026-08-28の楽天Kドリームス移行で races.json の url から rdt= が消えた。
// url だけを見ていたため 8/26〜9/21 のあいだ baseDates が空になり、
// 払戻一覧を1ページも取りに行かず history.json に1件も追加されていなかった。
// ★kdreamsの16桁IDに入っている日付は「開催初日」なので使ってはいけない。
//   例: 広島 6220260920020001 は 2026-09-21 のレース(IDは 20260920)。
//   races.json の date("2026年09月21日") を正とする。
const raceDate = (x) => {
  const m = String(x.url || "").match(/rdt=(\d{4}-\d{2}-\d{2})/);      // Gamboo時代のraces.json
  if (m) return m[1];
  const j = String(x.date || "").match(/(\d{4})年(\d{1,2})月(\d{1,2})日/); // kdreams
  if (j) return j[1] + "-" + j[2].padStart(2, "0") + "-" + j[3].padStart(2, "0");
  const i = String(x.date || "").match(/^\d{4}-\d{2}-\d{2}$/);          // 念のため
  if (i) return i[0];
  return null;
};

const sujiHit = (lines, f, s) => (lines || []).some((l) => {
  for (let i = 0; i + 1 < l.length; i++) {
    if ((l[i] === f && l[i + 1] === s) || (l[i] === s && l[i + 1] === f)) return true;
  }
  return false;
});

// 払戻一覧の1レース分を使える形にそろえる。使えるなら true。
// 3連単が取れなくても、2車単の並びが「1着-2着」なので記録できる。
const normalizeResult = (r) => {
  if (r.first == null && r.p2first != null) { r.first = r.p2first; r.second = r.p2second; r.third = null; r.p3pay = null; }
  return r.first != null;   // false = 着順がまだ確定していない
};

// history.json の1エントリを作る。
// ★results.js と gitfill.js で必ず同じ形を書くため、ここに1箇所だけ置いて共有する。
//   2026-08-28の移行では同じロジックが複数ファイルに散っていたせいで
//   results.js だけが取り残された。同じ事故を繰り返さないこと。
function makeEntry(x, r, d8) {
  const { first: f, second: s, third: t, p3pay, p2pay, p3fpay } = r;
  return {
    id: d8 + "_" + x.key, date: d8, place: x.place, raceNo: x.raceNo, klass: x.klass, grade: x.grade || "",
    score: x.score, verdict: x.verdict, pattern: x.pattern,
    f, s, t, p3pay, p2pay: p2pay != null ? p2pay : null,
    // 3連複の配当。WINTICKET(2026-10-23〜)は結果と一緒に取れる。それより前は sanpuku.js が後から足していた
    ...(p3fpay != null && t != null && Array.isArray(r.f3) && r.f3.join("=") === [f, s, t].sort((a, b) => a - b).join("=") ? { p3fpay } : {}),
    suji: sujiHit(x.lines, f, s),
    honmeiWin: !!(x.marksCars && x.marksCars[0] === f),
    honmeiRen: !!(x.marksCars && (x.marksCars[0] === f || x.marksCars[0] === s)),
    n2cnt: (x.nishatan || []).length, n2hit: (x.nishatan || []).includes(f + "-" + s),
    n3cnt: (x.sanrentan || []).length, n3hit: (x.sanrentan || []).includes(f + "-" + s + "-" + t),
    ranks: x.marksCars || [], gap: x.gap != null ? x.gap : null,
    riders: x.riders || null, lines: x.lines || null,
    ss: x.ss ? 1 : undefined,
    seri: Array.isArray(x.seri) && x.seri.length ? x.seri : undefined,   // 競り(並び予想のカッコ)。2026-09-30 から          // S級S班がいる(🔥の判定で使う)。2026-09-28 より前の記録には無い
    front: Array.isArray(x.front) ? x.front : undefined,   // ラインごとの前受け確率(front.js)。2026-09-30 から
    ai: Array.isArray(x.ai) && x.ai.length === 4 ? x.ai : undefined,   // WINTICKET の AI予想の4車(Ⓐ・aifav.js)。2026-11-03 から(それより前は aifill.js が wtai から)
    cm: typeof x.cm === "string" && x.cm ? x.cm : undefined,   // 出走表の予想印 "◎3○5▲1…"(hotconf.js・🔥9車の朝の自信度)。2026-11-24 から
    o3: typeof x.o3 === "string" && x.o3 ? x.o3 : undefined,   // 3人の組ごとの、いちばんありそうな三連単の順番(d3t.js)。Ⓓの三連単1点の記録用。2026-12-22 から
    kp: typeof x.kp === "number" ? x.kp : undefined,   // 決着しやすさ(kessoku.js・本命ラインの先頭・番手で1・2着の見込み)。2026-12-09 から。Ⓐとの関係を後で確かめる(§4-76)
    // [🔥の買い目, 本命ラインが切れる確率, 先頭のB率1位](fetch.js の plan.brk / plan.b1)。🔥9車は17%未満なら見送り(hikitsugi §4-26)・
    // B率1位とそれ以外で金額を分けられる(§4-32)。確率は 2026-10-13・B率1位は 2026-10-14 から(無ければ null)
    brk: x.plan && x.plan.ticket && (typeof x.plan.brk === "number" || typeof x.plan.b1 === "boolean")
      ? [x.plan.ticket, typeof x.plan.brk === "number" ? x.plan.brk : null, typeof x.plan.b1 === "boolean" ? x.plan.b1 : null] : undefined,
  };
}

async function main() {
  const dir = __dirname;
  const races = require("./datafile.js").read(path.join(dir, "races.json")).races || [];
  const histPath = path.join(dir, "history.json");
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, "utf8")) : { entries: [] };
  const done = new Set(hist.entries.map((e) => e.id));

  // --stats-only: 払戻の取得と history.json の書き込みを飛ばし、stats.json だけ作り直す。
  // results.yml で sanpuku.js が3連複配当を追記した「後」に、もう一度回すため
  // (これが無いと、成績に載る直近1日の3連複配当が次の晩まで空のままになる)。
  const STATS_ONLY = process.argv.includes("--stats-only");
  // races.json内の日付を集めて、日付ごとに払戻一覧を1回取得
  const baseDates = [...new Set(races.map(raceDate).filter(Boolean))];
  // レース日が1件も取れないのは取得元の形式が変わったとき。黙って0件追加を続けないよう、ここで落とす。
  if (races.length && !baseDates.length) {
    console.error("レース日を1件も特定できません。races.json の url / date の形式が変わった可能性があります。");
    console.error("先頭レース:", JSON.stringify({ url: races[0].url, date: races[0].date }));
    process.exit(1);
  }
  // 2026-10-23 から結果は WINTICKET(wt.js)。まだ history に無いレースだけ、1レース1ページの倍率ページを読む。
  //   確定していれば 着順・3連単・3連複・2車単の払戻がそろう。同じページの確定オッズも odds-YYYYMM.json に足す(hikitsugi §4-47)
  const results = {}, finalOdds = {};
  const jstNow0 = new Date(Date.now() + 9 * 3600e3), today80 = jstNow0.toISOString().slice(0, 10).replace(/-/g, ""), early0 = jstNow0.getUTCHours() < 21;
  const want = STATS_ONLY ? [] : races.filter((x) => {
    const dH = raceDate(x); if (!dH || !WT.parseUrl(x.url)) return false;
    const d8 = dH.replace(/-/g, "");
    return !(early0 && d8 === today80) && !done.has(d8 + "_" + x.key);
  });
  let wtMissed = [];
  if (want.length) {
    console.log("結果を取りに行くレース:", want.length, "件(WINTICKET)");
    const got = await WT.finishedRaces(want);
    // 取れなかったレース(海外から止められた・失敗が続いて打ち切った)は、下で Kドリームスの払戻一覧から探す
    wtMissed = want.filter((x) => !got[x.place + "_" + x.raceNo]);
    for (const x of want) {
      const g = got[x.place + "_" + x.raceNo]; if (!g) continue;
      const d8 = raceDate(x).replace(/-/g, "");
      if (g.res) results[d8 + "_" + x.place + "_" + x.raceNo] = g.res;
      if (g.odds) finalOdds[d8 + "_" + x.key] = g.odds;
    }
    console.log("確定していた:", Object.keys(results).length, "件 / 確定オッズ:", Object.keys(finalOdds).length, "件");
    saveFinalOdds(dir, finalOdds);
  }
  // 2026-11-15 から、Kドリームスの出走表の日(WINTICKET が海外から取れないとき・fetch.js)は、2026-10-22 までと同じく
  //   Kドリームスの払戻一覧(1日1ページ)で結果を取る。3連複の配当も同じページ(sanpuku.js のパーサー)。確定オッズは results.yml の odds.js(hikitsugi §4-57)
  const kdWant = STATS_ONLY ? [] : races.filter((x) => {
    const dH = raceDate(x); if (!dH || !isKd(x.url)) return false;
    const d8 = dH.replace(/-/g, "");
    return !(early0 && d8 === today80) && !done.has(d8 + "_" + x.key);
  }).concat(wtMissed);
  if (kdWant.length) {
    console.log("結果を取りに行くレース:", kdWant.length, "件(Kドリームスの払戻一覧)");
    // レース日 + その前日の一覧を見る(2026-10-22 までと同じ。結果キーにはページの日付を入れ、レース日と合うものだけ使う)
    const ds = new Set();
    for (const x of kdWant) { const dH = raceDate(x); ds.add(dH); const dt = new Date(dH + "T00:00:00Z"); dt.setUTCDate(dt.getUTCDate() - 1); ds.add(dt.toISOString().slice(0, 10)); }
    let n0 = Object.keys(results).length;
    for (const dH of ds) {
      const day = await kdHarai(dH);
      if (!day) continue;
      for (const [k, v] of Object.entries(day)) results[dH.replace(/-/g, "") + "_" + k] = v;
    }
    console.log("払戻一覧から:", Object.keys(results).length - n0, "件");
  }

  // 払戻一覧が1レースも返さないのは、取得元の一時的な不調か形式の変化。2026-09-23 分はこれで黙って0件になった。
  // 取り逃がしは results.yml の gitfill.js(直近3日)で埋まるが、ログで気付けるように目立たせておく。
  if (!STATS_ONLY && (want.length || kdWant.length) && !Object.keys(results).length) {
    console.error("⚠ 結果が1レースも読めませんでした(WINTICKET " + want.length + "件・Kドリームス " + kdWant.length + "件)。取得元の不調か形式の変化の可能性。翌晩の gitfill.js で再取得されます。");
  }
  const entryById = new Map(hist.entries.map((e) => [e.id, e]));
  let added = 0, p2added = 0;
  // 今日のレースは夜(21時以降)の集計まで入れない。朝の予備(09:47)が途中までの成績(モデルD無し)を書くと、
  // アプリが今日の速報(Ⓓ入り)よりそちらを出して、今日のⒹが成績から消えた(2026-10-06)
  const jstNow = new Date(Date.now() + 9 * 3600e3), today8 = jstNow.toISOString().slice(0, 10).replace(/-/g, ""), early = jstNow.getUTCHours() < 21;
  for (const x of races) {
    const dH = raceDate(x);
    if (!dH) continue;
    const d8 = dH.replace(/-/g, "");
    if (early && d8 === today8) continue;
    const id = d8 + "_" + x.key;
    const r = results[d8 + "_" + x.place + "_" + x.raceNo]; // 開催日が一致する結果だけを使う
    // 3連単が取れなくても、2車単の並びが「1着-2着」なので記録できる
    if (!r) continue;
    if (!normalizeResult(r)) continue; // 着順がまだ確定していない
    if (done.has(id)) {
      // 既存レース: 2車単配当が未設定なら追記
      if (r.p2pay != null) { const ex = entryById.get(id); if (ex && ex.p2pay == null) { ex.p2pay = r.p2pay; p2added++; } }
      continue;
    }
    const f = r.first, s = r.second, t = r.third, p3pay = r.p3pay;
    const newEntry = makeEntry(x, r, d8);
    hist.entries.push(newEntry);
    entryById.set(id, newEntry);
    added++;
    console.log("RESULT:", x.place, x.raceNo, f + "-" + s + "-" + t, p3pay + "円",
      "スジ:" + (sujiHit(x.lines, f, s) ? "○" : "×"));
  }
  if (p2added) console.log("既存", p2added, "件に2車単配当を追記");

  // ---- 件数上限は撤廃(2026-07-29)----
  // 以前ここに `if (hist.entries.length > 8000) hist.entries = hist.entries.slice(-8000);` があった。
  // これが過去4回の大量消失の原因:
  //   7/26 02:15  9877 → 8000  (-1877)
  //   7/26 12:18 11170 → 8000  (-3170)  ← 引き継ぎメモの「3,000件消失」はこれ
  //   7/26 14:00  8726 → 8000  ( -726)
  //   7/27 06:05 10059 → 8000  (-2059)  ← 5月分の復旧と3連複配当が消えた
  // 「同時実行による消失」と診断していたが誤り。concurrency では防げない。
  // slice(-8000) は末尾を残すので、消えるのは常に先頭 = 最も古いレース。
  // 再び絞る必要が出たら、件数ではなく日付で切ること(古い順に切ると復旧分が失われる)。
  console.log("history 件数:", hist.entries.length);
  if (!STATS_ONLY) fs.writeFileSync(histPath, JSON.stringify(hist));
  console.log("history:", added, "件追加 / 累計", hist.entries.length);

  // ---- 集計 → stats.json ----
  const E = hist.entries;
  const rate = (a, b) => (b ? +(a / b * 100).toFixed(1) : 0);
  const buckets = {};
  for (const b of ["◎スジ堅い", "○スジ寄り", "△互角", "×荒れ含み"]) {
    const g = E.filter((e) => e.verdict === b);
    buckets[b] = { n: g.length, sujiRate: rate(g.filter((e) => e.suji).length, g.length) };
  }
  const n3bet = E.reduce((a, e) => a + e.n3cnt, 0);
  const n3ret = E.reduce((a, e) => a + (e.n3hit ? e.p3pay : 0), 0);
  // 日別サマリを作る補助(勝負レース=学習した勝ちパターン該当は sim.json 依存のためここでは全体成績のみ)
  // ---- 学習戦略(sim.json)を過去エントリに遡及適用して成績を出す ----
  let SIMD = null;
  try { SIMD = JSON.parse(fs.readFileSync(path.join(dir, "sim.json"), "utf8")); } catch (e) {}
  const PATS = SIMD ? ((SIMD.allPatterns && SIMD.allPatterns.length ? SIMD.allPatterns : SIMD.winners) || []) : [];
  // 学習補正(weights.json)を読み、riders素点から「補正後の評価順」をレースごとに再構築。
  // バックテスト(simulate.js)が [補正後] パターンで adjRanks を使うのと完全に一致させるため。
  let LW = null;
  try { LW = JSON.parse(fs.readFileSync(path.join(dir, "weights.json"), "utf8")); } catch (e) {}
  const kiBandA = (ki) => ki >= 121 ? "期121+(若手)" : ki >= 111 ? "期111-120" : ki >= 100 ? "期100-110" : ki > 0 ? "期99以下(ベテラン)" : null;
  const ageBandA = (a) => a > 0 && a <= 23 ? "23歳以下" : a > 0 && a <= 27 ? "24-27歳" : a > 0 && a <= 35 ? "28-35歳" : a > 35 ? "36歳以上" : null;
  const adjRanksOf = (e) => {
    if (!LW || !Array.isArray(e.riders) || e.riders.length < 5) return null;
    return e.riders.map((rd) => {
      const [car, age, ki, pos, , total] = rd;
      let b = 0;
      const pk = ["head", "second", "third", "tanki"][pos];
      if (LW.posBonus && LW.posBonus[pk]) b += LW.posBonus[pk];
      const kb = kiBandA(ki); if (kb && LW.kiBonus && LW.kiBonus[kb]) b += LW.kiBonus[kb];
      const ab = ageBandA(age); if (ab && LW.ageBonus && LW.ageBonus[ab]) b += LW.ageBonus[ab];
      return { car, t: (total || 0) + b };
    }).sort((x, y) => y.t - x.t).map((x) => x.car);
  };
  const p3x = (fsArr, ss, ts) => { const o = new Set(); for (const a of fsArr) for (const b of ss) for (const c of ts) { if (a === b || b === c || a === c) continue; o.add(a + "-" + b + "-" + c); } return [...o]; };
  const lof = (lines, c) => (lines || []).find((l) => l.includes(c)) || null;
  const sjm = (lines, c) => { const l = lof(lines, c); if (!l || l.length < 2) return []; const i = l.indexOf(c); const o = []; if (i > 0) o.push(l[i - 1]); if (i < l.length - 1) o.push(l[i + 1]); return o; };
  const BLD = {
    p_1_234: (r) => p3x([r[0]], [r[1], r[2], r[3]], [r[1], r[2], r[3]]),
    p_1_2345: (r) => p3x([r[0]], [r[1], r[2], r[3], r[4]], [r[1], r[2], r[3], r[4]]),
    p_1_234_2345: (r) => p3x([r[0]], [r[1], r[2], r[3]], [r[1], r[2], r[3], r[4]]),
    p_12_1234: (r) => p3x([r[0], r[1]], [r[0], r[1], r[2], r[3]], [r[0], r[1], r[2], r[3]]),
    p_box123: (r) => p3x([r[0], r[1], r[2]], [r[0], r[1], r[2]], [r[0], r[1], r[2]]),
    p_1_23: (r) => p3x([r[0]], [r[1], r[2]], [r[1], r[2]]),
    p_1_23_234: (r) => p3x([r[0]], [r[1], r[2]], [r[1], r[2], r[3]]),
    p_12_123_12345: (r) => p3x([r[0], r[1]], [r[0], r[1], r[2]], [r[0], r[1], r[2], r[3], r[4]]),
    p_box1234: (r) => p3x([r[0], r[1], r[2], r[3]], [r[0], r[1], r[2], r[3]], [r[0], r[1], r[2], r[3]]),
    p_suji_main: (r, L) => { const m = sjm(L, r[0]); return m.length ? p3x([r[0]], m, [r[1], r[2], r[3]]) : []; },
    p_suji_plus: (r, L) => { const m = sjm(L, r[0]); return p3x([r[0]], [...new Set([...m, r[1]])], [r[1], r[2], r[3]]); },
    p_line12: (r, L) => { const l = lof(L, r[0]); if (!l || l.length < 2) return []; const o = new Set(); for (const a of l) for (const b of l) { if (a === b) continue; for (const c of [r[1], r[2], r[3]]) if (c !== a && c !== b) o.add(a + "-" + b + "-" + c); } return [...o]; },
    p_suji_wide: (r, L) => { const m = sjm(L, r[0]); return m.length ? p3x([r[0]], m, [r[1], r[2], r[3], r[4]]) : []; },
    p_suji_rev: (r, L) => { const m = sjm(L, r[0]); return m.length ? p3x(m, [r[0]], [r[1], r[2], r[3]]) : []; },
    p_suji_both: (r, L) => { const m = sjm(L, r[0]); if (!m.length) return []; return [...new Set([...p3x([r[0]], m, [r[1], r[2], r[3]]), ...p3x(m, [r[0]], [r[1], r[2], r[3]])])]; },
    // 2車単ビルダー
    n2_1_23: (r) => p2x([r[0]], [r[1], r[2]]),
    n2_1_234: (r) => p2x([r[0]], [r[1], r[2], r[3]]),
    n2_box12: (r) => p2x([r[0], r[1]], [r[0], r[1]]),
    n2_1_2: (r) => p2x([r[0]], [r[1]]),
    n2_suji: (r, L) => { const m = sjm(L, r[0]); return m.length ? p2x([r[0]], m) : []; },
    n2_suji_both: (r, L) => { const m = sjm(L, r[0]); if (!m.length) return []; return [...new Set([...p2x([r[0]], m), ...p2x(m, [r[0]])])]; },
  };
  const p2x = (fsA, ssA) => { const o = new Set(); for (const a of fsA) for (const b of ssA) { if (a === b) continue; o.add(a + "-" + b); } return [...o]; };
  const condOk = (cond, e) => {
    if (cond.scoreMin != null && !((e.score || 0) >= cond.scoreMin)) return false;
    if (cond.gapMin != null && !(e.gap != null && e.gap >= cond.gapMin)) return false;
    if (cond.klass && e.klass !== cond.klass) return false;
    if (cond.notKlass && e.klass === cond.notKlass) return false;
    if (cond.verdict && e.verdict !== cond.verdict) return false;
    if (cond.notVerdict && e.verdict === cond.notVerdict) return false;
    if (cond.scoreMax != null && !((e.score || 0) < cond.scoreMax)) return false;
    if (cond.gapMax != null && !(e.gap != null && e.gap < cond.gapMax)) return false;
    if (cond.patternRe && !(e.pattern && new RegExp(cond.patternRe).test(e.pattern))) return false;
    if (cond.lineSizeMin != null || cond.lineSizeEq != null || cond.topIsHead != null || cond.topNotTail != null) {
      const l0 = (e.lines || []).find((x) => x.includes((e.ranks || [])[0]));
      if (cond.lineSizeMin != null && !(l0 && l0.length >= cond.lineSizeMin)) return false;
      if (cond.lineSizeEq != null && !(l0 && l0.length === cond.lineSizeEq)) return false;
      if (cond.topIsHead != null) {
        const isHead = !!(l0 && l0.length >= 2 && l0[0] === e.ranks[0]);
        if (isHead !== cond.topIsHead) return false;
      }
      if (cond.topNotTail === true) {
        const isTail = !!(l0 && l0.length >= 2 && l0[l0.length - 1] === e.ranks[0]);
        if (isTail) return false; // 本命がライン最後尾のレースは対象外
      }
    }
    if (cond.gradeRe && !(e.grade && new RegExp(cond.gradeRe).test(e.grade))) return false;
    if (cond.notGradeRe && e.grade && new RegExp(cond.notGradeRe).test(e.grade)) return false;
    if (cond.verdictIn && !cond.verdictIn.includes(e.verdict)) return false;
    return true;
  };
  const adjCache = new Map();
  const isShoubuPat = (w) => (w.shoubu != null ? !!w.shoubu : (w.roi >= 105 && w.races >= 300));
  const SH_PATS = PATS.filter(isShoubuPat);
  const stratEval = (e) => {
    // まず勝負採用構成だけで判定(アプリの🔥と同一基準)。無ければ全構成で参考評価。
    const v = evalWith(SH_PATS, e, true);
    return v || evalWith(PATS, e, false);
  };
  const evalWith = (list, e, isShoubu) => {
    if (!list.length || !Array.isArray(e.ranks) || e.ranks.length < 4) return null;
    for (const w of list) {
      const b = BLD[w.patternId];
      if (!b || !condOk(w.cond || {}, e)) continue;
      const isN2 = w.betType === "nishatan" || /^n2_/.test(w.patternId);
      if (isN2 && e.p2pay == null) continue; // 2車単配当が無いレースは対象外
      // [補正後]パターンは補正後評価順を使う(バックテストと一致させる)
      // 保存ranksは既に学習補正込み(fetch/backfillがpredictにweightsを渡して予想)。
      // ここで再補正すると二重補正になりカードと不一致になるため、常に保存ranksを使う。
      const t = b(e.ranks, e.lines);
      if (!t.length) continue;
      const hitTicket = isN2 ? (e.f + "-" + e.s) : (e.f + "-" + e.s + "-" + e.t);
      const hit = t.includes(hitTicket);
      const pay = hit ? (isN2 ? e.p2pay : e.p3pay) : 0;
      return { cnt: t.length, hit, pay, shoubu: isShoubu, betType: isN2 ? "nishatan" : "sanrentan" };
    }
    return null;
  };
  // TOP構成(回収率最大の1構成)だけを評価: バックテストの数字と一対一で比較するため
  const TOP = SH_PATS.length ? SH_PATS[0] : null;
  const topEval = (e) => {
    if (!TOP || !Array.isArray(e.ranks) || e.ranks.length < 4) return null;
    const b = BLD[TOP.patternId];
    if (!b || !condOk(TOP.cond || {}, e)) return null;
    const isN2 = TOP.betType === "nishatan" || /^n2_/.test(TOP.patternId);
    if (isN2 && e.p2pay == null) return null;
    const t = b(e.ranks, e.lines);
    if (!t.length) return null;
    const hitTicket = isN2 ? (e.f + "-" + e.s) : (e.f + "-" + e.s + "-" + e.t);
    const hit = t.includes(hitTicket);
    return { cnt: t.length, hit, pay: hit ? (isN2 ? e.p2pay : e.p3pay) : 0 };
  };
  // ---- いま実際に買っている方法(3連複・本命ライン3人)の答え合わせ ----
  // sim.json 由来の stratEval / topEval は総当たり構成を評価するもので、
  // アプリが 2026-09 に採用をやめた古い戦略。成績カードがそちらを映したままだと
  // 「表示されている数字」と「買っている買い目」が別物になるので、こちらを足す。
  // ranks は上位6人しか入っておらず車立てを誤るため、riders から並べ直す。
  const rankedOf = (e) => {
    if (Array.isArray(e.riders) && e.riders.length) {
      const k = e.riders.every((r) => r[11] != null) ? 11 : 4;   // 11 = 前受けを足した評価順位(2026-10-01 から)
      return [...e.riders].sort((a, b) => (a[k] || 99) - (b[k] || 99)).map((r) => r[0]);
    }
    return Array.isArray(e.ranks) ? e.ranks : [];
  };
  const f3Eval = (e) => {
    if (e.p3fpay == null || e.f == null || e.s == null || e.t == null) return null;
    const rk = rankedOf(e);
    if (rk.length < 4 || !Array.isArray(e.lines)) return null;
    const pl = f3PlanFrom(rk, e.lines, { ss: !!e.ss, seri: e.seri });
    if (!pl || !pl.trio) return null;
    const hit = [e.f, e.s, e.t].sort((a, b) => a - b).join("=") === pl.ticket;
    return { hot: !!pl.hot, cars: pl.cars, needOdds: !!pl.needOdds, hit, pay: hit ? e.p3fpay : 0 };
  };
  // 1点100円を1レース1点だけ買う前提なので、bet = レース数 * 100。
  const f3Group = (arr, pick) => {
    let n = 0, ret = 0, hitN = 0; const hits = [];
    for (const e of arr) {
      const v = f3Eval(e);
      if (!v || !pick(v)) continue;
      n++; ret += v.pay;
      if (v.hit) { hitN++; hits.push({ place: e.place, raceNo: e.raceNo, pay: v.pay }); }
    }
    if (!n) return null;
    return {
      races: n, hit: rate(hitN, n), roi: rate(ret, n * 100), profit: ret - n * 100,
      hits: hits.sort((a, b) => b.pay - a.pay).slice(0, 5),
    };
  };

  const summarize = (arr) => {
    if (!arr.length) return null;
    const bet = arr.reduce((a, e) => a + (e.n3cnt || 0), 0);
    const ret = arr.reduce((a, e) => a + (e.n3hit ? e.p3pay : 0), 0);
    return {
      races: arr.length,
      // 🔥7車は「オッズ4〜15倍のときだけ買う」条件付きだが、過去分は当時のオッズを
      // 全期間ぶん持っていない。hot7 はその確認をせず全部買った場合の数字なので、
      // 実運用(帯内のみ)より低く出る。表示側でもそう断ること。
      f3: {
        hot: f3Group(arr, (v) => v.hot),
        hot9: f3Group(arr, (v) => v.hot && v.cars >= 8),
        hot7: f3Group(arr, (v) => v.hot && v.cars === 7),
        all: f3Group(arr, () => true),
      },
      honmeiWin: rate(arr.filter((e) => e.honmeiWin).length, arr.length),
      honmeiRen: rate(arr.filter((e) => e.honmeiRen).length, arr.length),
      sujiRate: rate(arr.filter((e) => e.suji).length, arr.length),
      hit: rate(arr.filter((e) => e.n3hit).length, arr.length),
      roi: rate(ret, bet * 100),
      bet: bet * 100, ret,
      profit: ret - bet * 100,
      hits: arr.filter((e) => e.n3hit).map((e) => ({ place: e.place, raceNo: e.raceNo, pay: e.p3pay })).sort((a, b) => b.pay - a.pay).slice(0, 5),
      ...(function () { // 学習戦略(最良構成)全体と、勝負レース(ROI100%超該当)のみの成績
        if (!PATS.length) return {};
        let sb = 0, sr = 0, shC = 0, sn = 0, shb = 0, shr = 0, shhC = 0, shn = 0;
        const shHits = [];
        let shBet = "sanrentan";
        for (const e of arr) {
          const v = stratEval(e);
          if (!v) continue;
          sn++; sb += v.cnt * 100; sr += v.pay; if (v.hit) shC++;
          if (v.shoubu) { shn++; shb += v.cnt * 100; shr += v.pay; shBet = v.betType; if (v.hit) { shhC++; shHits.push({ place: e.place, raceNo: e.raceNo, pay: v.pay, betType: v.betType }); } }
        }
        // TOP構成のみ
        let tn = 0, tb = 0, tr = 0, th = 0;
        for (const e of arr) {
          const v = topEval(e);
          if (!v) continue;
          tn++; tb += v.cnt * 100; tr += v.pay; if (v.hit) th++;
        }
        return {
          st: sn ? { races: sn, hit: rate(shC, sn), roi: rate(sr, sb), profit: sr - sb } : null,
          sh: shn ? { races: shn, hit: rate(shhC, shn), roi: rate(shr, shb), profit: shr - shb, betType: shBet, hits: shHits.sort((a, b) => b.pay - a.pay).slice(0, 5) } : null,
          shTop: tn ? { races: tn, hit: rate(th, tn), roi: rate(tr, tb), profit: tr - tb, name: TOP ? TOP.patternName + " × " + TOP.filterName : "" } : null,
        };
      })(),
    };
  };
  // 当日と直近日別。
  // 「当日」は races.json のレース日。以前は実行時刻(JST)の日付を使っていたが、
  // 23:50 予定の定時実行が GitHub の遅れで日付をまたぐと、当日の結果が空になっていた。
  const jst = new Date(Date.now() + 9 * 3600 * 1000);
  const todayStr = (baseDates.length ? baseDates.slice().sort().pop() : jst.toISOString().slice(0, 10)).replace(/-/g, "");
  const today = summarize(E.filter((e) => e.date === todayStr));
  // 直近7日ぶんの日別成績
  const byDate = {};
  for (const e of E) (byDate[e.date] = byDate[e.date] || []).push(e);
  const recentDays = Object.keys(byDate).sort().reverse().slice(0, 7).map((d) => ({ date: d, ...summarize(byDate[d]) }));

  const stats = {
    updatedAt: new Date().toISOString(),
    total: E.length,
    honmeiWin: rate(E.filter((e) => e.honmeiWin).length, E.length),
    honmeiRen: rate(E.filter((e) => e.honmeiRen).length, E.length),
    sujiOverall: rate(E.filter((e) => e.suji).length, E.length),
    buckets,
    nishatan: { hit: rate(E.filter((e) => e.n2hit).length, E.length), roi: null },
    sanrentan: { hit: rate(E.filter((e) => e.n3hit).length, E.length), roi: rate(n3ret, n3bet * 100) },
    todayDate: todayStr,
    overall: (function () { const o = summarize(E); return o ? { st: o.st || null, sh: o.sh || null, shTop: o.shTop || null, f3: o.f3 || null } : null; })(),
    today,          // 当日成績(無ければnull)
    // 本日の確定レース(アプリの勝負レースカードで結果を表示するため)
    todayRaces: E.filter((e) => e.date === todayStr).map((e) => ({
      place: e.place, raceNo: e.raceNo, f: e.f, s: e.s, t: e.t,
      p2pay: e.p2pay != null ? e.p2pay : null, p3pay: e.p3pay != null ? e.p3pay : null,
      p3fpay: e.p3fpay != null ? e.p3fpay : null,   // アプリの🔥カードは3連複の配当を読む
    })),
    // 直近7日の🔥レース1件ずつの結果(アプリの成績タブで一覧にする)。
    // 配当が null は「当たったが3連複の配当がまだ取れていない」。
    recentHot: (function () {
      const days = Object.keys(byDate).sort().reverse().slice(0, 7);
      const out = [];
      for (const d of days) for (const e of byDate[d]) {
        if (e.f == null || e.s == null) continue;
        const rk = rankedOf(e);
        if (rk.length < 4 || !Array.isArray(e.lines)) continue;
        const pl = f3PlanFrom(rk, e.lines, { ss: !!e.ss, seri: e.seri });
        if (!pl || !pl.hot || !pl.trio) continue;
        const done = e.t != null;
        const hit = done && [e.f, e.s, e.t].sort((a, b) => a - b).join("=") === pl.ticket;
        out.push({ date: e.date, place: e.place, raceNo: e.raceNo, cars: pl.cars, ticket: pl.ticket, needOdds: !!pl.needOdds,
          order: e.f + "-" + e.s + "-" + (done ? e.t : "?"), done, hit, pay: hit ? (e.p3fpay != null ? e.p3fpay : null) : 0 });
      }
      const rn = (x) => parseInt(x.raceNo, 10) || 0;
      return out.sort((a, b) => b.date.localeCompare(a.date) || a.place.localeCompare(b.place) || rn(a) - rn(b));
    })(),
    recentDays,     // 直近7日の日別成績
  };
  fs.writeFileSync(path.join(dir, "stats.json"), JSON.stringify(stats));
  writeDaily(dir, byDate, rankedOf);
  console.log("stats: 累計" + E.length + "R / 当日" + (today ? today.races + "R 回収率" + today.roi + "%" : "データなし"));
}

// ---- 日別の🔥成績 → daily.json(アプリの成績タブのカレンダー用) ----
// stats.json の recentDays は直近7日だけなので、全期間をここに小さく持つ。
//   { updatedAt, days: { "YYYYMMDD": { n: 結果が取れたレース数, h: [🔥1件ずつ] } } }
//   🔥1件 = [場, R, 車立て, 買い目"1=2=3", 着順"1-2-3"("1-2-?"=3着不明), 的中(1/0/-1=3着不明), 3複配当(的中時, 不明はnull), 買い目の確定オッズ(無ければnull),
//            (空き: アプリの今日の分は発走時刻), 期待値(無ければnull), 期待値の倍率の出どころ("s"=締切前の記録 / "f"=確定オッズ),
//            本命ラインが切れる確率(2026-10-13〜・過去は hot-past.json。null = 不明), 先頭のB率1位(1/0。2026-10-14〜・過去は hot-past.json)]
//            (どちらも分からない件は11個のまま)
//            続き: 14番目 = 2人だけ来る組で見送り(1/0。§4-62・§4-63)・15番目 = 7車の締切前の倍率(§4-65)・16番目 = 本命ラインの地元の位置(0/1/2。§4-66)
//            (分からない件は手前を null で埋めて、その位置まで)
// 7車は「オッズ9〜15倍(締切前の倍率なら10〜15倍)のときだけ買う」ので、帯の中の行だけ残す。
// 過去分は、いまの買い方(本命ライン3人・🔥条件)を当時の予想に当てはめたさかのぼり計算。
const ODDS_CACHE = {};
function oddsOf(dir, id, trio) {
  const ym = id.slice(0, 6);
  if (!(ym in ODDS_CACHE)) {
    try { ODDS_CACHE[ym] = JSON.parse(fs.readFileSync(path.join(dir, "odds-" + ym + ".json"), "utf8")).races || {}; }
    catch (e) { ODDS_CACHE[ym] = {}; }
  }
  const r = ODDS_CACHE[ym][id];
  if (!r || !Array.isArray(r.o)) return null;
  const [a, b, c] = trio;
  let i = 0;
  for (let x = 1; x <= r.cars - 2; x++) for (let y = x + 1; y <= r.cars - 1; y++) for (let z = y + 1; z <= r.cars; z++) {
    if (x === a && y === b && z === c) { const v = r.o[i]; return v > 0 ? v : null; }
    i++;
  }
  return null;
}
// 期待値(ev.js)。〜2026-09-20 は分析で作った値(ev-past.json。府県は furoito から、倍率は確定オッズ)。
// それより後は history の riders(府県つき)と倍率から毎晩計算する。倍率は、締切前の記録(odds-snap。
// SNAP_DIR に置いたもの)があればその「締切にいちばん近い記録」、無ければ確定オッズ。
const EV = require("./ev.js");
const WT = require("./wt.js");
// Kドリームスの出走表のレースか(2026-11-15〜。WINTICKET が海外から取れない日は fetch.js が Kドリームスで取る)
const isKd = (url) => /keirin\.kdreams\.jp\//.test(String(url || ""));
// Kドリームスの払戻一覧(1日1ページ)→ { "場_nR": { first, second, third, p3pay, p2pay, p2first, p2second, f3, p3fpay } }。取れなければ null
async function kdHarai(dH) {
  const [y, mo, d] = dH.split("-");
  const url = `https://keirin.kdreams.jp/harailist/${y}/${mo}/${d}/`;
  try {
    const html = await get(url);
    const day = require("./sanpuku.js").parseHaraiList(html);
    // 夜中のメンテナンス(月曜 1:00〜7:00 など)は 200 で「メンテナンス中」のページ。0件として扱わず、取れなかった日にする(次の回が埋める)
    if (!Object.keys(day).length && /メンテナンス/.test(html)) { console.error("払戻一覧: Kドリームスはメンテナンス中", dH); return null; }
    console.log("払戻一覧取得:", dH, "→", Object.keys(day).length, "レース");
    return day;
  } catch (e) { console.error("harai-list skip:", url, e.message); return null; }
}
// 確定オッズを odds-YYYYMM.json に足す(odds.js と同じ形 { updatedAt, races: { id: { cars, o } } })。既にある組は書き換えない
function saveFinalOdds(dir, m) {
  const byMonth = {};
  for (const [id, v] of Object.entries(m)) (byMonth[id.slice(0, 6)] = byMonth[id.slice(0, 6)] || {})[id] = v;
  for (const [ym, add] of Object.entries(byMonth)) {
    const f = path.join(dir, "odds-" + ym + ".json");
    let cur = { races: {} };
    try { cur = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) {}
    const before = Object.keys(cur.races || {}).length;
    cur.races = cur.races || {};
    for (const [id, v] of Object.entries(add)) if (!cur.races[id]) cur.races[id] = v;
    if (Object.keys(cur.races).length === before) continue;
    cur.updatedAt = new Date().toISOString();
    fs.writeFileSync(f, JSON.stringify(cur));
    console.log("確定オッズ:", "odds-" + ym + ".json", before, "→", Object.keys(cur.races).length, "レース");
  }
}
let EV_PAST = null;
function evPast(dir) {
  if (EV_PAST == null) { try { EV_PAST = JSON.parse(fs.readFileSync(path.join(dir, "ev-past.json"), "utf8")); } catch (e) { EV_PAST = {}; } }
  return EV_PAST;
}
const SNAP_CACHE = {};
// 締切前の記録から、自動投票が買うかを決めたときの倍率 = 締切 DECIDE_MIN 分前より前で、いちばん締切に近い記録。
//   2026-10-19 から倍率は締切まで取る(snap.js)。決めた後の記録で組を選ぶと、自動投票が買った組とずれるので使わない
//   (その前より前の記録が無いレースだけ、いちばん締切に近い記録)
const DECIDE_MIN = 2.0;   // bet/ の decide_at_minutes の既定(2026-10-19 に 2.5 から)。snap_live.js・index.html・betplan.js と同じ
function snapOdds(d8, key) {
  const sd = process.env.SNAP_DIR;
  if (!sd) return null;
  if (!(d8 in SNAP_CACHE)) {
    const dec = {}, any = {};
    try {
      const rows = JSON.parse(require("zlib").gunzipSync(fs.readFileSync(path.join(sd, d8 + ".json.gz"))).toString("utf8")).rows || [];
      for (const r of rows) {
        if (!(r.left >= 0)) continue;
        if (!any[r.k] || r.left < any[r.k].left) any[r.k] = r;
        if (r.left >= DECIDE_MIN && (!dec[r.k] || r.left < dec[r.k].left)) dec[r.k] = r;
      }
    } catch (e) {}
    SNAP_CACHE[d8] = Object.assign({}, any, dec);
  }
  return SNAP_CACHE[d8][key] || null;
}
function allOdds(dir, id) {
  const ym = id.slice(0, 6);
  if (!(ym in ODDS_CACHE)) {
    try { ODDS_CACHE[ym] = JSON.parse(fs.readFileSync(path.join(dir, "odds-" + ym + ".json"), "utf8")).races || {}; }
    catch (e) { ODDS_CACHE[ym] = {}; }
  }
  return ODDS_CACHE[ym][id] || null;
}
// → [期待値, 出どころ("s"=締切前の記録 / "f"=確定オッズ)] か [null, null]
function evForEntry(dir, e, d, ticket) {
  const id = e.id || (d + "_" + e.place + "_" + e.raceNo);
  const past = evPast(dir)[id];
  if (past != null) return [past, "f"];
  const delta = EV.deltaFromRiders(e.riders, e.lines, e.place);
  if (!delta) return [null, null];
  const sn = snapOdds(d, e.place + "_" + e.raceNo);
  if (sn && sn.n) { const v = EV.evOf(delta, ticket, sn.o, sn.n); if (v != null) return [Math.round(v * 1e4) / 1e4, "s"]; }
  const fo = allOdds(dir, id);
  if (fo) { const v = EV.evOf(delta, ticket, fo.o, fo.cars); if (v != null) return [Math.round(v * 1e4) / 1e4, "f"]; }
  return [null, null];
}
// モデルD(evd.js)の買い目。2025-01-01〜2026-09-25 は d-past.json(その年より前のデータで作ったモデル・作り直した出走表・確定オッズで計算したもの)。
// それより後は history の riders(府県つき)と倍率(締切前の記録があればそれ、無ければ確定オッズ)から毎晩計算する
// 倍率の上限は、締切前の記録なら 23倍・確定オッズなら 20倍(evd.js の PICK.oddsHiPre / oddsHi)
const EVD = require("./evd.js");
const HOTS2 = require("./hots2.js");   // 🔥9車の「2人だけ来る組」(2026-11-23〜)
const HOTLOC = require("./hotloc.js"); // 🔥の本命ラインの地元の位置(2026-11-23〜・hikitsugi §4-66)
const HOTCONF = require("./hotconf.js"); // 🔥9車の朝の自信度(出走表の予想印の◎の位置。2026-11-24〜・hikitsugi §4-67)
// history.json に印が無い日(〜2026-11-23)の🔥9車の [買い目, ◎の位置](hot-conf-past.json。印は作り直した出走表、並びは history.json。2025-01〜2026-10)
let HOT_CONF_PAST = null;
function hotConfPastOf(dir, id) {
  if (HOT_CONF_PAST == null) { try { HOT_CONF_PAST = JSON.parse(fs.readFileSync(path.join(dir, "hot-conf-past.json"), "utf8")).pos || {}; } catch (x) { HOT_CONF_PAST = {}; } }
  return HOT_CONF_PAST[id] || null;
}
// history.json に府県が無い日(〜2026-09-25 ごろ)の🔥の [買い目, 地元の位置](hot-loc-past.json。府県は作り直した出走表、並びは history.json)
let HOT_LOC_PAST = null;
function hotLocPastOf(dir, id) {
  if (HOT_LOC_PAST == null) { try { HOT_LOC_PAST = JSON.parse(fs.readFileSync(path.join(dir, "hot-loc-past.json"), "utf8")).loc || {}; } catch (x) { HOT_LOC_PAST = {}; } }
  return HOT_LOC_PAST[id] || null;
}
let D_PAST = null;
// 🔥9車の過去分の [買い目, 切れる確率, B率1位](hot-past.json。2025-01〜2026-10-13・作り直した出走表で、アプリの🔥と同じ買い目)。history に brk・b1 が無い日に使う
let HOT_PAST = null;
function hotPastOf(dir, id) {
  if (HOT_PAST == null) { try { HOT_PAST = JSON.parse(fs.readFileSync(path.join(dir, "hot-past.json"), "utf8")).hot || {}; } catch (x) { HOT_PAST = {}; } }
  return HOT_PAST[id] || null;
}
// → [[買い目, 期待値, 倍率, 出どころ], ...](条件に合う組を全部。期待値の高い順)。無ければ []
function dPicksOf(dir, e, d) {
  if (D_PAST == null) { try { D_PAST = JSON.parse(fs.readFileSync(path.join(dir, "d-past.json"), "utf8")).picks || {}; } catch (x) { D_PAST = {}; } }
  const id = e.id || (d + "_" + e.place + "_" + e.raceNo);
  const past = D_PAST[id];
  // d-past.json は期待値1.05以上で作ってある。いまの買い条件(evd.js の PICK。2026-10-14〜 1.10以上)に入る組だけ使う
  if (past) return (typeof past[0] === "string" ? [past] : past).filter((p) => p[1] >= EVD.PICK.minEv && p[2] >= EVD.PICK.oddsLo && p[2] <= EVD.PICK.oddsHi).map((p) => [...p, "f"]);   // 古い形(1組)も読む
  if (!Array.isArray(e.riders) || e.riders.length < 5 || e.riders.some((r) => !r[7])) return [];
  const n = e.riders.length;
  const sn = snapOdds(d, e.place + "_" + e.raceNo);
  const fo = allOdds(dir, id);
  const [o, src] = sn && sn.n === n ? [sn.o, "s"] : fo && fo.cars === n ? [fo.o, "f"] : [null, null];
  if (!o) return [];
  // 締切前の記録で選ぶ日は上限23倍(自動投票と同じ・2026-11-11〜。それより前の日もいまの条件で数え直す)、確定オッズで選ぶ日は20倍(hikitsugi §4-56)
  return EVD.picks(EVD.evAll(e.riders, e.lines, e.place, o, n, e.seri), src === "s").map((p) => [p.ticket, Math.round(p.ev * 1000) / 1000, p.odds, src]);
}
// Ⓐ(aifav.js。AI が外した1番人気ライン・S級・4倍以上)の買い目 → [買い目, 倍率, 出どころ] か null。
//   倍率はモデルDと同じ(締切前の記録 = 自動投票が決めたときの倍率。無ければ確定オッズ)。AI予想(e.ai)の無いレースは無し
const AIFAV = require("./aifav.js");
function aPickOf(dir, e, d) {
  if (!Array.isArray(e.ai) || e.ai.length !== 4 || !Array.isArray(e.riders) || e.riders.length < 5) return null;
  const n = e.riders.length, id = e.id || (d + "_" + e.place + "_" + e.raceNo);
  const sn = snapOdds(d, e.place + "_" + e.raceNo), fo = allOdds(dir, id);
  const [o, src] = sn && sn.n === n ? [sn.o, "s"] : fo && fo.cars === n ? [fo.o, "f"] : [null, null];
  if (!o) return null;
  const j = AIFAV.judge(e, o, n);
  return j.verdict === "buy" ? [j.ticket, j.odds, src] : null;
}
const D3T = require("./d3t.js");
function writeDaily(dir, byDate, rankedOf) {
  const days = {};
  for (const d of Object.keys(byDate).sort()) {
    const h = [], dd = [], aa = [];
    // その日の🔥・Ⓓのレースの結果 { "場_R": [1着, 2着, 3着, 3連複, 3連単, 2車単] }(払戻は100円あたり)。アプリのレースのページに出す(2026-10-15〜)
    const res = {};
    const keepRes = (e) => { res[e.place + "_" + e.raceNo] = [e.f, e.s, e.t != null ? e.t : null, e.p3fpay != null ? e.p3fpay : null, e.p3pay != null ? e.p3pay : null, e.p2pay != null ? e.p2pay : null]; };
    let n = 0;
    for (const e of byDate[d]) {
      if (e.f == null || e.s == null) continue;
      n++;
      // モデルD: [場, R, 車立て, 買い目, 着順, 的中(1/0/-1), 払戻, 倍率, 期待値, 出どころ]。1行=1点(1レースに複数点のことがある)
      for (const dp of dPicksOf(dir, e, d)) {
        const done = e.t != null;
        const dh = done ? ([e.f, e.s, e.t].sort((a, b) => a - b).join("=") === dp[0] ? 1 : 0) : -1;
        dd.push([e.place, e.raceNo, (e.riders || []).length || null, dp[0], e.f + "-" + e.s + "-" + (done ? e.t : "?"), dh,
          dh === 1 ? (e.p3fpay != null ? e.p3fpay : null) : 0, dp[2], dp[1], dp[3]]);
        // ★記録だけ(買わない・hikitsugi §4-82): 12番目 = 同じ3人の三連単1点の買い目 "3-1-5"・13番目 = 払戻(外れ 0 / 3着待ち・払戻が不明 null)。
        //   順番の記録(e.o3。2026-12-22〜)が無いレースの行は今までどおり10個のまま。11番目はアプリの今日の行が発走時刻に使っているので null
        const t3 = D3T.ticket(e.o3, dp[0], (e.riders || []).length);
        if (t3) dd[dd.length - 1].push(null, t3, !done ? null : t3 === e.f + "-" + e.s + "-" + e.t ? (e.p3pay != null ? e.p3pay : null) : 0);
        keepRes(e);
      }
      // Ⓐ: [場, R, 車立て, 買い目, 着順, 的中(1/0/-1), 払戻, 倍率, null, 出どころ](モデルDの行と同じ形。期待値の位置は空き)。2026-11-03〜
      const ap = aPickOf(dir, e, d);
      if (ap) {
        const done = e.t != null;
        const ah = done ? ([e.f, e.s, e.t].sort((a, b) => a - b).join("=") === ap[0] ? 1 : 0) : -1;
        aa.push([e.place, e.raceNo, (e.riders || []).length || null, ap[0], e.f + "-" + e.s + "-" + (done ? e.t : "?"), ah,
          ah === 1 ? (e.p3fpay != null ? e.p3fpay : null) : 0, ap[1], null, ap[2]]);
        keepRes(e);
      }
      const rk = rankedOf(e);
      if (rk.length < 4 || !Array.isArray(e.lines)) continue;
      const pl = f3PlanFrom(rk, e.lines, { ss: !!e.ss, seri: e.seri });
      if (!pl || !pl.hot || !pl.trio) continue;
      const done = e.t != null;
      const hit = done ? ([e.f, e.s, e.t].sort((a, b) => a - b).join("=") === pl.ticket ? 1 : 0) : -1;
      const trio = pl.ticket.split("=").map(Number);
      // 7車は 2026-11-23 から本命ライン3人を全部🔥にした(1日30R以上)。成績には帯の中のレースだけ残す(帯の外はどのみち見送り)
      //   帯(hots2.js の BAND7。§4-65): 締切前の記録がある日はその倍率(判定と同じ時刻)で 10〜15倍 / 無い日は確定オッズで 9〜15倍。
      //   どちらの倍率も無いレースは残さない(帯が狭いので、買ったかどうか分からない。前は「買った扱い」で成績を下げていた: 2025年に92件・回収19%)
      //   ★2026-11-26(§4-72): 本命ラインの番手か3番手が地元(loc 2)なら 締切前5〜15倍 / 確定4〜15倍(hots2.js の BAND7L)
      // 本命ラインの地元の位置(hotloc.js。0 = 地元なし / 1 = 先頭が地元 / 2 = 番手か3番手が地元。§4-66)。府県が無い日は hot-loc-past.json(買い目が同じときだけ)
      let lc = HOTLOC.codeOf(e.lines, HOTLOC.prefOfRiders(e.riders), e.place, pl.ticket);
      if (lc == null) { const lp = hotLocPastOf(dir, e.id || (d + "_" + e.place + "_" + e.raceNo)); if (lp && lp[0] === pl.ticket) lc = lp[1]; }
      let so7 = null;
      if (pl.cars === 7) {
        const sn7 = snapOdds(d, e.place + "_" + e.raceNo);
        if (sn7 && Array.isArray(sn7.o) && (sn7.n || 7) === 7) { const i7 = HOTS2.trioCombos(7).findIndex((c) => c.join("=") === pl.ticket), v7 = i7 >= 0 ? sn7.o[i7] : null; so7 = v7 > 0 && v7 < 9999 ? v7 : null; }
        const fo7 = oddsOf(dir, e.id || (d + "_" + e.place + "_" + e.raceNo), trio);
        if (so7 != null ? !HOTS2.inBand7(so7, true, lc) : !HOTS2.inBand7(fo7, false, lc)) continue;
      }
      const [ev, evSrc] = evForEntry(dir, e, d, pl.ticket);
      const row = [e.place, e.raceNo, pl.cars, pl.ticket, e.f + "-" + e.s + "-" + (done ? e.t : "?"), hit,
        hit === 1 ? (e.p3fpay != null ? e.p3fpay : null) : 0, oddsOf(dir, e.id || (d + "_" + e.place + "_" + e.raceNo), trio),
        null, ev, evSrc];
      // 12番目: 本命ラインが切れる確率(null = 分からない → アプリは見送らない)・13番目: 先頭のB率1位(1/0。分からなければ付けない)。
      // 買い目が同じときだけ。history に無い日(切れる確率だけあって B率1位が無い 2026-10-14 朝の出走表も)は hot-past.json
      let hb = Array.isArray(e.brk) && e.brk[0] === pl.ticket ? e.brk : null;
      if ((!hb || hb[2] == null) && pl.cars >= 8) {
        const hp = hotPastOf(dir, e.id || (d + "_" + e.place + "_" + e.raceNo));
        if (hp && hp[0] === pl.ticket) hb = hb ? [hb[0], hb[1] != null ? hb[1] : hp[1], hp[2]] : hp;
      }
      if (hb) { row.push(hb[1] != null ? hb[1] : null); if (hb[2] != null) row.push(hb[2] ? 1 : 0); }
      // 14番目: 2人だけ来る組で見送り(1)・買う(0)(hots2.js。9車 = 多い(§4-62)・7車 = 少なくない(§4-63)。2026-11-23〜)。
      //   倍率は締切前の記録(SNAP_DIR の判定と同じ時刻)があればそれ、無ければ確定オッズ。分からなければ付けない(アプリは見送らない)
      if (pl.cars >= 7) {
        const id = e.id || (d + "_" + e.place + "_" + e.raceNo), sn = snapOdds(d, e.place + "_" + e.raceNo), fo = allOdds(dir, id);
        const j2 = sn && sn.n && Array.isArray(sn.o) ? HOTS2.judge(sn.o, sn.n, pl.ticket) : fo && Array.isArray(fo.o) ? HOTS2.judge(fo.o, fo.cars, pl.ticket) : null;
        if (j2) { while (row.length < 13) row.push(null); row.push(j2.skip ? 1 : 0); }
      }
      // 15番目: 7車の買い目の締切前の倍率(判定と同じ時刻。§4-65)。アプリの成績はこれがあれば 10〜15倍、無ければ8番目(確定オッズ)で 9〜15倍を見る
      if (so7 != null) { while (row.length < 14) row.push(null); row.push(so7); }
      // 16番目: 本命ラインの地元の位置(上で出した lc)
      if (lc != null) { while (row.length < 15) row.push(null); row.push(lc); }
      // 17番目: 🔥9車の出走表の予想印の◎の位置(hotconf.js。1 = 先頭 / 2 = 番手 / 3 = 3番手 / 4 = ほかのライン。§4-67)。印が無い日は hot-conf-past.json(買い目が同じときだけ)
      if (pl.cars >= 8) {
        let hp = e.cm ? HOTCONF.posOf(e.lines, pl.ticket, e.cm) : null;
        if (hp == null) { const cp = hotConfPastOf(dir, e.id || (d + "_" + e.place + "_" + e.raceNo)); if (cp && cp[0] === pl.ticket) hp = cp[1]; }
        if (hp != null) { while (row.length < 16) row.push(null); row.push(hp); }
      }
      h.push(row);
      keepRes(e);
    }
    const rn = (x) => parseInt(x[1], 10) || 0;
    h.sort((a, b) => a[0].localeCompare(b[0]) || rn(a) - rn(b));
    dd.sort((a, b) => a[0].localeCompare(b[0]) || rn(a) - rn(b));
    aa.sort((a, b) => a[0].localeCompare(b[0]) || rn(a) - rn(b));
    days[d] = Object.assign(dd.length ? { n, h, d: dd } : { n, h }, aa.length ? { a: aa } : {}, Object.keys(res).length ? { res } : {});
  }
  fs.writeFileSync(path.join(dir, "daily.json"), JSON.stringify({ updatedAt: new Date().toISOString(), days }));
  console.log("daily.json:", Object.keys(days).length, "日");
}

// 直接実行したときだけ走らせる(gitfill.js から require して部品を使い回すため)
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { get, parseHaraiList, sujiHit, raceDate, normalizeResult, makeEntry, writeDaily, saveFinalOdds, isKd, kdHarai };
