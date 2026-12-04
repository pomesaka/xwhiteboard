// tag ごとの列に分けるまとめの帯（show の by: "tag"）
import { describe, expect, test } from "bun:test";
import { checkBoard } from "./check-style.ts";
import { LEVEL } from "../src/shared/check.ts";
import { applyOps, emptyDoc, parseDoc, parseEl, serialize, summaryHeight, type Doc, type El } from "../src/shared/model.ts";
import { bandSlots, bandsOf, collect, columnsOf } from "../src/shared/summary.ts";

const add = (el: Record<string, unknown>) => ({ op: "add", el });
const band = (show: unknown, extra: Record<string, unknown> = {}) => ({ id: "sum", type: "summary", show, x: 0, y: 0, ...extra });
// 付箋は帯の下の段に、左から並べる。i が小さいほど左
const note = (id: string, i: number, extra: Record<string, unknown> = {}) => ({ id, type: "shape", x: 3000 + i * 240, y: -600, w: 220, h: 110, text: id, ...extra });

function build(ops: unknown[]): Doc {
  const r = applyOps(emptyDoc("t"), ops);
  if (!r.ok) throw new Error(r.error);
  return r.value.doc;
}
const get = (doc: Doc, id: string): El | undefined => doc.elements.find((e) => e.id === id);
const tagged = (tags: (string | undefined)[], status = "todo") => tags.map((tag, i) => add(note(`t${i}`, i, { status, ...(tag === undefined ? {} : { tag }) })));

describe("show の by", () => {
  test.each<[string, unknown, string]>([
    ["by に tag でない値", { by: "who" }, 'show の by に書けるのは "tag" だけ'],
    ["by が空", { by: "" }, 'show の by に書けるのは "tag" だけ'],
    ["by が数", { by: 1 }, 'show の by に書けるのは "tag" だけ'],
    ["by と tag を一緒に書く", { tag: "リスク", by: "tag" }, 'show に by: "tag" と tag は一緒に書けない'],
  ])("%s は断る", (_name, show, message) => {
    const r = parseEl(band(show));
    expect(r.ok ? "" : r.error).toContain(message);
  });

  test.each<[string, unknown]>([
    ["by だけ", { by: "tag" }],
    ["状態と who と by", { status: "todo", who: "設楽", by: "tag" }],
  ])("%s は通る", (_name, show) => {
    expect(parseEl(band(show)).ok).toBe(true);
  });

  test.each<[string, Record<string, unknown>, string]>([
    ["状態と by", { status: "todo", by: "tag" }, "宿題・札ごと"],
    ["who と by", { who: "設楽", by: "tag" }, "設楽・札ごと"],
    ["by だけ", { by: "tag" }, "札ごと"],
  ])("既定の題名: %s", (_name, show, title) => {
    const doc = build([add(band(show))]);
    expect(bandsOf(doc.elements)[0]?.title).toBe(title);
  });

  test("ファイルに書いて読み直すと、by が残る", () => {
    const doc = build([add(band({ status: "todo", by: "tag" }))]);
    const back = parseDoc(serialize(doc));
    expect(back.ok ? get(back.value, "sum")?.show : null).toEqual({ status: "todo", by: "tag" });
  });
});

describe("tag ごとの列", () => {
  const cols = (ops: unknown[]): [string | null, string[]][] => {
    const doc = build(ops);
    return columnsOf(collect(doc.elements)).map((c) => [c.tag, c.rows.map((r) => r.item.id)]);
  };
  test.each<[string, unknown[], [string | null, string[]][]]>([
    ["左の付箋の tag の列が左", tagged(["懸念", "リスク", "懸念"]), [["懸念", ["t0", "t2"]], ["リスク", ["t1"]]]],
    [
      "上のセクションの付箋の tag が左（足した順でない）",
      [
        add({ id: "lo", type: "container", x: 3000, y: 400, w: 600, h: 300 }),
        add({ id: "hi", type: "container", x: 3000, y: 0, w: 600, h: 300 }),
        add(note("a", 0, { x: 3040, y: 480, tag: "下" })),
        add(note("b", 0, { x: 3040, y: 80, tag: "上" })),
      ],
      [["上", ["b"]], ["下", ["a"]]],
    ],
    ["札なしは、先に出ても右の端", tagged([undefined, "リスク"]), [["リスク", ["t1"]], [null, ["t0"]]]],
    ["前後の空白だけが違う tag は同じ列", tagged([" リスク ", "リスク"]), [["リスク", ["t0", "t1"]]]],
    ["大文字と小文字が違う tag は別の列", tagged(["Risk", "risk"]), [["Risk", ["t0"]], ["risk", ["t1"]]]],
    ["付箋が無ければ、列も無い", [], []],
    ["札なしだけなら、札なしの 1 列", tagged([undefined, undefined]), [[null, ["t0", "t1"]]]],
    ["空白だけの tag は、札なし", tagged(["  ", "リスク"]), [["リスク", ["t1"]], [null, ["t0"]]]],
  ])("%s", (_name, ops, expected) => {
    expect(cols(ops)).toEqual(expected);
  });
});

