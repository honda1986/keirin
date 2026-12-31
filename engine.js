// ============================================================
// ローカル予想エンジン(API不使用・純粋JS)
// 1) WINTICKET形式の出走表テキストをパース
// 2) バンク特性×選手データで採点し、印・展開・買い目を生成
// ============================================================

// 前受けの予想(predict で評価点に足す)。ブラウザ(index.html)では front.js が window.FRONT を作る
var FRONT = typeof window !== "undefined" && window.FRONT ? window.FRONT : require("./front.js");

// ---------- パーサー ----------
function parseWinticket(text, trackNames) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const joined = lines.join("\n");

  // レース情報
  const meta = {};
  {
    let best = "", bestIdx = Infinity;
    for (const n of trackNames) {
      const i = text.indexOf(n);
      if (i !== -1 && i < bestIdx) { bestIdx = i; best = n; }
    }
    meta.place = best;
  }
  const mR = joined.match(/(\d{1,2})\s*R/); meta.raceNo = mR ? mR[1] + "R" : "";
  const mG = joined.match(/[SAL]級[^\n]{0,8}/); meta.grade = mG ? mG[0].trim() : "";
  const mD = joined.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/); meta.date = mD ? mD[0] : "";
  const mST = joined.match(/発走(?:予定)?\s*(\d{1,2}):(\d{2})/) || joined.match(/(\d{1,2}):(\d{2})\s*発走/);
  meta.startTime = mST ? mST[1].padStart(2, "0") + ":" + mST[2] : "";
  const mW = joined.match(/(晴|曇|雨|雪)/); const mT = joined.match(/([\d.]+)℃/);
  const mWind = joined.match(/(北|南|東|西|北東|北西|南東|南西)?\s*([\d.]+)\s*m\/s/);
  meta.weather = [mW ? mW[1] : "", mT ? mT[1] + "℃" : "", mWind ? (mWind[1] || "") + mWind[2] + "m/s" : ""].filter(Boolean).join(" ");
  meta.windSpeed = mWind ? parseFloat(mWind[2]) : null;

  // 選手テーブル: 「コメント」ヘッダー以降〜「並び予想」まで
  const start = lines.lastIndexOf("コメント");
  const end = lines.indexOf("並び予想");
  if (start === -1) throw new Error("出走表の選手データ(コメント列)が見つかりません");
  const body = lines.slice(start + 1, end === -1 ? undefined : end);

  const isInt = (s) => /^\d{1,2}$/.test(s);
  const isProfile = (s) => /(?:[SAL]\d|SS)\s*\d+歳\s*\d+期/.test(s.replace(/\s+/g, " "));
  const num = (s) => { const v = parseFloat(s); return isNaN(v) ? 0 : v; };

  const entries = [];
  let i = 0;
  while (i < body.length) {
    if (!isInt(body[i])) { i++; continue; }
    // 枠(任意)+車番: 整数が2連続なら [枠,車]、1つなら車のみ
    let waku = null, car;
    if (i + 1 < body.length && isInt(body[i + 1]) && !isProfile(body[i + 2] || "")) {
      waku = parseInt(body[i]); car = parseInt(body[i + 1]); i += 2;
    } else { car = parseInt(body[i]); i += 1; }
    // 選手名(次の非数値行)、その次がプロフィール行であること
    if (i + 1 >= body.length || !isProfile(body[i + 1])) { continue; }
    const name = body[i]; i++;
    const pm = body[i].replace(/\s+/g, " ").match(/(\S+)\s+([SAL]\d|SS)\s+(\d+)歳\s+(\d+)期/);
    i++;
    if (!pm) continue;
    // 数値列: 得点,S,H,B,(脚),逃,捲,差,マ,1着,2着,3着,着外,勝率,2連,3連,ギヤ,(コメント)
    const nums = []; let kyaku = ""; let comment = "";
    while (i < body.length && nums.length < 17) {
      const t = body[i];
      if (/^(追|逃|両)$/.test(t)) { kyaku = t; i++; continue; }
      if (/^-?[\d.]+$/.test(t)) { nums.push(num(t)); i++; continue; }
      break; // 数値でも脚質でもない → コメントか次の選手
    }
    if (i < body.length && !isInt(body[i]) && !isProfile(body[i]) && body[i] !== "並び予想") {
      comment = body[i]; i++;
    }
    if (nums.length < 16) continue; // データ不足行はスキップ
    entries.push({
      waku, car, name, pref: pm[1], grade: pm[2], age: parseInt(pm[3]), ki: pm[4] + "期",
      score: nums[0], S: nums[1], H: nums[2], B: nums[3], kyaku,
      k: { nige: nums[4], makuri: nums[5], sashi: nums[6], mark: nums[7] },
      seiseki: { win1: nums[8], win2: nums[9], win3: nums[10], out: nums[11] },
      rate: { win: nums[12], niren: nums[13], sanren: nums[14] },
      gear: nums[15] ?? null, comment,
    });
  }
  if (entries.length < 5) throw new Error("選手データを" + entries.length + "名しか読み取れませんでした。貼り付け範囲をご確認ください");

  // 並び予想の数列
  let narabi = [];
  if (end !== -1) {
    for (let j = end + 1; j < lines.length; j++) {
      if (isInt(lines[j])) narabi.push(parseInt(lines[j]));
      else break;
    }
  }
  if (narabi.length === 0) narabi = entries.map((e) => e.car);

  // ライン構成: コメントの「○○君/○○さん」から追走関係を構築
  const parent = {}; // car -> 追走先car
  for (const e of entries) {
    const c = e.comment || "";
    if (/決めず|単騎/.test(c)) continue;
    let best = null, bestLen = 0;
    for (const o of entries) {
      if (o.car === e.car) continue;
      for (const len of [3, 2]) {
        const key = o.name.slice(0, len);
        if (key.length === len && c.includes(key) && len > bestLen) { best = o.car; bestLen = len; }
      }
    }
    if (best != null) parent[e.car] = best;
  }
  // 追走の連鎖からラインを構築(並び順を尊重)
  const order = (c) => { const k = narabi.indexOf(c); return k === -1 ? 99 : k; };
  const children = {};
  Object.entries(parent).forEach(([f, t]) => { (children[t] = children[t] || []).push(parseInt(f)); });
  Object.values(children).forEach((a) => a.sort((x, y) => order(x) - order(y)));
  const roots = entries.map((e) => e.car).filter((c) => parent[c] == null);
  const chainOf = (c) => { const out = [c]; (children[c] || []).forEach((ch) => out.push(...chainOf(ch))); return out; };
  const linesArr = roots.map(chainOf).sort((a, b) => order(a[0]) - order(b[0]));
  return { ...meta, entries, lines: linesArr, narabi };
}

// ---------- 遠山競輪研究所データ(2016/9〜2019/8・64,321レース実測) ----------
// スジ車券回収率の高い競輪場グループA(33全場+400スジ比率上位14場)。他はグループB
const GROUP_A = new Set(["奈良","前橋","伊東","松戸","小田原","防府","富山","佐世保","青森","松山","西武園","取手","別府","大垣","松阪","川崎","弥彦","小倉","静岡","久留米","広島"]);
// SIM[分戦数][ライン人気順] = { o:先→二, u:二→先 } 各[的中A,回収A,的中B,回収B,的中計,回収計]
const SIM = {
  2: { 1: { o: [25.10, 90.73, 22.36, 82.42, 23.80, 86.79], u: [11.73, 66.08, 10.25, 62.23, 11.03, 64.26] },
       2: { o: [6.43, 98.84, 5.41, 93.94, 5.94, 96.52], u: [4.88, 80.25, 4.46, 88.74, 4.68, 84.28] } },
  3: { 1: { o: [19.83, 83.87, 17.42, 79.39, 18.65, 81.67], u: [10.51, 68.31, 10.02, 65.12, 10.27, 66.74] },
       2: { o: [6.56, 95.82, 5.62, 89.62, 6.10, 92.77], u: [4.29, 75.35, 4.17, 77.42, 4.23, 76.37] },
       3: { o: [2.65, 92.24, 2.29, 75.26, 2.47, 83.89], u: [1.77, 65.55, 1.62, 63.33, 1.70, 64.46] } },
  4: { 1: { o: [16.03, 79.88, 14.33, 77.52, 15.17, 78.69], u: [9.52, 70.29, 8.90, 64.26, 9.20, 67.25] },
       2: { o: [5.41, 81.47, 5.30, 85.03, 5.36, 83.27], u: [4.32, 72.34, 3.79, 72.88, 4.05, 72.61] },
       3: { o: [3.47, 99.74, 2.86, 84.00, 3.16, 91.79], u: [1.53, 55.69, 1.38, 50.14, 1.45, 52.89] },
       4: { o: [1.41, 69.51, 1.06, 64.44, 1.23, 66.95], u: [0.94, 66.46, 0.59, 44.41, 0.77, 55.33] } },
};
// クラス別スジ内訳(先→二% / 二→先%)。チャレンジは押し切り最多・番手差し最少
const KLASS_SUJI = { s: [23.47, 16.76], a12: [26.35, 16.05], challenge: [31.77, 13.04] };

// ---------- Gamboo「基本出走データ」パーサー ----------
const CIRC = { "①":1,"②":2,"③":3,"④":4,"⑤":5,"⑥":6,"⑦":7,"⑧":8,"⑨":9,
  "❶":1,"❷":2,"❸":3,"❹":4,"❺":5,"❻":6,"❼":7,"❽":8,"❾":9 };
