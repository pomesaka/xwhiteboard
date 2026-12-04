// 期限の順に並べるまとめの帯（show の sort: "due"）
import { describe, expect, test } from "bun:test";
import { parseDay } from "../src/shared/gantt.ts";
import { applyOps, emptyDoc, parseDoc, parseEl, serialize, type Doc, type El } from "../src/shared/model.ts";
import { bandsOf, collect, columnsOf, itemsOf } from "../src/shared/summary.ts";
import { int, rng } from "./random.ts";

const add = (el: Record<string, unknown>) => ({ op: "add", el });
const band = (show: unknown, extra: Record<string, unknown> = {}) => ({ id: "sum", type: "summary", show, x: 0, y: 0, w: 1200, ...extra });
// 付箋は帯の下の段に、左から並べる。i が小さいほど左（位置の順で先）
const note = (id: string, i: number, extra: Record<string, unknown> = {}) => ({ id, type: "shape", x: 3000 + i * 240, y: -600, w: 220, h: 110, text: id, status: "todo", ...extra });

function build(ops: unknown[]): Doc {
  const r = applyOps(emptyDoc("t"), ops);
  if (!r.ok) throw new Error(r.error);
  return r.value.doc;
}
const get = (doc: Doc, id: string): El | undefined => doc.elements.find((e) => e.id === id);
/** 期限の並び（undefined は期限なし）から付箋を作り、帯の行の id を返す */
const sorted = (dues: (string | undefined)[], show: unknown = { status: "todo", sort: "due" }): string[] => {
  const doc = build([...dues.map((due, i) => add(note(`n${i}`, i, due === undefined ? {} : { due }))), add(band(show))]);
  const sum = get(doc, "sum");
  if (!sum) throw new Error("帯が無い");
  return itemsOf(collect(doc.elements), sum).map((r) => r.item.id);
};

describe("show の sort", () => {
  test.each<[string, unknown, string]>([
    ["sort に due でない値", { status: "todo", sort: "who" }, 'show の sort に書けるのは "due" だけ'],
    ["sort が空", { status: "todo", sort: "" }, 'show の sort に書けるのは "due" だけ'],
    ["sort が数", { status: "todo", sort: 1 }, 'show の sort に書けるのは "due" だけ'],
    ["sort だけ（集める条件が無い）", { sort: "due" }, "show の組に、status・who・tag・by のどれも書いていない"],
  ])("%s は断る", (_name, show, message) => {
    const r = parseEl(band(show));
    expect(r.ok ? "" : r.error).toContain(message);
  });

  test("set で書けない sort を入れると断る", () => {
    const r = applyOps(build([add(band({ status: "todo" }))]), [{ op: "set", id: "sum", patch: { show: { status: "todo", sort: "x" } } }]);
    expect(r.ok ? "" : r.error).toContain('show の sort に書けるのは "due" だけ');
  });

  test("ファイルに書いて読み直すと、sort が残る", () => {
    const doc = build([add(band({ status: "todo", by: "tag", sort: "due" }))]);
    const back = parseDoc(serialize(doc));
    expect(back.ok ? get(back.value, "sum")?.show : null).toEqual({ status: "todo", by: "tag", sort: "due" });
  });
});

describe("期限の順に並べる", () => {
  test.each<[string, (string | undefined)[], string[]]>([
    ["期限の早い順", ["2026-12-10", "2026-12-01", "2026-12-05"], ["n1", "n2", "n0"]],
    ["年の境", ["2027-01-02", "2026-12-31"], ["n1", "n0"]],
    ["月だけの期限は、その月の末日の前の日より後", ["2026-11", "2026-11-29"], ["n1", "n0"]],
    ["月だけの期限と、その月の末日は、同じ期限（位置の順）", ["2026-11", "2026-11-30"], ["n0", "n1"]],
    ["月だけの期限は、次の月の 1 日より前", ["2026-12-01", "2026-11"], ["n1", "n0"]],
    ["期限が同じ行は、位置の順", ["2026-12-05", "2026-12-01", "2026-12-05"], ["n1", "n0", "n2"]],
    ["期限の無い行は後ろに回し、その中は位置の順", [undefined, "2026-12-05", undefined, "2026-12-01"], ["n3", "n1", "n0", "n2"]],
    ["期限がどれにも無ければ、位置の順のまま", [undefined, undefined], ["n0", "n1"]],
  ])("%s", (_name, dues, expected) => {
    expect(sorted(dues)).toEqual(expected);
  });

  test("sort を書かなければ、位置の順のまま", () => {
    expect(sorted(["2026-12-10", "2026-12-01"], { status: "todo" })).toEqual(["n0", "n1"]);
  });
});