describe("高さと幅", () => {
  const slots = (tags: (string | undefined)[], show: unknown = { status: "todo", by: "tag" }): number => {
    const doc = build([...tagged(tags), add(band(show))]);
    const sum = get(doc, "sum");
    return sum ? bandSlots(collect(doc.elements), sum) : -1;
  };
  test.each<[string, (string | undefined)[], unknown, number]>([
    ["0 枚は「無し」の 1 行（0）", [], { status: "todo", by: "tag" }, 0],
    ["1 列に 1 枚は、列の見出しと 1 行", ["リスク"], { status: "todo", by: "tag" }, 2],
    ["3 枚と 1 枚の列は、見出しと 3 行", ["A", "A", "A", "B"], { status: "todo", by: "tag" }, 4],
    ["by の無い帯は、行の数のまま", ["A", "A", "B"], { status: "todo" }, 3],
  ])("%s", (_name, tags, show, expected) => {
    expect(slots(tags, show)).toBe(expected);
  });

  test("帯の h は、bandSlots からの高さ", () => {
    const doc = build([...tagged(["A", "A", "A", "B"]), add(band({ status: "todo", by: "tag" }))]);
    expect(get(doc, "sum")?.h).toBe(summaryHeight(4));
    expect(build([add(band({ status: "todo", by: "tag" }))]).elements.find((e) => e.id === "sum")?.h).toBe(108);
  });

  test("いちばん長い列に足すと伸び、短い列に足しても伸びない", () => {
    const doc = build([...tagged(["A", "A", "B"]), add(band({ status: "todo", by: "tag" }, { x: 0, y: 0 })), add({ id: "below", type: "shape", x: 0, y: 400 })]);
    const y0 = get(doc, "below")?.y ?? NaN;
    const shorter = applyOps(doc, [add(note("n1", 9, { status: "todo", tag: "B" }))]);
    if (!shorter.ok) throw new Error(shorter.error);
    expect(get(shorter.value.doc, "below")?.y).toBe(y0);
    const longer = applyOps(shorter.value.doc, [add(note("n2", 10, { status: "todo", tag: "A" }))]);
    if (!longer.ok) throw new Error(longer.error);
    expect(get(longer.value.doc, "below")?.y).toBe(y0 + 38);
  });

  test.each<[string, (string | undefined)[], Record<string, unknown>, number]>([
    ["w を書かずに 0 列", [], {}, 480],
    ["w を書かずに 2 列", ["A", "B"], {}, 480],
    ["w を書かずに 3 列", ["A", "B", undefined], {}, 720],
    ["w を書けば、その幅", ["A", "B", "C"], { w: 300 }, 300],
  ])("幅: %s", (_name, tags, extra, w) => {
    const doc = build([...tagged(tags), add(band({ status: "todo", by: "tag" }, extra))]);
    expect(get(doc, "sum")?.w).toBe(w);
  });

  test("足した後に列が増えても、幅は変えない", () => {
    const doc = build([...tagged(["A", "B"]), add(band({ status: "todo", by: "tag" })), add(note("n", 9, { status: "todo", tag: "C" })), add(note("m", 10, { status: "todo", tag: "D" }))]);
    expect(get(doc, "sum")?.w).toBe(480);
  });

  test("場所を書かない次の帯は、広げた帯の右に並ぶ", () => {
    const doc = build([...tagged(["A", "B", "C"]), add(band({ status: "todo", by: "tag" })), add({ id: "next", type: "summary", show: "decided" })]);
    expect(get(doc, "next")?.x).toBe(720 + 60);
  });
});

test("by だけの帯は、tag のある付箋だけを集める（札なしの列を作らない）", () => {
  const doc = build([...tagged(["A", undefined, "  "], "todo"), add(note("plain", 5)), add(band({ by: "tag" }))]);
  expect(bandsOf(doc.elements)[0]?.columns).toEqual([{ tag: "A", ids: ["t0"] }]);
});

describe("xwb summary の帯ごとの一覧", () => {
  test("by の帯は列を付け、行に tag を付ける。by の無い帯に列は無い", () => {
    const doc = build([...tagged(["リスク", undefined, "リスク"]), add(band({ status: "todo", by: "tag" })), add(band({ status: "todo" }, { id: "plain", x: 600 }))]);
    const [byTag, plain] = bandsOf(doc.elements);
    expect(byTag?.columns).toEqual([
      { tag: "リスク", ids: ["t0", "t2"] },
      { tag: null, ids: ["t1"] },
    ]);
    expect(byTag?.items.map((i) => i.tag)).toEqual(["リスク", undefined, "リスク"]);
    expect(plain && "columns" in plain).toBe(false);
    expect(plain?.items[0]?.tag).toBe("リスク");
  });
});