function parseGamboo(text, trackNames) {
  const meta = {};
  const mTitle = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日[^\n]{0,20}?([぀-ヿ一-龥]{2,5})\s*(\d{1,2})R\s*\d{3,4}m/);
  if (mTitle) { meta.date = `${mTitle[1]}年${mTitle[2]}月${mTitle[3]}日`; meta.place = mTitle[4]; meta.raceNo = mTitle[5] + "R"; }
  if (!meta.place) {
    let best = "", idx = Infinity;
    for (const n of trackNames) { const i = text.indexOf(n); if (i !== -1 && i < idx) { idx = i; best = n; } }
    meta.place = best;
  }
  // レース番号のフォールバック: 「7/13 松山4R 基本出走データ」等の見出しや、単独の「4R」から拾う
  if (!meta.raceNo) {
    const m1 = text.match(/\d{1,2}\/\d{1,2}\s*[぀-ヿ一-龥]{2,5}\s*(\d{1,2})R/);
    const m2 = text.match(/([぀-ヿ一-龥]{2,5})\s*(\d{1,2})R\s*(?:基本出走|\d{3,4}m)/);
    const m3 = text.match(/(?:^|\s)(\d{1,2})R(?:\s|$)/m);
    const rn = (m1 && m1[1]) || (m2 && m2[2]) || (m3 && m3[1]);
    if (rn) meta.raceNo = rn + "R";
  }
  if (!meta.startTime) {
    const mt = text.match(/発走(?:予定)?\s*(\d{1,2}):(\d{2})/) || text.match(/(\d{1,2}):(\d{2})\s*発走/);
    if (mt) meta.startTime = mt[1].padStart(2, "0") + ":" + mt[2];
  }
  if (!meta.date) {
    const md = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
    if (md) meta.date = `${md[1]}年${md[2]}月${md[3]}日`;
  }
  const mG = text.match(/[SALＳＡＬ]級\s*[^\s\n]{0,6}/);
  meta.grade = mG ? mG[0].replace(/\s+/g, " ").trim() : "";
  meta.weather = ""; meta.windSpeed = null;

  // 成績列が「1着/2着/3着/着外の回数」形式か「勝率/2連/3連/着外率(%)」形式かを判定
  const countMode = /1着\s*回数|着\s*回数/.test(text) && !/2連\s*対率/.test(text.slice(0, text.indexOf("逃") > 0 ? text.indexOf("逃") + 400 : 800));
  const tokens = text.split(/[\s\t\r\n]+/).filter(Boolean);
  const profRe = /^(.+?)\(([^)]*)\)\/(\d{1,3})\/(\d{1,3})$/;
  const isFloat = (s) => /^\d{1,3}\.\d{1,2}$/.test(s);
  const isInt = (s) => /^\d{1,3}$/.test(s);
  const timeOk = (v) => v >= 9 && v <= 18;
  const entries = [];
  let car = 0;
  for (let i = 0; i < tokens.length; i++) {
    const pm = tokens[i].match(profRe);
    if (!pm || i === 0) continue;
    const name = tokens[i - 1];
    if (/予想|情報|成績|得点|注目/.test(name) || name.length < 2) continue;
    car += 1;
    const e = { car, name, pref: pm[1], home: pm[2], ki: pm[3] + "期", age: parseInt(pm[4]),
      grade: "", gradePrev: "", kyaku: "", score: 0, prevScore: null, scoreDiff: 0,
      S: 0, H: 0, B: 0, k: { nige: 0, makuri: 0, sashi: 0, mark: 0 },
      seiseki: { win1: 0, win2: 0, win3: 0, out: 0 }, rate: { win: 0, niren: 0, sanren: 0 },
      results: [], avgTime: null, recentWinRate: null, recentRaces: 0, kiken: false, comment: "" };
    let j = i + 1;
    const nums = [];
    // 級班・脚質・得点(現/前)・失違・決まり手4・B・成績値 を順に収集
    while (j < tokens.length && !tokens[j].match(profRe) && tokens[j] !== "並び予想") {
      const t = tokens[j];
      const km = t.match(/^([SALＳＡＬ]\d)\/([SALＳＡＬ]\d)$/);
      if (km && !e.grade) { e.grade = km[1]; e.gradePrev = km[2]; j++; continue; }
      if (/^(逃|追|両)$/.test(t) && !e.kyaku) { e.kyaku = t; j++; continue; }
      // 得点(現): 小数値20〜130点。直後の「/前得点」とセットで確実に判定(ガールズは40点台なので閾値は低めに)
      if (!e.score && isFloat(t) && parseFloat(t) >= 20 && parseFloat(t) <= 130) {
        const nxt = tokens[j + 1] || "";
        if (/^\/\d{1,3}\.\d{1,2}$/.test(nxt) || km === null) { e.score = parseFloat(t); j++; continue; }
      }
      // 得点確定後、前得点(/xx.xx)が来るまでの間に現得点が重複表記される新レイアウト対応: 同値の小数はスキップ
      if (e.score && e.prevScore == null && isFloat(t) && Math.abs(parseFloat(t) - e.score) < 0.005) { j++; continue; }
      // 前得点: 「/46.32」または「/」+「46.32」の分離表記の両方に対応
      if (e.score && e.prevScore == null && /^\/\d{1,3}\.\d{1,2}$/.test(t)) { e.prevScore = parseFloat(t.slice(1)); j++; continue; }
      if (e.score && e.prevScore == null && t === "/") {
        const nx = tokens[j + 1] || "";
        if (/^\d{1,3}\.\d{1,2}$/.test(nx)) { e.prevScore = parseFloat(nx); j += 2; continue; }
        j++; continue;
      }
      // 数値収集(失違+決まり手4+B の6個 → その後の成績値。最大14個まで拾う)
      if (e.score && e.prevScore != null && nums.length < 14 && (isInt(t) || isFloat(t))) {
        nums.push(parseFloat(t)); j++; continue;
      }
      if (e.score && e.prevScore != null && nums.length >= 14) break;
      j++;
    }
    // nums 前半6個: [失違, 逃, 捲, 差, マ, B]。以降が成績値
    if (nums.length >= 10) {
      e.k = { nige: nums[1], makuri: nums[2], sashi: nums[3], mark: nums[4] };
      e.B = nums[5]; e.H = nums[5];
      const w1 = e.k.nige + e.k.makuri + e.k.sashi + e.k.mark;
      const rest = nums.slice(6); // 成績値部分
      // レイアウト判定:
      //  A) 率/回数の交互8値(勝率,1着,2連,2着,3連,3着,着外率,着外) → rest.length>=8 かつ 交互パターン
      //  B) 回数のみ4値 [1着,2着,3着,着外] (countMode)
      //  C) 率のみ4値 [勝率,2連,3連,着外率]
      const looksInterleaved = rest.length >= 8 &&
        rest[0] >= rest[1] && rest[2] >= rest[3] && rest[4] >= rest[5] && // 率>=回数の傾向
        (rest[0] + rest[2] + rest[4]) > (rest[1] + rest[3] + rest[5]);   // 率合計>回数合計
      if (looksInterleaved) {
        // A: 交互。奇数番目(index1,3,5,7)が回数
        const c1 = rest[1], c2 = rest[3], c3 = rest[5], cOut = rest[7];
        e.seiseki = { win1: c1, win2: c2, win3: c3, out: cOut };
        e.rate = { win: rest[0], niren: rest[2], sanren: rest[4] };
      } else if (countMode) {
        // B: 回数のみ
        const c1 = rest[0], c2 = rest[1], c3 = rest[2], cOut = rest[3];
        const starts = c1 + c2 + c3 + cOut || 1;
        e.seiseki = { win1: c1, win2: c2, win3: c3, out: cOut };
        e.rate = {
          win: +(c1 / starts * 100).toFixed(1),
          niren: +((c1 + c2) / starts * 100).toFixed(1),
          sanren: +((c1 + c2 + c3) / starts * 100).toFixed(1),
        };
      } else {
        // C: 率のみ → 回数を逆算
        e.rate = { win: rest[0], niren: rest[1], sanren: rest[2] };
        const outRate = rest[3];
        let starts = e.rate.win > 0 ? Math.round((w1 / e.rate.win) * 100) : 12;
        starts = Math.max(Math.max(w1, 1), Math.min(40, starts));
        e.seiseki = {
          win1: w1,
          win2: Math.max(0, Math.round(starts * (e.rate.niren - e.rate.win) / 100)),
          win3: Math.max(0, Math.round(starts * (e.rate.sanren - e.rate.niren) / 100)),
          out: Math.max(0, Math.round(starts * outRate / 100)),
        };
      }
    }
    // 成績欄: 着順(数字/丸数字/棄など) + 任意のB/決まり手/タイム、日付・場名はスキップ
    while (j < tokens.length && !tokens[j].match(profRe) && tokens[j] !== "並び予想") {
      const t = tokens[j];
      if (/^\d{1,2}\/\d{1,2}$/.test(t) || /^[぀-ヿ一-龥]{1,3}(G[1-3]|F[1-2]|GP)$/.test(t)) { j++; continue; }
      let place = null;
      if (/^[1-9]$/.test(t)) place = parseInt(t);
      else if (CIRC[t] != null) place = CIRC[t];
      else if (/^(棄|落|失|欠)$/.test(t)) { e.kiken = true; e.results.push({ place: null }); j++; continue; }
      if (place != null) {
        const res = { place };
        j++;
        while (j < tokens.length) {
          const u = tokens[j];
          if (u === "B") { res.b = true; j++; continue; }
          if (/^(逃|捲|差|マ)$/.test(u)) { res.k = u; j++; continue; }
          if (isFloat(u) && timeOk(parseFloat(u))) { res.t = parseFloat(u); j++; break; }
          break;
        }
        e.results.push(res);
        continue;
      }
      j++;
    }
    const times = e.results.map((r) => r.t).filter((v) => v != null);
    if (times.length) e.avgTime = times.reduce((a2, v) => a2 + v, 0) / times.length;
    const finished = e.results.filter((r) => r.place != null);
    if (finished.length) {
      e.recentRaces = finished.length;
      e.recentWinRate = finished.filter((r) => r.place === 1).length / finished.length;
    }
    if (e.prevScore != null) e.scoreDiff = +(e.score - e.prevScore).toFixed(2);
    entries.push(e);
    i = j - 1;
  }
  if (entries.length < 5) throw new Error("Gamboo出走データを" + entries.length + "名しか読み取れませんでした。表全体を含めてコピーしてください");

  // 並び予想: 「63・147・25」形式(middle point表記にも対応)。区切り不明ならすべて単騎にして手動修正に委ねる
  let linesArr = null;
  const ni = text.indexOf("並び予想");
  if (ni !== -1) {
    let seg = text.slice(ni + 4, ni + 120);
    const stop = seg.search(/情報元|注目/);
    if (stop !== -1) seg = seg.slice(0, stop);
    seg = seg.replace(/middle\s*point/gi, "・");
    const groups = seg.match(/[1-9]+/g);
    if (groups && groups.length) {
      const cars = entries.map((e) => e.car);
      const flat = groups.join("");
      const uniq = new Set(flat.split("").map(Number));
      if (flat.length === cars.length && uniq.size === cars.length) {
        linesArr = groups.map((g) => g.split("").map(Number));
      }
    }
  }
  if (!linesArr) linesArr = entries.map((e) => [e.car]);
  return { ...meta, entries, lines: linesArr, narabi: linesArr.flat() };
}