describe("tag ごとの列と一緒に書く", () => {
  // 位置の順: a1(A, 12/20) b1(B, 12/01) a2(A, 12/03) x(tag なし, 12/02) b2(B, 期限なし) a3(A, 12/10)
  const ops = [
    add(note("a1", 0, { tag: "A", due: "2026-12-20" })),
    add(note("b1", 1, { tag: "B", due: "2026-12-01" })),
    add(note("a2", 2, { tag: "A", due: "2026-12-03" })),
    add(note("x", 3, { due: "2026-12-02" })),
    add(note("b2", 4, { tag: "B" })),
    add(note("a3", 5, { tag: "A", due: "2026-12-10" })),
    add(band({ status: "todo", by: "tag", sort: "due" })),
  ];
  const expected: [string | null, string[]][] = [
    ["A", ["a2", "a3", "a1"]],
    ["B", ["b1", "b2"]],
    [null, ["x"]],
  ];

  test("列の並びは位置の順、列の中は期限の順、tag の無い列は最後（画面が通る道）", () => {
    const doc = build(ops);
    const sum = get(doc, "sum");
    const cols = sum ? columnsOf(itemsOf(collect(doc.elements), sum)) : [];
    expect(cols.map((c) => [c.tag, c.rows.map((r) => r.item.id)])).toEqual(expected);
  });

  test("xwb summary の items は帯全体で期限の順、columns は列ごとに期限の順", () => {
    const b = bandsOf(build(ops).elements)[0];
    expect(b?.items.map((i) => i.id)).toEqual(["b1", "x", "a2", "a3", "a1", "b2"]);
    expect(b?.columns?.map((c) => [c.tag, c.ids])).toEqual(expected);
    expect(b?.title).toBe("宿題・札ごと・期限順");
  });
});

// 期限の順は、sort の無い帯の行を並べ替えただけ。行は増えも減りもせず、期限が逆に並ぶ所が無く、期限が同じ行は位置の順で、列の並びは変わらない
test.each(Array.from({ length: 200 }, (_, seed) => seed))("乱数の付箋でも、期限の順は位置の順の並べ替え（seed %i）", (seed) => {
  const r = rng(seed);
  const dues = [undefined, "2026-11", "2026-11-30", "2026-12-01", "2026-12", "2027-01-05"];
  const tags = [undefined, "A", "B", " A "];
  const n = int(r, 1, 12);
  const notes = Array.from({ length: n }, (_, i) => {
    const due = dues[int(r, 0, dues.length)];
    const tag = tags[int(r, 0, tags.length)];
    return add({ id: `n${i}`, type: "shape", x: int(r, 0, 3000, 20), y: int(r, 200, 3000, 20), w: 220, h: 110, status: "todo", ...(due === undefined ? {} : { due }), ...(tag === undefined ? {} : { tag }) });
  });
  const doc = build([...notes, add(band({ status: "todo", by: "tag" })), add(band({ status: "todo", by: "tag", sort: "due" }, { id: "sorted", x: 1300 }))]);
  const rows = collect(doc.elements);
  const [plainBand, sortBand] = [get(doc, "sum"), get(doc, "sorted")];
  if (!plainBand || !sortBand) throw new Error("帯が無い");
  const plain = itemsOf(rows, plainBand);
  const byDue = itemsOf(rows, sortBand);
  expect(byDue.map((x) => x.item.id).sort()).toEqual(plain.map((x) => x.item.id).sort());
  // 月だけの期限の読み方は表の行が守る。ここでは、ガントと同じ読み方（parseDay）の日で、逆に並ぶ所が無いことだけを見る
  const key = (due: string | undefined): number => (due === undefined ? Infinity : (parseDay(due, true) ?? Infinity));
  for (const [i, b] of byDue.entries()) {
    const a = byDue[i - 1];
    if (!a) continue;
    const [ka, kb] = [key(a.item.due), key(b.item.due)];
    expect(ka <= kb).toBe(true);
    if (ka === kb) expect(a.pos < b.pos).toBe(true);
  }
  expect(columnsOf(byDue).map((c) => c.tag)).toEqual(columnsOf(plain).map((c) => c.tag));
});