describe("検査", () => {
  const kinds = (ops: unknown[]): string[] =>
    checkBoard(build(ops))
      .filter((i) => i.kind.includes("summary") || i.kind === "split-tag")
      .map((i) => `${i.kind}:${i.ids.join(",")}`);
  test.each<[string, unknown[], string[]]>([
    ["by を足した帯と足さない帯は、別の条件", [...tagged(["A"]), add(band({ status: "todo" })), add(band({ status: "todo", by: "tag" }, { id: "sum2", x: 600 }))], []],
    ["状態の名前の show と by の帯も、別の条件", [...tagged(["A"]), add(band("todo")), add(band({ status: "todo", by: "tag" }, { id: "sum2", x: 600 }))], []],
    ["by の帯が 2 つ（キーの順違い）は、同じ条件", [...tagged(["A"]), add(band({ status: "todo", by: "tag" })), add(band({ by: "tag", status: "todo" }, { id: "sum2", x: 600 }))], ["duplicate-summary:sum,sum2"]],
    ["by だけの帯で 0 件（tag を付けた付箋が無い）は、知らせる", [...tagged([undefined]), add(band({ by: "tag" }))], ["empty-summary:sum"]],
    ["who と by の帯で 0 件は、知らせる", [...tagged(["A"]), add(band({ who: "長谷川", by: "tag" }))], ["empty-summary:sum"]],
  ])("%s", (_name, ops, expected) => {
    expect(kinds(ops)).toEqual(expected);
  });

  const split = (tags: string[], show: unknown = { status: "todo", by: "tag" }): string[] =>
    checkBoard(build([...tagged(tags), add(band(show, { w: 2000 }))]))
      .filter((i) => i.kind === "split-tag")
      .map((i) => i.ids.join(","));
  test.each<[string, string[], unknown, string[]]>([
    ["大文字と小文字だけが違う", ["Risk", "risk"], undefined, ["sum"]],
    ["全角と半角だけが違う", ["ﾘｽｸ", "リスク"], undefined, ["sum"]],
    ["中の空白だけが違う", ["リ スク", "リスク"], undefined, ["sum"]],
    ["前後の空白だけが違う（同じ列）", [" リスク", "リスク"], undefined, []],
    ["似た語は別の分類", ["リスク", "リスク管理"], undefined, []],
    ["ひらがなとカタカナは別の値", ["りすく", "リスク"], undefined, []],
    ["by の無い帯は見ない", ["Risk", "risk"], { status: "todo" }, []],
  ])("split-tag: %s", (_name, tags, show, expected) => {
    expect(split(tags, show)).toEqual(expected);
  });

  test("split-tag: 案内どおり tag をそろえると、知らせが消える", () => {
    const doc = build([...tagged(["Risk", "risk"]), add(band({ status: "todo", by: "tag" }, { w: 2000 }))]);
    const fixed = applyOps(doc, [{ op: "set", id: "t0", patch: { tag: "risk" } }]);
    if (!fixed.ok) throw new Error(fixed.error);
    expect(checkBoard(fixed.value.doc).filter((i) => i.kind === "split-tag")).toEqual([]);
  });

  const narrow = (tags: (string | undefined)[], extra: Record<string, unknown>, show: unknown = { status: "todo", by: "tag" }): boolean =>
    checkBoard(build([...tagged(tags), add(band(show, extra))])).some((i) => i.kind === "narrow-summary-column");
  test.each<[string, (string | undefined)[], Record<string, unknown>, unknown, boolean]>([
    ["w 400 で 2 列（200）は出ない", ["A", "B"], { w: 400 }, undefined, false],
    ["w 398 で 2 列（199）は出る", ["A", "B"], { w: 398 }, undefined, true],
    ["by の無い帯は、狭くても出ない", ["A", "B"], { w: 240 }, { status: "todo" }, false],
  ])("narrow-summary-column: %s", (_name, tags, extra, show, expected) => {
    expect(narrow(tags, extra, show)).toBe(expected);
  });

  test("narrow-summary-column: 足した後に列が増えて狭くなると出る", () => {
    const doc = build([...tagged(["A", "B"]), add(band({ status: "todo", by: "tag" })), add(note("n", 9, { status: "todo", tag: "C" }))]);
    expect(checkBoard(doc).some((i) => i.kind === "narrow-summary-column")).toBe(true);
  });

  test.each<["split-tag" | "narrow-summary-column", "break" | "style"]>([
    ["split-tag", "break"],
    ["narrow-summary-column", "style"],
  ])("%s の種類は %s", (kind, level) => {
    expect(LEVEL[kind]).toBe(level);
  });
});