// 形式自動判別ディスパッチャ(WINTICKET / Gamboo基本出走データ)
// ---- kdreams(楽天Kドリームス)のレース詳細ページ用パーサー ----
// 目印は「府県/年齢/期別」の行(例: 静　岡/24/121)。そこから前後を読む。
//   -2行: 車番   -1行: 選手名
//   +1: 級班  +2: 脚質  +3: ギヤ  +4: 競走得点
//   +5..+10: S B 逃 捲 差 マ
//   +11..+14: 1着 2着 3着 着外
//   +15..+17: 勝率 2連対率 3連対率
// 並びは「並び予想」以降の「車番 + 先行/追込/押え先…」の列から復元する。
//   先行・押え先・自力系 = 新しいラインの先頭 / 追込 = 直前のラインに続く
function parseKdreams(text, trackNames) {
  const L = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const joined = L.join("\n");

  const meta = {};
  { let best = "", bi = Infinity;
    for (const n of trackNames || []) { const i = joined.indexOf(n); if (i !== -1 && i < bi) { bi = i; best = n; } }
    meta.place = best; }
  const mR = joined.match(/(\d{1,2})\s*R/);           meta.raceNo = mR ? mR[1] + "R" : "";
  const mG = joined.match(/[ＳＡＬSAL]級[^\n]{0,8}/);  meta.grade = mG ? mG[0].trim() : "";
  const mD = joined.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/); meta.date = mD ? mD[0] : "";
  const iSt = L.findIndex((x) => /^発走予定/.test(x));
  const mSt = iSt >= 0 ? (L[iSt].match(/(\d{1,2}):(\d{2})/) || (L[iSt + 1] || "").match(/^(\d{1,2}):(\d{2})$/)) : null;
  meta.startTime = mSt ? mSt[1].padStart(2, "0") + ":" + mSt[2] : "";
  meta.weather = ""; meta.windSpeed = null;   // kdreamsには無い(Gamboo版も同じ)

  const PROF = /^([^\/\s]{1,6}[\s　]?[^\/\s]{0,6})\/(\d{1,2})\/(\d{1,3})$/;
  const isNum = (s) => /^-?\d{1,3}(\.\d{1,2})?$/.test(s);
  const numOf = (s) => { const v = parseFloat(s); return isNaN(v) ? 0 : v; };

  const entries = []; const seen = new Set();
  for (let i = 0; i < L.length; i++) {
    const pm = L[i].match(PROF);
    if (!pm) continue;
    const car = parseInt(L[i - 2], 10);
    const name = L[i - 1];
    if (!(car >= 1 && car <= 9) || !name || isNum(name)) continue;
    if (seen.has(car)) break;                       // 2周目(別タブ)に入ったら終了
    const kl = L[i + 1] || "";                      // 級班
    if (!/^([SAL]\d|SS)$/.test(kl)) continue;   // SS(S級S班)を忘れると脇本・嘉永らが抜ける
    const kyakuRaw = L[i + 2] || "";                // 脚質
    if (!/^(逃|追|両|自|マ)$/.test(kyakuRaw)) continue;
    const nums = [];
    for (let j = i + 3; j < Math.min(L.length, i + 3 + 18) && nums.length < 18; j++) {
      if (!isNum(L[j])) break;
      nums.push(numOf(L[j]));
    }
    // H(ホーム回数)。WINTICKET から作った出走表(wt.js の cardText)だけ、数字の列の次に「H:回数」がある(2026-10-23〜)
    const hm = String(L[i + 3 + nums.length] || "").match(/^H:(\d{1,3})$/);
    // ★ギヤが2つ並ぶ選手がいる(ギヤ変更があると「前 今」の2つが出る)。
    //   位置決め打ちで score = nums[1] にすると2つ目のギヤ(3.9x)を競走得点として
    //   読んでしまう。実測で 13,421人中32人(0.24%)・1,896レース中32レース(1.7%)が
    //   得点3.9x になっており、その選手は評価が最下位に落ちて買い目が変わっていた。
    //   ギヤは 3.00〜4.50 の2桁小数、競走得点は実測 30〜121 で値域が重ならないので、
    //   位置ではなく値で見分ける。
    let g = 0;
    while (g < nums.length && nums[g] >= 3 && nums[g] <= 4.5) g++;
    const gear = g > 0 ? nums[g - 1] : null;        // 複数あるときは最後(=今回のギヤ)
    const n = nums.slice(g);                        // n[0]=得点, n[1]=S, n[2]=B, ...
    if (n.length < 14) continue;                    // 得点,S,B,逃,捲,差,マ,1着,2着,3着,着外,勝率,2連,3連 = 14
    const waku = isNum(L[i - 3]) ? parseInt(L[i - 3], 10) : null;
    seen.add(car);
    entries.push({
      waku, car, name, pref: pm[1].replace(/[\s　]/g, ""), grade: kl,
      age: parseInt(pm[2], 10), ki: pm[3] + "期",
      gear, score: n[0],
      S: n[1], B: n[2], H: n[2],                    // HはGamboo版と同じくBを流用(予想はこれで作ってある)。本当のHは home
      home: hm ? +hm[1] : null,                     // WINTICKET のH(Kドリームスの出走表には無いので null)
      kyaku: kyakuRaw === "両" ? "両" : kyakuRaw === "逃" ? "逃" : "追",
      k: { nige: n[3], makuri: n[4], sashi: n[5], mark: n[6] },
      seiseki: { win1: n[7], win2: n[8], win3: n[9], out: n[10] },
      rate: { win: n[11], niren: n[12], sanren: n[13] },
      prevScore: null, scoreDiff: 0, avgTime: null,
      recentWinRate: null, recentRaces: 0, kiken: false, comment: "",
    });
  }
  if (entries.length < 5) throw new Error("kdreams: 選手データを" + entries.length + "名しか読み取れませんでした");
  entries.sort((a, b) => a.car - b.car);

  // ---- 並び予想 ----
  // kdreams の並びは色付きチップで、ラインの切れ目は「中身が空のspan」。
  // fetch.js 側で「← 1 7 4・8 2・5 6 3」の1行に直してから渡している。
  // ブラウザからコピペした文字列は「← 1 7 4  8 2  5 6 3」(空白2個で区切り)。
  // 保険として「1 / 先行 / 7 / 追込 / …」と1行ずつ並ぶ形にも対応する。
  const ni = L.findIndex((x) => /並び予想/.test(x) && x.length <= 40);
  const linesArr = []; const narabi = [];
  // 競り: 「3 (5 4) (6 2)」のカッコ = 2人が同じ位置(番手など)を競る。seri = [[5,4],[6,2]](カッコの前が先)。
  //   ラインは今までどおりカッコを外した 3-5-4-6-2 のまま(2026-09-30。扱い方は hikitsugi §4-17)
  const seri = [];
  const pushCar = (c, cont) => {
    if (!(c >= 1 && c <= 9) || narabi.indexOf(c) >= 0) return;
    narabi.push(c);
    if (cont && linesArr.length) linesArr[linesArr.length - 1].push(c);
    else linesArr.push([c]);
  };
  if (ni >= 0) {
    const STOP = /^(レース評|さらに|【|※|投票|オッズ|結果)/;
    let raw = "";
    for (let j = ni; j < Math.min(L.length, ni + 6); j++) {
      const s = j === ni ? L[j].replace(/^[\s\S]*並び予想/, "") : L[j];   // 同じ行に続くこともある
      if (j > ni && STOP.test(s)) break;
      if ((s.match(/\d/g) || []).length >= 3) { raw = s; break; }
    }
    const ROLE = /(先行|押え先|押さえ先|単騎|追込|番手|マーク)/;
    const FOLLOW = /^(追込|番手|マーク|付)/;
    for (const m of (raw || "").matchAll(/[(（]\s*([1-9])\s+([1-9])\s*[)）]/g)) seri.push([+m[1], +m[2]]);
    if (raw && !ROLE.test(raw)) {
      // 記号や空白2個だけで区切られている表記
      for (const grp of raw.replace(/^[←→\s]+/, "").split(/ {2,}|[・･／\/|、]|　/)) {
        (grp.match(/\d/g) || []).map(Number).forEach((c, k) => pushCar(c, k > 0));
      }
    } else {
      // 役割つき(1行にまとまっている場合と、1行ずつ並んでいる場合の両方)
      const toks = raw
        ? raw.replace(/([1-9])/g, " $1 ").split(/\s+/).filter(Boolean)
        : L.slice(ni + 1, Math.min(L.length, ni + 60));
      for (let k = 0; k < toks.length; k++) {
        if (STOP.test(toks[k])) break;
        if (!/^[1-9]$/.test(toks[k])) continue;
        pushCar(parseInt(toks[k], 10), FOLLOW.test(toks[k + 1] || ""));
      }
    }
  }
  const known = new Set(linesArr.flat());
  for (const e of entries) if (!known.has(e.car)) linesArr.push([e.car]);   // 並びに出てこない車は単騎扱い
  return { ...meta, entries, lines: linesArr, narabi: narabi.length ? narabi : entries.map((e) => e.car), seri };
}

// kdreams は「府県/年齢/期別」の行(例: 静　岡/24/121)が選手数ぶん並ぶのが特徴。
// Gamboo / WINTICKET にはこの形が無いので、これで振り分けられる。
function looksKdreams(text) {
  if (/基本出走データ/.test(text)) return false;          // Gamboo は対象外
  if (!/並び予想/.test(text)) return false;                // kdreams には必ずある
  const re = /^[^\/\s]{1,6}[\s　]?[^\/\s]{0,6}\/\d{1,2}\/\d{1,3}$/;
  let n = 0;
  for (const l of String(text).split(/\r?\n/)) { if (re.test(l.trim())) n++; if (n >= 5) return true; }
  return false;
}

