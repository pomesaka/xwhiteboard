// 議題のセクションごとに読む（src/shared/outline.ts、xwb outline）
import { describe, expect, test } from "bun:test";
import { applyOps, emptyDoc, type El } from "../src/shared/model.ts";
import { outline } from "../src/shared/outline.ts";
import { collect } from "../src/shared/summary.ts";
import { board, rng } from "./random.ts";

const add = (el: Record<string, unknown>) => ({ op: "add", el });
const sec = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) => add({ id, type: "container", x, y, w: 500, h: 400, ...extra });
const note = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) => add({ id, type: "shape", x, y, w: 100, h: 60, ...extra });

function build(ops: unknown[]): El[] {
  const r = applyOps(emptyDoc("t"), ops);
  if (!r.ok) throw new Error(r.error);
  return r.value.doc.elements;
}
const shape = (els: El[]) => {
  const o = outline(els);
  return { sections: o.sections.map((s) => [s.id, s.notes.map((n) => n.id)]), loose: o.loose.map((n) => n.id) };
};

describe("セクションと付箋の分け方", () => {
  test.each<[string, unknown[], { sections: [string, string[]][]; loose: string[] }]>([
    ["空のボード", [], { sections: [], loose: [] }],
    ["付箋の無いセクションも notes: [] で出る", [sec("s", 0, 0)], { sections: [["s", []]], loose: [] }],
    ["上のセクションが先（左にあっても後ろ）", [sec("low", 0, 600), sec("high", 1000, 0)], { sections: [["high", []], ["low", []]], loose: [] }],
    ["同じ高さなら左が先", [sec("r", 1000, 0), sec("l", 0, 0)], { sections: [["l", []], ["r", []]], loose: [] }],
    [
      "付箋は上から、同じ高さなら左から（足した順でない）",
      [sec("s", 0, 0), note("c", 40, 300), note("b", 300, 100), note("a", 40, 100)],
      { sections: [["s", ["a", "b", "c"]]], loose: [] },
    ],
    [
      "入れ子は両方並び、付箋は内側にだけ出る",
      [sec("out", 0, 0, { w: 1000, h: 800 }), sec("in", 400, 300, { w: 400, h: 300 }), note("a", 500, 400), note("b", 40, 100)],
      { sections: [["out", ["b"]], ["in", ["a"]]], loose: [] },
    ],
    [
      "透明な枠は出ず、中の付箋は外のセクションに入る",
      [sec("s", 0, 0, { w: 1000, h: 800 }), sec("f", 100, 100, { w: 300, h: 300, frame: "none" }), note("a", 150, 150)],
      { sections: [["s", ["a"]]], loose: [] },
    ],
    ["透明な枠だけに入る付箋は loose", [sec("f", 0, 0, { frame: "none" }), note("a", 40, 100)], { sections: [], loose: ["a"] }],
    [
      "セクションの外の付箋は loose に位置の順。付箋でない要素は出ない",
      [note("b", 300, 2000), note("a", 0, 2000), add({ id: "t", type: "text", x: 0, y: 2200, text: "文字" }), add({ id: "sum", type: "summary", show: "todo", x: 0, y: 3000 })],
      { sections: [], loose: ["a", "b"] },
    ],
  ])("%s", (_name, ops, expected) => {
    expect(shape(build(ops))).toEqual(expected);
  });
});

describe("セクションと付箋の項目", () => {
  test("セクションは、書いてある title・question・answer だけを持つ", () => {
    const els = build([sec("a", 0, 0, { title: "議題 1", question: "何人にするか", answer: "2 人", color: "blue" }), sec("b", 600, 0)]);
    expect(outline(els).sections).toEqual([
      { id: "a", title: "議題 1", question: "何人にするか", answer: "2 人", notes: [] },
      { id: "b", notes: [] },
    ]);
  });

  test.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "8 項目を書いた付箋は、その値のまま",
      { title: "見出し", text: "本文", status: "todo", who: "設楽", due: "2026-12-10", tag: "作業", carriedFrom: "2026-11-11" },
      { title: "見出し", text: "本文", status: "todo", who: "設楽", due: "2026-12-10", tag: "作業", carriedFrom: "2026-11-11" },
    ],
    ["id だけの付箋は id だけ（色や形は出ない）", { color: "blue", shape: "round" }, {}],
    ["carriedFrom だけなら、状態は carried（帯と同じ読み）", { carriedFrom: "2026-11-11" }, { status: "carried", carriedFrom: "2026-11-11" }],
  ])("%s", (_name, fields, expected) => {
    expect(outline(build([note("n", 0, 0, fields)])).loose).toEqual([{ id: "n", ...expected }]);
  });
});

// どの付箋もちょうど 1 回出て、入るセクションは帯の行に添えるセクションと同じ（決まりは summary.ts の sectionsOf の 1 か所）
test.each(Array.from({ length: 100 }, (_, seed) => seed))("乱数のボードでも、付箋は帯と同じセクションにちょうど 1 回出る（seed %i）", (seed) => {
  const els = board(rng(seed)).elements;
  const o = outline(els);
  const seen = [...o.sections.flatMap((s) => s.notes.map((n) => [n.id, s.id])), ...o.loose.map((n) => [n.id, null])];
  const want = collect(els).map((r) => [r.item.id, r.item.section?.id ?? null]);
  const byId = (p: (string | null)[], q: (string | null)[]): number => String(p[0]).localeCompare(String(q[0]));
  expect(seen.sort(byId)).toEqual(want.sort(byId));
});
