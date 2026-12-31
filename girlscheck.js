// girlscheck.js — ガールズ(全員 L級)の見分け(hikitsugi §4-88)。engine.js と index.html で同じか・男子を巻き込まないか・過去分の直し(girlsfill.js)が決めた項目だけ変えるか。ずれたら終了コード1
"use strict";
const fs = require("fs"), E = require("./engine.js"), { TRACK_NAMES } = require("./bankdata.js"), { fixEntry } = require("./girlsfill.js");
let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log("★", m); } };
// Kドリームスの形の出走表(選手は架空)。head = 見出しの行, cls = 車番ごとの級班
const card = (head, cls) => ["静岡競輪 レース詳細", "2026年12月31日 出走表 レース詳細 6R", ...(head ? [head] : []), "発走予定", "13:14",
  ...cls.flatMap((k, i) => [String(i + 1), String(i + 1), "試験 選手" + "一二三四五六七"[i], "東　京/" + (25 + i) + "/1" + (10 + i), k, "両", "3.77", String(55 - i) + ".10", "3", "2", "1", "2", "3", "1", "3", "4", "5", "8", "15.0", "35.0", "60.0", "▲"]), "並び予想", "← " + cls.map((_, i) => i + 1).join("・"), "レース評"].join("\n");
const L7 = Array(7).fill("L1"), A7 = Array(7).fill("A2");
const html = fs.readFileSync(__dirname + "/index.html", "utf8"), pick = (s, n) => { const i = s.indexOf("function " + n + "("); return i < 0 ? null : s.slice(i, s.indexOf("\n}\n", i) + 2); }, src = fs.readFileSync(__dirname + "/engine.js", "utf8");
ok(pick(src, "fixGirlsGrade") && pick(src, "fixGirlsGrade") === pick(html, "fixGirlsGrade"), "engine.js と index.html の fixGirlsGrade が違う");
ok(html.includes("function parseCard(text, trackNames) { return fixGirlsGrade(parseCardRaw(text, trackNames)); }"), "index.html の parseCard が fixGirlsGrade を通っていない");
const kl = (h, c) => { const p = E.parseCard(card(h, c), TRACK_NAMES); return p.entries.length + E.detectKlass(p.grade) + "|" + p.grade; };
const T = [["見出し無し・全員L級", null, L7, "7girls|Ｌ級"], ["見出しあり・全員L級", "L級 ガールズ予選", L7, "7girls|L級 ガールズ予選"], ["見出しがS級・全員L級", "Ｓ級予選", L7, "7girls|Ｌ級"],
  ["見出し無し・A級", null, A7, "7a12|"], ["Ｓ級", "Ｓ級予選 詳細", Array(7).fill("S2"), "7s|Ｓ級予選 詳細"], ["1人だけA級", null, [...L7.slice(1), "A3"], "7a12|"]];
for (const [n, h, c, want] of T) { const got = kl(h, c); ok(got === want, n + ": " + got + " (正しくは " + want + ")"); }
const mk = () => ({ id: "x", klass: "a12", grade: "", score: 39.9, verdict: "×荒れ含み", f: 1, s: 2, t: 3, ranks: [1, 2], riders: [[1, 27]], cm: "◎1", gap: 5 }), e = mk(), m = mk();
ok(fixEntry(e, E.parseCard(card(null, L7), TRACK_NAMES)) && JSON.stringify(e) === JSON.stringify(Object.assign(mk(), { klass: "girls", grade: "Ｌ級", score: null, verdict: "対象外" })), "過去分の直しが決めた4つ以外を変えた");
ok(!fixEntry(e, E.parseCard(card(null, L7), TRACK_NAMES)), "直した記録をもう一度直した");
ok(!fixEntry(m, E.parseCard(card(null, A7), TRACK_NAMES)) && !fixEntry(m, null) && JSON.stringify(m) === JSON.stringify(mk()), "男子・出走表なしの記録を変えた");
if (bad) { console.log("★" + bad + "件 合いません"); process.exit(1); }
console.log("一致(出走表 " + T.length + "通り・過去分の直し 3通り)");