// ガールズ(全員が L級)なのに見出しの「Ｌ級」が無いとき grade を補う(2026-12-31〜・hikitsugi §4-88)。
//   Kドリームスはガールズの見出しに「級」の字が無く、grade が空 → A級として採点していた(2026-08-28〜10-22・11-15〜12-31)。選手の級班は L1 と書いてある
//   ★engine.js と index.html の両方にある。片方だけ直さないこと
function fixGirlsGrade(p) {
  const es = p && p.entries;
  if (es && es.length && es.every((e) => /^[LＬ]/.test(e.grade || "")) && !/ガールズ|[LＬ]級/.test(p.grade || "")) p.grade = "Ｌ級";
  return p;
}
function parseCard(text, trackNames) { return fixGirlsGrade(parseCardRaw(text, trackNames)); }
function parseCardRaw(text, trackNames) {
  // 判定の順序が大事: Gamboo → kdreams → WINTICKET。
  // Gamboo の生データにも「県/数字/数字」に見える行があるので、Gamboo を先に確かめる。
  const looksGamboo = /基本出走データ/.test(text) || (text.match(/\([^)]*\)\/\d{1,3}\/\d{1,3}/g) || []).length >= 5;
  if (looksGamboo) {
    try { return parseGamboo(text, trackNames); } catch (e) { /* fallback */ }
  }
  if (looksKdreams(text)) {
    try { return parseKdreams(text, trackNames); } catch (e) { /* fallback */ }
  }
  return parseWinticket(text, trackNames);
}

// ---- 買い目の判定(三連複・本命ラインの先頭3人) ----
// ★index.html にも同じ関数がある。片方だけ直すと表示と保存がズレるので必ず両方直すこと。
//   fetch.js がこれを呼んで races.json の plan に書き、アプリと自動投票が同じ判定を使う。
function f3PlanFrom(ranked, lines, opt) {
  if (!Array.isArray(ranked) || !ranked.length || !Array.isArray(lines)) return null;
  const cars = ranked.length;
  const l0 = lines.find((x) => Array.isArray(x) && x.includes(ranked[0]));
  // 競り(並び予想のカッコ): 本命ラインで2人が位置を競るときは、カッコの後の選手を外した「本線」から3人を選ぶ(hikitsugi §4-17)
  const seriHere = l0 && opt && Array.isArray(opt.seri) ? opt.seri.filter((q) => l0.includes(q[0]) && l0.includes(q[1])) : [];
  const l = seriHere.length ? l0.filter((c) => !seriHere.some((q) => q[1] === c)) : l0;
  if (!l || l.length < 3) return { cars, trio: null, hot: false, note: seriHere.length ? "本命ラインで2人が位置を競る(並び予想のカッコ)。本線が3人未満のため3連複の対象外。" : "本命ラインが3人未満のため3連複の対象外。" };
  const trio = [l[0], l[1], l[2]];
  const rankSum = trio.reduce((a, c) => a + (ranked.indexOf(c) + 1), 0);
  const ticket = trio.slice().sort((a, b) => a - b).join("=");
  // 実測値は 2026-09-21 時点の history.json(44,787R) と odds-*.json で測り直したもの。
  //   9車系      2,252R 回収107.3% 的中17.8%   / うち5〜15倍 1,068R 113.0%
  //   7車(帯なし) 4,395R 回収 96.1% 的中17.2%  ← オッズを見ずに買うとマイナス
  //   7車 4〜15倍 2,535R 回収102.3% 的中14.8% (+5,800円)
  //   7車 帯外    1,860R 回収 87.7% 的中20.5% (-22,930円)
  // needOdds: 買う前にオッズを確認しないと成立しない買い目かどうか。
  //   9車系は帯を外しても102%台で成立するが、7車は帯が生命線なので true。
  const o = { cars, trio, rankSum, ticket, hot: false, roi: 85.7, hitRate: 29.4, oddsHint: "", note: "", needOdds: false, bandLo: null, bandHi: null, bandNote: "" };
  const solo = lines.filter((x) => Array.isArray(x) && x.length === 1).length;
  if (cars >= 8 && solo >= 2) {
    // 単騎が2人以上いる9車立ては隊列が読めず、実測61.5%(226R・前半57%→後半65%)。対象外にする。
    o.roi = 61.5; o.hitRate = 13.7;
    o.note = "9車立てだが単騎が" + solo + "人。隊列が読めず実測 回収61.5%(226R)。見送り推奨。";
  } else if (cars >= 8) {
    o.hot = true; o.roi = 107.3; o.hitRate = 17.8;
    o.oddsHint = "オッズ5〜15倍ならさらに良い(実測113.0%)。";
    o.bandNote = "オッズを見ずに買っても実測 回収107.3%(2,252R)。5〜15倍に絞ると113.0%(1,068R)。";
    o.note = "9車立て・単騎1人以下。市場がライン決着を過小評価。実測 回収107.3%(2,252R・的中17.8%)。";
  } else if (cars === 7) {
    // 2026-11-23〜(hikitsugi §4-63): 7車立ては本命ライン3人を全部🔥にする(評価順位の合計12以上だけ、はやめた)。
    //   買うのは「2人だけ来る組」(3人のうち2人を含むほかの組)の人気が少ない(hots2.js の RULE7・下から3分の1)ときだけ。
    //   ★2026-11-23(hikitsugi §4-65): 倍率は 9〜15倍だけ(確定オッズ)。締切前の倍率で買うときは 10〜15倍(hots2.js の BAND7。確定までに1〜2割下がるぶん)。
    //     bandLo/bandHi は買うとき(締切前の倍率)の帯。2022〜2026/10(確定オッズ・競りなし): 少ない・9〜15倍 2,447点 105.0%(82/114/114/110/106%)
    //     / 少ない・4〜15倍 8,249点 99.7%。買うときの倍率でまねると約103%。既定では買わない
    o.hot = true; o.roi = 105.0; o.hitRate = 9.4;
    o.needOdds = true; o.bandLo = 10; o.bandHi = 15;
    o.oddsHint = "締切前の倍率が10〜15倍(確定ではおよそ9〜15倍。本命ラインの番手か3番手が地元なら5〜15倍・hots2.js の BAND7L・§4-72)で、2人だけ来る組の人気が少ないときだけ買う。";
    o.bandNote = "確定9〜15倍で2人だけ来る組が少ない 実測105.0%(2,447点) / 4〜15倍で少ない 99.7%(8,249点)。";
    o.note = "7車立て・本命ライン3人(評価順位の合計" + rankSum + ")。確定オッズ9〜15倍・2人だけ来る組が少ないときだけで実測 回収105.0%(2,447点)。";
  } else {
    o.roi = cars === 6 ? 79.1 : 85.7; o.hitRate = cars === 6 ? 34.2 : 29.4;
    o.note = cars + "車立て。実測 回収" + o.roi + "%で長期はマイナス。";
  }
  // S級S班(SS)がいるレース(ほぼG級)の🔥9車は5年で約68%(444R・的中9.1%。2022 101% / 2023 42% / 2024 30% / 2025 82% / 2026 99%)。
  //   🔥の5年の成績(103/103/103/132/103%)は、SS の選手を読み飛ばしていたためこれらを含まずに測ったもの。同じ条件に揃えて見送る(hikitsugi §4-13)
  // 競りのラインの本線3人(先頭-カッコの前-その次)は、競る2人を両方入れる組(的中5%・回収52%)よりずっと当たる。
  //   2022〜2026/9(番手を競る形 1,672R・ほぼ7車): 的中22.8%・回収100%(128/110/71/96/84%)。7車以下の4〜15倍は 737R 的中17.9%・回収122%
  //   (172/124/71/145/75%)。9車は79R 回収41%。年で大きくばらつくので🔥にはしない(参考表示だけ)
  if (seriHere.length) {
    o.hot = false; o.oddsHint = ""; o.bandNote = ""; o.needOdds = false; o.bandLo = o.bandHi = null;
    o.roi = cars >= 8 ? 41 : 100; o.hitRate = cars >= 8 ? 6.3 : 22.8;
    o.note = "本命ラインで2人が位置を競る(並び予想のカッコ)。3連複は競る2人の片方(カッコの後)を外した本線の3人。" +
      (cars >= 8 ? "9車立ては実測 回収41%(79R)。" : "5年で的中23%・回収100%(1,672R)、4〜15倍は的中18%・回収122%だが年でばらつく(71〜172%)ので参考(🔥にはしない)。");
  }
  if (opt && opt.ss && o.hot && cars >= 8) {
    o.hot = false; o.roi = 67.7; o.hitRate = 9.1;
    o.oddsHint = ""; o.bandNote = "";
    o.note = "S級S班がいるレース。🔥の成績が悪い(5年で約68%・444R)ので見送り。";
  }
  return o;
}

// ---- 競走得点の日次ログ(scores.json)から「前回開催の得点」を復元する ----
// Kドリームスの出走表には前得点が無く、移行後は scoreDiff が常に0だった。
// scorelog.js が貯めた日次の得点から前回開催の得点を引き当てて埋める。
//
// なぜ「前日」ではなく「前回開催」か:
//   実測(8/28〜9/21、11,126組)では同じ開催中(間隔2日以内)の99.7%が同じ得点で、
//   更新は開催をまたぐときに起きる。前日差を使うとほぼ常に0になる。
//   開催をまたぐ差は 5〜95%で ±1.1〜1.2 で、predict のクリップ幅 ±1.5 と同じ桁。
function prevMeetScore(log, d8) {
  if (!Array.isArray(log) || !log.length || !d8) return null;
  const toT = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  const gapDays = (a, b) => Math.round((toT(b) - toT(a)) / 86400000);
  let cur = d8;
  for (let i = log.length - 1; i >= 0; i--) {
    const d = log[i][0];
    if (d >= d8) continue;                          // 当日以降は見ない
    if (gapDays(d, cur) <= 2) { cur = d; continue; } // 同じ開催の続き(3日制なので2日以内)
    return log[i][1];                                // 開催が変わった = 前回開催の得点
  }
  return null;
}

// p.entries に prevScore / scoreDiff を埋める。埋めた人数を返す。
// scores が無ければ何もしない(従来どおり scoreDiff は0のまま)。
// 既に prevScore が入っている Gamboo 由来のエントリには触らない。
function applyScoreLog(p, scores) {
  if (!p || !Array.isArray(p.entries) || !scores || !scores.riders) return 0;
  const m = String(p.date || "").match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const d8 = m ? m[1] + m[2].padStart(2, "0") + m[3].padStart(2, "0") : null;
  if (!d8) return 0;
  let n = 0;
  for (const e of p.entries) {
    if (e.prevScore != null || !e.name || !e.ki || !(e.score > 0)) continue;
    const prev = prevMeetScore(scores.riders[e.name + "|" + String(e.ki).replace(/期$/, "")], d8);
    if (prev == null) continue;
    e.prevScore = prev;
    e.scoreDiff = +(e.score - prev).toFixed(2);
    n++;
  }
  return n;
}

// ---- 記事014: クラス×バンク長別の決まり手(2017/5〜2019/4実測) ----
// CLS_K[バンク長][クラス] = 1着決まり手 [逃げ,捲り,差し] %
const CLS_K = {
  33:  { s: [16.1, 44.4, 39.3], a12: [24.0, 37.1, 38.9], challenge: [41.8, 30.6, 27.5], girls: [34.2, 50.0, 15.6] },
  400: { s: [13.1, 36.4, 50.3], a12: [18.7, 34.1, 47.0], challenge: [35.4, 29.8, 34.6], girls: [24.4, 48.2, 27.3] },
  500: { s: [10.2, 30.1, 59.5], a12: [13.7, 31.2, 55.1], challenge: [32.5, 28.3, 39.0], girls: [24.0, 41.1, 34.9] },
};
// 全クラス混合の基準値(場別データとの差分=その場のクセ を求めるため)
const BASE_K = { 33: [30.9, 31.9, 37.1], 400: [24.0, 29.2, 46.7], 500: [21.5, 25.6, 52.8] };
// COND2[バンク長][クラス] = 1着決まり手別の2着決まり手分布 {n:1着逃げ時, m:1着捲り時, s:1着差し時} 各[逃,捲,差,マーク]%
const COND2 = {
  33: { s: { n: [0.6, 10.9, 27.4, 61.2], m: [8.0, 13.4, 27.2, 51.4], s: [34.1, 29.4, 20.2, 16.3] },
        a12: { n: [0.5, 8.2, 21.1, 70.2], m: [10.5, 13.0, 25.3, 51.2], s: [36.4, 26.1, 22.4, 15.1] },
        challenge: { n: [2.1, 7.2, 20.6, 70.2], m: [20.2, 11.4, 21.1, 47.3], s: [50.9, 18.6, 15.4, 15.1] },
        girls: { n: [6.0, 11.9, 7.5, 74.6], m: [28.1, 15.8, 11.7, 44.4], s: [52.5, 19.7, 6.6, 21.3] } },
  400: { s: { n: [0.8, 9.8, 29.7, 59.6], m: [7.3, 12.5, 32.3, 47.9], s: [23.5, 28.2, 31.4, 16.9] },
        a12: { n: [0.8, 8.5, 27.4, 63.3], m: [9.6, 11.8, 31.5, 47.1], s: [26.9, 23.6, 29.9, 19.6] },
        challenge: { n: [1.5, 7.3, 25.2, 66.0], m: [18.2, 11.7, 27.0, 43.0], s: [38.9, 18.6, 23.2, 19.3] },
        girls: { n: [3.5, 12.1, 23.4, 61.0], m: [18.5, 18.2, 14.3, 49.0], s: [24.4, 37.2, 12.9, 25.5] } },
  500: { s: { n: [2.0, 5.1, 37.8, 55.1], m: [8.0, 7.6, 35.0, 49.5], s: [14.4, 24.0, 41.5, 20.1] },
        a12: { n: [0.4, 7.9, 32.2, 59.5], m: [8.8, 8.4, 39.5, 43.2], s: [17.9, 17.1, 44.5, 20.5] },
        challenge: { n: [0.0, 4.5, 28.7, 66.9], m: [23.4, 12.0, 27.4, 37.2], s: [25.9, 18.8, 34.1, 21.2] },
        girls: { n: [2.4, 9.5, 21.4, 66.7], m: [8.3, 11.1, 13.9, 66.7], s: [26.2, 26.2, 18.0, 29.5] } },
};

// ---- 記事029: S級戦・7車立ての特徴(2020/7〜9実測・400バンク) ----
// 7車立て補正係数(記事014のクラス基準値に乗じる): S級・A12は7車だと逃げ増・捲り減
const SEVEN_ADJ = { s: [1.31, 0.79, 1.07], a12: [1.29, 0.88, 0.97] };
// ラインパターン別特徴(S級7車400バンク実測): freq出現率, backバック取得ライン1着率, win[先頭,番手,3番手以降/単騎]1着率, sujiスジ率, kind 2分=先行有利/3分=捲り有利
const LP = {
  "3-2-2":   { freq: 62.8, back: 56.4, win: [50.8, 47.1, 2.1],  suji: 54.7, kind: "3分" },
  "3-3-1":   { freq: 13.3, back: 67.1, win: [33.8, 54.2, 12.0], suji: 59.2, kind: "2分" },
  "2-2-2-1": { freq: 8.5,  back: 45.5, win: [50.6, 40.7, 8.8],  suji: 35.2, kind: "3分" },
  "3-2-1-1": { freq: 6.6,  back: 55.7, win: [44.3, 41.4, 14.3], suji: 48.6, kind: "2分" },
  "4-3":     { freq: 5.3,  back: 73.2, win: [39.3, 48.2, 12.5], suji: 66.1, kind: "2分" },
};
const LP_SOFT = 0.7; // S級7車の実測を他クラスへ適用する際の減衰係数
// クラス×車立ての配当中央値(2車単/3連単) 記事029
const CLASS_PAYOUT = { s9: [1740, 9140], s7: [1205, 4540], a12_7: [990, 4020], ch7: [645, 2595] };

// ---- 記事027: バック取得ラインの予測(2017/5〜2020/4実測・ロジスティック回帰) ----
// LOGIT[key] = [x1:先頭の直近B数(21走換算), x2:同H数, x3:ライン長, x4:G指数値(得点の中央値差), x5:番手が年上, 定数]
// x4はチャレンジのみ先頭選手、他は番手選手の値を使う
const LOGIT = {
  s:      [0.113, 0.050, 0.556, 0.051, -0.021, -3.416],
  a12_9:  [0.111, 0.047, 0.671, 0.053, -0.051, -3.764],
  a12_7:  [0.110, 0.064, 0.815, 0.067,  0.046, -3.784],
  ch:     [0.063, 0.085, 0.902, 0.131, -0.090, -4.112],
};
// バック取得ラインの実測成績 BK[key].head/second = [[33勝率,33連対],[400勝率,400連対],[500勝率,500連対]]
const BK = {
  s:     { head: [[27.58, 49.49], [19.72, 38.30], [18.28, 33.46]], second: [[26.00, 50.97], [28.30, 50.05], [24.97, 44.79]] },
  a12_9: { head: [[32.85, 54.14], [24.57, 42.99], [17.36, 33.43]], second: [[25.17, 51.02], [25.33, 48.63], [22.84, 44.85]] },
  a12_7: { head: [[39.85, 62.60], [30.48, 52.22], [26.83, 46.33]], second: [[25.84, 57.46], [25.58, 52.77], [22.78, 48.65]] },
  ch:    { head: [[52.82, 72.67], [44.68, 65.07], [44.29, 63.96]], second: [[17.22, 50.31], [17.80, 47.59], [17.47, 46.26]] },
};
const bkKey = (klass, nCars) => klass === "challenge" ? "ch" : klass === "s" ? "s" : nCars >= 8 ? "a12_9" : "a12_7";

// ラインのバック取得確率(研究所回帰式)
function backProb(line, byCar, klass, nCars, medianScore) {
  if (line.length < 2) return null;
  const head = byCar[line[0]], second = byCar[line[1]];
  const st = head.seiseki, starts = st.win1 + st.win2 + st.win3 + st.out;
  const x1 = Math.min(21, starts > 0 ? (head.B / starts) * 21 : 0);
  const x2 = Math.min(21, starts > 0 ? (head.H / starts) * 21 : 0);
  const x3 = line.length;
  const gTarget = klass === "challenge" ? head : second;
  const x4 = gTarget.score - medianScore;
  const x5 = second.age > head.age ? 1 : 0;
  const c = LOGIT[bkKey(klass, nCars)];
  const z = c[0] * x1 + c[1] * x2 + c[2] * x3 + c[3] * x4 + c[4] * x5 + c[5];
  return 1 / (1 + Math.exp(-z));
}

function detectKlass(grade) {
  const g = grade || "";
  if (/ガールズ|[LＬ]級/.test(g)) return "girls";
  if (/チャレンジ|[AＡ]級チ/.test(g)) return "challenge";
  if (/[SＳ]級/.test(g)) return "s";
  return "a12";
}

// ---------- 採点モデル ----------
// bank: [周長,直線,カント,ドーム,雨率,風率,逃%,捲%,差%,2着マ%,スジ率,力率,先頭1着%,番手1着%,3番手2着%,単騎1着%,3連単平均]
function predict(parsed, bank, trackName, learnW) {
  const es = parsed.entries;
  const byCar = {}; es.forEach((e) => (byCar[e.car] = e));
  const b = bank || [400, 54.1, 31.9, 0, 10, 6, 24, 29.2, 46.7, 40.6, 53.3, 27, 54.4, 38.7, 9.3, 3.8, 14000];
  const [, , , dome, , windRate, bNige, bMakuri, bSashi, bMark, suji, chikara, hL1, hL2, , hTanki, p3avg] = b;
  const klass = detectKlass(parsed.grade);
  const lines = klass === "girls" ? es.map((e) => [e.car]) : parsed.lines;

  // 記事014: クラス×バンク長の基準決まり手に「その場のクセ(全クラス平均との差)」を上乗せした実効決まり手
  const lenKey = (b[0] || 400) < 400 ? 33 : (b[0] || 400) > 400 ? 500 : 400;
  const base = BASE_K[lenKey];
  let cls = CLS_K[lenKey][klass];
  // 記事029: S級・A12は7車立てだと逃げ増・捲り減(基準値に補正係数を乗じて正規化)
  if (es.length <= 7 && SEVEN_ADJ[klass]) {
    const adj = SEVEN_ADJ[klass];
    const t0 = [cls[0] * adj[0], cls[1] * adj[1], cls[2] * adj[2]];
    const tSum = t0[0] + t0[1] + t0[2];
    cls = [t0[0] / tSum * 100, t0[1] / tSum * 100, t0[2] / tSum * 100];
  }
  // 記事029: ラインパターン(2分戦=先行有利/3分戦=捲り有利)
  const patStr = [...parsed.lines].map((l) => l.length).sort((x, y) => y - x).join("-");
  const lp = klass !== "girls" ? LP[patStr] : null;
  const lpKimarite = lp ? (lp.kind === "2分" ? [1 + 0.10 * LP_SOFT, 1 - 0.10 * LP_SOFT, 1] : [1 - 0.08 * LP_SOFT, 1 + 0.10 * LP_SOFT, 1]) : [1, 1, 1];
  const devN = bNige - base[0], devM = bMakuri - base[1], devS = bSashi - base[2];
  let effRaw = [Math.max(2, (cls[0] + devN) * lpKimarite[0]), Math.max(2, (cls[1] + devM) * lpKimarite[1]), Math.max(2, (cls[2] + devS) * lpKimarite[2])];
  const effSum = effRaw[0] + effRaw[1] + effRaw[2];
  const eff = { n: effRaw[0] / effSum * 100, m: effRaw[1] / effSum * 100, s: effRaw[2] / effSum * 100 };
  const cond2 = COND2[lenKey][klass];
  const isRain = /雨|雪/.test(parsed.weather || "");

  // 役割(先頭/番手/3番手〜/単騎)
  const role = {};
  lines.forEach((line) => line.forEach((c, idx) => {
    role[c] = line.length === 1 ? "単騎" : idx === 0 ? "先頭" : idx === 1 ? "番手" : "3番手";
  }));

  // 主導権(バック取得予測)ライン: 記事027のロジスティック回帰式で各ラインのPbkを算出
  const nCars = es.length;
  const sortedPts = es.map((x) => x.score).sort((a, b2) => a - b2);
  const medianScore = sortedPts.length % 2 ? sortedPts[(sortedPts.length - 1) / 2]
    : (sortedPts[sortedPts.length / 2 - 1] + sortedPts[sortedPts.length / 2]) / 2;
  const backProbs = [];
  // 競り: カッコの後の選手は本線から外れるので、バック取得予測のライン人数に数えない(hikitsugi §4-17)
  const seriBack = new Set(klass !== "girls" && Array.isArray(parsed.seri) ? parsed.seri.map((q) => q[1]) : []);
  lines.forEach((line) => {
    const p = backProb(line.filter((c) => !seriBack.has(c)), byCar, klass, nCars, medianScore);
    if (p != null) backProbs.push({ line, p });
  });
  backProbs.sort((x, y) => y.p - x.p);
  const leadLine = backProbs.length ? backProbs[0].line : null;
  const backBalanced = backProbs.length >= 2 && (backProbs[0].p - backProbs[1].p) < 0.05;
  const bkT = BK[bkKey(klass, nCars)];
  const bankIdx = (b[0] || 400) < 400 ? 0 : (b[0] || 400) > 400 ? 2 : 1;
  const baseWin = 100 / nCars;

  // 競り(並び予想のカッコ。parsed.seri = [[カッコの前, 後], ...])。hikitsugi §4-17
  //   番手が競り合うので前の先行は自分のペースで行ける: 競りのラインの先頭は1着 61〜69%・3着内 86〜89%(ふつうの先頭は21%・48%。2022〜2026/9)。
  //   競る2人は3着内 カッコの前 約42%・後 約26%(ふつうの番手 47%)。カッコを外して5人ラインとして採点すると、
  //   競る選手に番手の加点が付いて◎になり(2,060R中497R)、その◎の1着は17%しかなかった。
  //   評価点に 先頭 +20・競る2人 -10 を足すと ◎の1着 2022 51→66 / 2023 59→69 / 2024 59→65 / 2025 54→62 / 2026 47→67%(係数は2025年で決めた)
  const seriAdj = {};
  if (klass !== "girls" && Array.isArray(parsed.seri)) for (const p of parsed.seri) {
    const ln = lines.find((l) => l.includes(p[0]));
    if (!ln) continue;
    if (!p.includes(ln[0])) seriAdj[ln[0]] = 20;
    p.forEach((c) => { seriAdj[c] = -10; });
  }

  // 捲り脅威(主導権ライン外の自力)
  let threat = null, threatV = -1;
  es.forEach((e) => {
    if (leadLine && leadLine.includes(e.car)) return;
    const v = e.k.makuri * 2 + e.k.nige + (e.kyaku !== "追" ? 2 : 0) + e.B * 0.5;
    if ((role[e.car] === "先頭" || role[e.car] === "単騎") && v > threatV) { threatV = v; threat = e; }
  });

  // 記事048: 直近3場所勝率60%以上は得点に+0.1〜3.0点、得点の現/前トレンドも微補正して実力順位を判定
  const hotOf = {}, adj048 = {};
  es.forEach((e) => {
    let hot = 0, trend = 0;
    if (e.recentWinRate != null && e.recentRaces >= 3 && e.recentWinRate >= 0.6)
      hot = Math.min(3, 0.1 + (e.recentWinRate - 0.6) * 7);
    if (e.scoreDiff) trend = Math.max(-1.5, Math.min(1.5, e.scoreDiff)) * 0.6;
    hotOf[e.car] = hot; adj048[e.car] = hot + trend;
  });
  const ptRank = [...es].sort((a, b2) => (b2.score + (adj048[b2.car] || 0)) - (a.score + (adj048[a.car] || 0))).map((x) => x.car);
  const timed = es.filter((e) => e.avgTime != null);
  const fieldAvgTime = timed.length ? timed.reduce((a2, e) => a2 + e.avgTime, 0) / timed.length : null;

  const scores = es.map((e) => {
    const st = e.seiseki, starts = st.win1 + st.win2 + st.win3 + st.out;
    const d = { n: e.k.nige, m: e.k.makuri, s: e.k.sashi, mk: e.k.mark };
    const dSum = d.n + d.m + d.s + d.mk || 1;

    const rk = ptRank.indexOf(e.car);
    let ptScore = es.length > 1 ? (22 * (es.length - 1 - rk)) / (es.length - 1) : 11;
    if (klass === "girls") ptScore *= 1.25; // 記事048: ガールズは実力(得点)寄与が約70%

    const shrink = Math.min(1, starts / 10);
    const rateS = (e.rate.win * 0.5 + e.rate.niren * 0.3 + e.rate.sanren * 0.2) / 100;
    const outPen = starts > 0 ? st.out / starts : 0.5;
    let form = (rateS * 26 + (1 - outPen) * 8) * shrink + 13 * (1 - shrink);
    if (e.avgTime != null && fieldAvgTime != null && timed.length >= es.length / 2)
      form += Math.max(-3, Math.min(3, (fieldAvgTime - e.avgTime) * 6)); // 直近平均上がりの相対評価

    const wins = (Math.min(st.win1, 8) / 8) * 10;

    const fit = ((d.n / dSum) * eff.n + (d.m / dSum) * eff.m + (d.s / dSum) * eff.s + (d.mk / dSum) * bMark) / 100 * 32
      * (0.5 + 0.5 * Math.min(dSum, 8) / 8);

    const r = role[e.car];
    let pos = r === "先頭" ? hL1 * 0.22 : r === "番手" ? hL2 * 0.28 : r === "単騎" ? hTanki * 2.2 : 5.5;
    // バック取得予測ラインへのボーナス(記事027の実測勝率と全選手平均勝率の差でスケール)
    // 記事029: パターンによりバック取得の有利度が変わる(4-3:73.2%〜2-2-2-1:45.5%、全体58.9%)
    const lpBkScale = lp ? 1 + (lp.back / 58.9 - 1) * LP_SOFT : 1;
    const bkBonusFor = (line, factor) => {
      if (!line || !line.includes(e.car)) return 0;
      let v = 0;
      if (r === "先頭") v = (bkT.head[bankIdx][0] - baseWin) * 0.16 * factor * lpBkScale + devN * 0.2;
      if (r === "番手") v = (bkT.second[bankIdx][0] - baseWin) * 0.16 * factor * lpBkScale + devS * 0.15;
      if (r === "3番手") v = 1.5 * factor;
      // パターン別の先頭/番手の1着率差(S級7車実測、全体47.3/47.2)を微反映
      if (lp && r === "先頭") v += (lp.win[0] - 47.3) * 0.05 * LP_SOFT;
      if (lp && r === "番手") v += (lp.win[1] - 47.2) * 0.05 * LP_SOFT;
      return v;
    };
    pos += bkBonusFor(leadLine, 1);
    if (backBalanced && backProbs[1]) pos += bkBonusFor(backProbs[1].line, 0.6);
    // 記事029: 3-3-1/3-2-1-1/4-3型は「3番手以降・単騎」の1着が12〜14%と紛れが出やすい
    if (lp && (r === "3番手" || r === "単騎")) pos += (lp.win[2] - 5.5) * 0.15 * LP_SOFT;
    if (threat && threat.car === e.car) pos += 2.5 + devM * 0.2;
    // 記事014: 風速と逃げ率は負の相関(-0.42)。当日風3m以上で先頭を段階減点、風の強い場は影響増幅
    if (!dome && (parsed.windSpeed || 0) >= 3 && r === "先頭") {
      pos -= Math.min(4, parsed.windSpeed - 2) * 0.8 * (windRate >= 12 ? 1.5 : 1);
    }
    // 記事014: 雨天はA級(A12・チャレンジ)に限り先行やや有利(S級は逆に不利傾向のため加点なし)
    if (!dome && isRain && (klass === "a12" || klass === "challenge") && r === "先頭") pos += 0.8;

    if (klass === "girls") pos *= 0.75; // 記事048: ガールズは展開寄与が小さい
    pos += seriAdj[e.car] || 0;   // 競り(上の seriAdj)
    const sB = Math.min(e.S, 9) / 9 * 3;

    let gap = 0;
    if (rk <= 1 && e.rate.win < 10) gap -= 5;
    if (rk <= 1 && st.win1 === 0) gap -= 3;

    // 学習補正(learn.jsがweights.jsonに出力した実測ベースのボーナス)
    let lw = 0;
    if (learnW) {
      const posKey = r === "先頭" ? "head" : r === "番手" ? "second" : r === "単騎" ? "tanki" : "third";
      if (learnW.posBonus && learnW.posBonus[posKey]) lw += learnW.posBonus[posKey];
      const ki = parseInt(e.ki) || 0;
      const kb = ki >= 121 ? "期121+(若手)" : ki >= 111 ? "期111-120" : ki >= 100 ? "期100-110" : ki > 0 ? "期99以下(ベテラン)" : null;
      if (kb && learnW.kiBonus && learnW.kiBonus[kb]) lw += learnW.kiBonus[kb];
      const a = e.age || 0;
      const ab = a > 0 && a <= 23 ? "23歳以下" : a <= 27 && a > 0 ? "24-27歳" : a <= 35 && a > 0 ? "28-35歳" : a > 35 ? "36歳以上" : null;
      if (ab && learnW.ageBonus && learnW.ageBonus[ab]) lw += learnW.ageBonus[ab];
      // 位置×年齢の交互作用(learn.js が「3着以内率」で学習した残差)。
      // 位置と年齢を別々に足すだけでは表せない組み合わせがある。実測の乖離(3着以内):
      //   単騎 28-35歳 +1.8pt / 単騎 50歳〜 -11.6pt   ← 単騎は年齢で真逆
      //   先頭 〜23歳   +4.2pt / 先頭 44歳〜   -8.1pt   ← 高齢の先行役は先行しきれない
      const a6 = a > 0 ? (a <= 23 ? "〜23" : a <= 27 ? "24-27" : a <= 35 ? "28-35" : a <= 43 ? "36-43" : a <= 49 ? "44-49" : "50〜") : null;
      if (a6 && learnW.posAgeBonus && learnW.posAgeBonus[posKey + "|" + a6]) lw += learnW.posAgeBonus[posKey + "|" + a6];
    }
    const total = ptScore + form + wins + fit + pos + sB + gap + lw;
    return { car: e.car, name: e.name, total, br: { 得点: ptScore, 調子: form, 勝ち星: wins, 適性: fit, 位置: pos, S: sB, 乖離: gap, 学習: +lw.toFixed(1) }, role: r };
  }).sort((a, b2) => b2.total - a.total);
  // 前受け(front.js)を評価点に足す(hikitsugi §4-18)。ラインの全員に「重み × そのラインの前受け確率」。重みは隊形で変える
  //   2分戦 40・3分戦以上 25(2022〜2024年で決めて 2025〜2026年で確認)。上位3人の3連複の的中 2分戦 14→22%・3分戦 13→15%・4分戦 6→8%、◎の1着はほぼ同じ
  //   🔥(9車5〜15倍) 5年で回収 108.6→111.2%。前受けの確率は足す前の評価順位で計算する(front.js はその順位で作った)
  //   rankBase(足す前の順位)は モデルD(evd.js の er)にそのまま使う(足した順位で作り直すと D は悪くなった)
  const rankBase = {}; scores.forEach((s, i) => { rankBase[s.car] = i + 1; s.totalBase = s.total; });
  let front = null;
  if (klass !== "girls" && typeof FRONT !== "undefined" && FRONT) {
    try { front = FRONT.probs(lines, FRONT.fromEntries(es, rankBase)); } catch (e) { front = null; }
  }
  if (front) {
    const nMulti = lines.filter((l) => l.length >= 2).length;
    const wF = nMulti === 2 ? 40 : nMulti >= 3 ? 25 : 0;
    if (wF) {
      lines.forEach((l, i) => l.forEach((c) => {
        const s = scores.find((x) => x.car === c);
        if (s) { const v = wF * front[i]; s.total += v; s.br.位置 += v; }
      }));
      scores.sort((a, b2) => b2.total - a.total);
    }
  }
  const totalOf = {}; scores.forEach((s) => (totalOf[s.car] = s.total));

  // ---- レース形態(二分戦/三分戦/四分戦)とライン人気順(スコア代用) ----
  const multi = lines.filter((l) => l.length >= 2);
  const formation = multi.length;
  const rankedLines = [...multi].sort((x, y) => Math.max(...y.map((c) => totalOf[c])) - Math.max(...x.map((c) => totalOf[c])));
  const topIsTanki = scores.length && role[scores[0].car] === "単騎";
  const group = GROUP_A.has(trackName) ? "A" : "B";
  const gi = group === "A" ? 0 : 2;
  const simTable = SIM[Math.min(Math.max(formation, 2), 4)];
  const sujiPlan = [];
  if (klass !== "girls" && formation >= 2 && formation <= 4 && !topIsTanki && simTable) {
    rankedLines.forEach((l, i) => {
      const row = simTable[i + 1]; if (!row) return;
      sujiPlan.push({
        rank: i + 1, line: l, ticket: l[0] + "-" + l[1],
        hit: row.o[gi], roi: row.o[gi + 1], hitAll: row.o[4], roiAll: row.o[5],
        uraRoi: row.u[gi + 1],
        grade: row.o[gi + 1] >= 90 ? "妙味" : row.o[gi + 1] >= 75 ? "標準" : "低",
      });
    });
  }

  // 印
  const MARKS = ["◎", "○", "▲", "△", "×", "注"];
  const marks = scores.slice(0, Math.min(6, scores.length)).map((s, i) => {
    const e = byCar[s.car];
    const reasons = [];
    const brTop = Object.entries(s.br).filter(([k]) => k !== "乖離").sort((a, b3) => b3[1] - a[1]).slice(0, 2).map(([k]) => k);
    if (brTop.includes("得点")) reasons.push("得点上位");
    if (hotOf[s.car] >= 0.5) reasons.push("直近勝率" + (e.recentWinRate * 100).toFixed(0) + "%の急上昇(研究所048:得点+" + hotOf[s.car].toFixed(1) + "点相当)");
    if (brTop.includes("調子") || brTop.includes("勝ち星")) reasons.push(`直近好調(1着${e.seiseki.win1}回/勝率${e.rate.win}%)`);
    if (brTop.includes("適性")) reasons.push("脚質がこのバンク向き");
    if (brTop.includes("位置")) reasons.push(s.role === "番手" ? "有利な番手" : s.role === "先頭" ? "主導権濃厚" : s.role === "単騎" ? "単騎自在" : "位置有利");
    if (s.br.乖離 < 0) reasons.push("※得点の割に直近勝ち星なく過信禁物");
    if (leadLine && leadLine[0] === s.car) reasons.push("先行力最上位");
    if (klass === "challenge" && s.role === "先頭") reasons.push("チャレンジ戦は押し切り最多");
    if (threat && threat.car === s.car) reasons.push("捲り一撃");
    return { mark: MARKS[i], car: s.car, name: s.name, reason: [...new Set(reasons)].slice(0, 3).join("・"), role: s.role };
  });

  // 展開文
  const lh = leadLine ? byCar[leadLine[0]] : null;
  const l2 = leadLine && leadLine[1] ? byCar[leadLine[1]] : null;
  const parts = [];
  if (lh && backProbs.length) {
    const pb = (backProbs[0].p * 100).toFixed(0);
    parts.push(`バック取得予測は[${leadLine.join("")}]ライン(確率${pb}%・研究所回帰式)。先頭${lh.car}番${lh.name}${l2 ? `、番手${l2.car}番${l2.name}は${eff.s >= 40 ? "このクラス実効差し比率" + eff.s.toFixed(0) + "%の展開では絶好の位置" : "1着逃げ時の2着マーク率" + cond2.n[3].toFixed(0) + "%と残り目十分"}` : ""}。`);
    if (backBalanced) parts.push(`ただし[${backProbs[1].line.join("")}]ラインと確率が均衡(差5%未満)しており、主導権争いで荒れる可能性あり。`);
  } else if (lh) {
    parts.push(`主導権は${lh.car}番${lh.name}のラインが最有力。`);
  }
  if (klass !== "girls" && Array.isArray(parsed.seri) && parsed.seri.length) {
    const done = new Set();
    parsed.seri.forEach((q) => {
      const ln = lines.find((l) => l.includes(q[0]));
      if (!ln || done.has(ln[0]) || !byCar[ln[0]]) return;
      done.add(ln[0]);
      const qs = parsed.seri.filter((x) => ln.includes(x[0]));
      const nm = (c) => c + "番" + (byCar[c] ? byCar[c].name : "");
      parts.push(`${nm(ln[0])}のラインは${qs.map((x) => nm(x[0]) + "と" + nm(x[1])).join("、")}が位置を競る(並び予想のカッコ)。` +
        `先行は後ろを気にせず自分のペースで行けるので強く(過去の記録で1着 約6割・3着以内 8〜9割)、競る2人は脚を使うので3着以内が落ちる(カッコの前 約4割・後 約2.5割)。` +
        `3連複は競る2人の片方を外した本線(${ln.filter((c) => !qs.some((x) => x[1] === c)).slice(0, 3).map(nm).join("・")})で組む。`);
    });
  }
  if (threat) parts.push(`${threat.car}番${threat.name}(${role[threat.car]})が中団から捲る動きに警戒。`);
  parts.push(`本命は総合力最上位の${marks[0].car}番${marks[0].name}。`);
  if (klass === "challenge") parts.push(`チャレンジ戦は「先頭→番手」決着が31.8%と全クラス最多、番手が差し返す「番手→先頭」は13.0%しかなく、素直に先行力を評価したい。`);
  if (klass === "s") parts.push(`S級戦は番手が差す「番手→先頭」も16.8%あり、番手勢の頭も一考。`);
  {
    const top = scores[0], topE = byCar[top.car];
    if (top.role === "先頭" && topE.kyaku !== "追") parts.push(`本命が逃げ切る場合、2着はマーク(番手)が${cond2.n[3].toFixed(0)}%と圧倒的(研究所014)。`);
    else if ((topE.k.sashi >= topE.k.nige && topE.k.sashi >= topE.k.makuri) || top.role === "番手") parts.push(`1着が差しの場合の2着は逃げ(先頭残り)${cond2.s[0].toFixed(0)}%が最多で、差した相手のラインが残りやすい(研究所014)。`);
  }
  if (!dome && isRain && klass !== "s") parts.push(`雨天のA級戦は先行やや有利の傾向(研究所014)。`);
  if (!dome && windRate >= 12) parts.push(`当場は風レース率${windRate}%${(parsed.windSpeed || 0) >= 3 ? "、当日も風" + parsed.windSpeed + "m/sで先行勢はやや割引" : "。当日の風は" + (parsed.windSpeed != null ? parsed.windSpeed + "m/sと穏やか" : "要確認")}。`);
  const tenkai = parts.join("");

  // ---- 買い目(方針: 隊列の先頭役=ライン先頭+単騎 を評価で比較。単騎が抜きん出れば単騎頭、それ以外は先頭同士で強い方のラインを本線) ----
  const [a1, a2, a3, a4, a5x] = marks.map((m) => m.car);
  const rankOf = {}; scores.forEach((sc, i) => (rankOf[sc.car] = i));
  const isMulti = (l) => l && l.length >= 2;
  // 各ラインを「先頭選手の総合評価」で順位付け
  const headsInfo = lines.filter(isMulti)
    .map((l) => ({ line: l, head: l[0], t: totalOf[l[0]] || 0 }))
    .sort((x, y) => y.t - x.t);
  const tankiList = klass === "girls" ? [] : lines.filter((l) => l.length === 1).map((l) => l[0]);
  const bestHeadT = headsInfo.length ? headsInfo[0].t : -Infinity;
  // 単騎が「ライン先頭の最上位」より一定以上強ければ、その単騎を頭に据える
  const STRONG_MARGIN = 5;
  let strongTanki = null;
  const tankiSorted = [...tankiList].sort((x, y) => (totalOf[y] || 0) - (totalOf[x] || 0));
  if (tankiSorted.length && (totalOf[tankiSorted[0]] || 0) - bestHeadT >= STRONG_MARGIN) strongTanki = tankiSorted[0];

  let mainLine = null, planNote = "";
  if (headsInfo.length) {
    const topH = headsInfo[0], secH = headsInfo[1];
    // 先頭同士の総合評価が拮抗 → バック取得予測1位ラインを主導権本線に
    if (secH && (topH.t - secH.t) < 4 && leadLine && isMulti(leadLine) && leadLine[0] !== topH.head) {
      mainLine = leadLine;
      const lpp = backProbs[0] ? (backProbs[0].p * 100).toFixed(0) : "";
      planNote = `先頭同士が拮抗(${topH.head}番 vs ${secH.head}番)のため、主導権を取りそうな[${leadLine.join("")}]ライン(バック取得予測${lpp}%)を本線に。`;
    } else {
      mainLine = topH.line;
      planNote = `先頭同士を比べて評価上位の${topH.head}番がいる[${topH.line.join("")}]ラインを本線に。`;
    }
  }
  // 単騎の組込(頭にはしないが3着圏内で押さえる単騎)
  const inTankis = tankiList.filter((c) => c !== strongTanki && (rankOf[c] <= 4 || backBalanced));
  if (strongTanki != null) planNote = `単騎${strongTanki}番の評価が各ライン先頭より抜けているため単騎を1着(アタマ)に据える。相手は` + planNote.replace(/^先頭同士を比べて評価上位の/, "先頭最上位の");
  if (inTankis.length) planNote += ` 単騎${inTankis.join(",")}番は3着以内の可能性ありと見て買い目に組込。`;

  // フォーメーション構築(買い目: 1着=評価1位固定 / 2・3着=評価2〜4位 の3連単6点、2車単なし)
  const uniq = (arr) => [...new Set(arr.filter((v) => v != null))];
  const ranked = scores.map((sc) => sc.car); // 総合評価の高い順
  const first = [ranked[0]];
  const second = uniq([ranked[1], ranked[2], ranked[3]]);
  const third = uniq([ranked[1], ranked[2], ranked[3]]);

  const nishatan = []; // 2車単は使用しない
  const sanrentan = [];
  const addS = (x, y, z) => { if (x == null || y == null || z == null || x === y || y === z || x === z) return; const t = x + "-" + y + "-" + z; if (!sanrentan.includes(t)) sanrentan.push(t); };
  // 1着=評価1位、2着3着=評価2〜4位の順列(3P2 = 6点)
  first.forEach((f) => second.forEach((s2c) => third.forEach((t3) => addS(f, s2c, t3))));

  // 買い目方針(表示用)を新方式に上書き
  planNote = "買い目は評価1位の" + ranked[0] + "番を1着固定、2・3着に評価2〜4位(" + [ranked[1], ranked[2], ranked[3]].filter((v) => v != null).join("・") + "番)を配した3連単" + sanrentan.length + "点。";

  if (lp) {
    if (lp.kind === "2分") parts.push(`隊形は${patStr}型の2分戦。先行有利・捲り減の形(研究所029)。`);
    else parts.push(`隊形は${patStr}型の3分戦。捲りが決まりやすい形(研究所029)。`);
  }

  const gap12 = scores[1] ? scores[0].total - scores[1].total : 99;
  const confidence = gap12 >= 6 && p3avg < 14000 ? "高" : gap12 < 2.5 || p3avg > 15000 ? "低" : "中";
  const fLabel = klass === "girls" ? "ガールズ(ライン無し)" : formation >= 2 && formation <= 4 ? ["", "", "二分戦", "三分戦", "四分戦"][formation] : formation < 2 ? "先行一車型" : formation + "分戦";
  const bankFit = `${trackName || parsed.place}は差し${bSashi}%・スジ率${suji}%、クラス補正後の実効決まり手は逃${eff.n.toFixed(0)}/捲${eff.m.toFixed(0)}/差${eff.s.toFixed(0)}%(研究所014)${dome ? "・屋内ドーム" : ""}、スジ回収率グループ${group}(${group === "A" ? "スジ有利" : "スジ薄め・スジ違い警戒"})。${bSashi >= 48 ? "番手勢を厚めに評価" : bNige >= 28 ? "先行勢を厚めに評価" : "脚質バランス型として評価"}した。`;
  const kikenCars = es.filter((e) => e.kiken).map((e) => e.car);
  let caution = planNote + (kikenCars.length ? kikenCars.join(",") + "番は直近に棄権・落車・失格あり。" : "") + (topIsTanki ? "本命が単騎のためスジ実測データの適用外。荒れやすい形。" : "") + (confidence === "低" ? "上位が拮抗。点数は絞りすぎない方が良い。" : `裏(番手→先頭)は実測回収率60%台のため原則非推奨。${threat ? threat.car + "番の捲り不発ならライン決着濃厚。" : ""}`);
  if (lp) {
    if (lp.suji <= 40) caution += `${patStr}型はスジ率${lp.suji}%と崩れやすく(S級7車実測)、スジ違いも視野に。`;
    else if (lp.suji >= 59) caution += `${patStr}型はスジ率${lp.suji}%と堅い形(S級7車実測)。`;
    if (lp.win[2] >= 10) caution += `この型は3番手以降・単騎の1着が${lp.win[2]}%あり一発に注意。`;
  }
  const cpKey = klass === "challenge" ? "ch7" : klass === "s" ? (es.length >= 8 ? "s9" : "s7") : "a12_7";
  const cp = CLASS_PAYOUT[cpKey];
  const oddsGuide = cp ? `このクラスの配当中央値は2車単${cp[0].toLocaleString()}円/3連単${cp[1].toLocaleString()}円(研究所029)。2車単は約32倍以下なら回収率75%前後が実測値、316倍超の大穴は極端に非効率。` : "";

  return { scores, marks, tenkai, bets: { nishatan, sanrentan }, bankFit, caution, confidence, leadLine, threat: threat ? threat.car : null, klass, formation, fLabel, group, sujiPlan, topIsTanki,
    effK: eff, linePattern: patStr, lpInfo: lp || null, oddsGuide, backProbs, backBalanced, bkStats: { key: bkKey(klass, nCars), head: bkT.head[bankIdx], second: bkT.second[bankIdx], baseWin },
    mainLine, planNote, strongTanki, inTankis, betFirst: first, betSecond: second, betThird: third, rankBase, front };
}

// ---------- スジ決着期待度(1・2着がラインで決まりそうか) ----------
// 場のスジ率を基準に、隊形・クラス・主導権の明確さ・単騎数で加減点(研究所020/027/029)
function sujiExpect(parsed, r, bankSuji) {
  if (r.klass === "girls") return null; // ガールズはライン無し=対象外
  const reasons = [];
  let s = bankSuji != null ? bankSuji : 53;
  reasons.push("場のスジ率" + s + "%");
  if (r.lpInfo) {
    const d = (r.lpInfo.suji - 54.1) * 0.8;
    s += d;
    reasons.push(r.linePattern + "型(実測スジ率" + r.lpInfo.suji + "%)" + (d >= 0 ? "+" : "") + d.toFixed(1));
  } else if (r.formation === 2) { s += 2; reasons.push("二分戦+2"); }
  else if (r.formation >= 4) { s -= 2; reasons.push("四分戦以上-2"); }
  if (r.klass === "challenge") { s += 3; reasons.push("チャレンジ戦(先→二が全クラス最多)+3"); }
  if (r.klass === "s") { s -= 1; reasons.push("S級-1"); }
  const pb = r.backProbs && r.backProbs[0] ? r.backProbs[0].p : 0;
  if (r.backBalanced) { s -= 4; reasons.push("主導権拮抗-4"); }
  else if (pb >= 0.35) { s += 3; reasons.push("主導権明確(Pbk" + (pb * 100).toFixed(0) + "%)+3"); }
  const tankis = (parsed.lines || []).filter((l) => l.length === 1).length;
  if (tankis) { s -= tankis * 1.5; reasons.push("単騎" + tankis + "名-" + (tankis * 1.5).toFixed(1)); }
  if (r.topIsTanki) { s -= 4; reasons.push("本命が単騎-4"); }
  s = Math.max(20, Math.min(78, s));
  const verdict = s >= 60 ? "◎スジ堅い" : s >= 54 ? "○スジ寄り" : s >= 48 ? "△互角" : "×荒れ含み";
  return { score: +s.toFixed(1), verdict, reasons };
}

if (typeof module !== "undefined") module.exports = { parseCard, predict, detectKlass, sujiExpect, applyScoreLog, prevMeetScore, f3PlanFrom };
