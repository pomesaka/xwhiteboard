// 木のたたみ（src/shared/fold.ts）。画面だけの状態で、ファイルの座標は変えない
import { describe, expect, test } from "bun:test";
import { applyOps, emptyDoc, GAP, type El } from "../src/shared/model.ts";
import { childrenOf, foldable, foldView, liveFolds, treeIndex } from "../src/shared/fold.ts";

/** 根 tr-1 の子が A（tr-2。子は A1 tr-3、A2 tr-4）と B（tr-5） */
const ROOT = { text: "根", children: [{ text: "A", children: ["A1", "A2"] }, "B"] };

function build(...ops: Record<string, unknown>[]): El[] {
  const r = applyOps(emptyDoc("t"), ops);
  if (!r.ok) throw new Error(r.error);
  return r.value.doc.elements;
}

const tree = (extra: Record<string, unknown>[] = []): El[] => build({ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: ROOT }, ...extra);
const yOf = (els: El[], id: string): number => els.find((e) => e.id === id)?.y ?? NaN;
const hOf = (els: El[], id: string): number => els.find((e) => e.id === id)?.h ?? NaN;

describe("節の子", () => {
  test.each([
    ["根の子は A と B", [], "tr-1", ["tr-2", "tr-5"]],
    ["葉に子は無い", [], "tr-3", []],
    ["枠の外の付箋への矢印は子にしない", [{ op: "add", el: { id: "out", type: "shape", x: 2000, y: 0 } }, { op: "add", el: { id: "ao", type: "arrow", from: "tr-3", to: "out" } }], "tr-3", []],
    ["自分を指す矢印は子にしない", [{ op: "add", el: { id: "self", type: "arrow", from: "tr-3", to: "tr-3" } }], "tr-3", []],
    ["座標を端にした矢印は無視する", [{ op: "add", el: { id: "pt", type: "arrow", from: "tr-3", to: [500, 500] } }], "tr-3", []],
    ["無い id", [], "nope", []],
  ])("%s", (_name, extra, id, expected) => {
    expect(childrenOf(tree(extra), id)).toEqual(expected);
  });

  test("ふつうのセクションの中の矢印は、子にしない", () => {
    const els = build({ op: "add", el: { id: "s", type: "container", x: 0, y: 0, w: 600, h: 400 } }, { op: "add", el: { id: "a", type: "shape", x: 40, y: 80 } }, { op: "add", el: { id: "b", type: "shape", x: 320, y: 80 } }, { op: "add", el: { id: "ab", type: "arrow", from: "a", to: "b" } });
    expect(childrenOf(els, "a")).toEqual([]);
  });
});

describe("たたんで隠すもの", () => {
  test.each([
    ["A をたたむと、A の子と、そこへの矢印を隠す", [], ["tr-2"], ["tr-3", "tr-4", "tr-2-3", "tr-2-4"]],
    ["根をたたむと、根のほかの節と、木の矢印を全部隠す", [], ["tr-1"], ["tr-2", "tr-3", "tr-4", "tr-5", "tr-1-2", "tr-1-5", "tr-2-3", "tr-2-4"]],
    [
      "枠の外から隠した節への矢印も隠し、たたんだ節への矢印は残す",
      [{ op: "add", el: { id: "out", type: "shape", x: 2000, y: 0 } }, { op: "add", el: { id: "x1", type: "arrow", from: "out", to: "tr-3" } }, { op: "add", el: { id: "x2", type: "arrow", from: "out", to: "tr-2" } }],
      ["tr-2"],
      ["tr-3", "tr-4", "tr-2-3", "tr-2-4", "x1"],
    ],
    ["親が 2 つある節は、片方の親をたたむと隠す", [{ op: "add", el: { id: "b3", type: "arrow", from: "tr-5", to: "tr-3" } }], ["tr-5"], ["tr-3", "b3", "tr-2-3"]],
    ["矢印が輪になっていても止まる", [{ op: "add", el: { id: "back", type: "arrow", from: "tr-3", to: "tr-2" } }], ["tr-2"], ["tr-3", "tr-4", "tr-2-3", "tr-2-4", "back"]],
    ["子の無い節をたたんでも、何も隠さない", [], ["tr-3"], []],
    ["隠した節を指すコメントも隠す", [{ op: "add", el: { id: "cm", type: "comment", x: 0, y: 0, on: "tr-3", thread: [{ by: "human", at: "2026-12-04T10:00:00Z", text: "メモ" }] } }], ["tr-2"], ["tr-3", "tr-4", "tr-2-3", "tr-2-4", "cm"]],
  ])("%s", (_name, extra, folded, expected) => {
    expect([...foldView(treeIndex(tree(extra)), new Set(folded)).hidden].sort()).toEqual([...expected].sort());
  });

  test.each([
    ["A", ["tr-2"], { "tr-2": 2 }],
    ["根", ["tr-1"], { "tr-1": 4 }],
    ["根と A。A は隠れるので、数は根にだけ出す", ["tr-1", "tr-2"], { "tr-1": 4 }],
  ])("隠した節の数: %s", (_name, folded, expected) => {
    expect(Object.fromEntries(foldView(treeIndex(tree()), new Set(folded)).counts)).toEqual(expected);
  });
});

describe("詰める", () => {
  test("たたみが無ければ、何も詰めず、何も止めない", () => {
    const v = foldView(treeIndex(tree()), new Set());
    expect([v.hidden.size, v.shift.size, v.frameH.size, v.counts.size, v.frozen.size]).toEqual([0, 0, 0, 0, 0]);
  });

  test("詰めた枠と見える中身は動かせなくし、ほかの枠と枠の外は触らない", () => {
    const els = build(
      { op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: ROOT },
      { op: "template", kind: "tree", id: "t2", x: 2000, y: 0, root: ROOT },
      { op: "add", el: { id: "below", type: "shape", x: 0, y: 3000 } },
    );
    const v = foldView(treeIndex(els), new Set(["tr-2"]));
    expect(v.frozen.has("tr")).toBe(true);
    expect(v.frozen.has("tr-5")).toBe(true);
    for (const id of ["t2", "t2-1", "t2-5", "below"]) {
      expect(v.frozen.has(id)).toBe(false);
      expect(v.shift.has(id)).toBe(false);
      expect(v.frameH.has(id)).toBe(false);
    }
  });

  test("A をたたむと、A を葉とみなして、型と同じ形に並べ直す", () => {
    const els = tree();
    const fresh = build({ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: { text: "根", children: ["A", "B"] } });
    const v = foldView(treeIndex(els), new Set(["tr-2"]));
    // 子をたたんだ A の木は、A に子の無い木と、同じ位置に見える（A は tr-2、B は前は tr-5、今は tr-3）
    for (const { id, same } of [{ id: "tr-1", same: "tr-1" }, { id: "tr-2", same: "tr-2" }, { id: "tr-5", same: "tr-3" }]) expect(yOf(els, id) - (v.shift.get(id) ?? 0)).toBe(yOf(fresh, same));
    expect(v.frameH.get("tr")).toBe(hOf(fresh, "tr"));
  });

  // arrange の無い木（前のファイルの型）。矢印でつながらない付箋は、木の節ではない
  test("並べない木では、木でない中身は動かさない", () => {
    const els = tree([{ op: "set", id: "tr", patch: { arrange: null } }, { op: "add", el: { id: "note", type: "shape", x: 300, y: 200 } }]);
    expect(foldView(treeIndex(els), new Set(["tr-2"])).shift.has("note")).toBe(false);
  });

  // 並べる木では、つながらない付箋も根として並ぶ。たたんだ見え方も、並べ直しと同じ決まりで詰める
  test("並べる木をたたんだ見え方は、子の無い木を並べ直した位置と同じ", () => {
    const titled = { title: "見出しのある節", text: "本文が 2 行に\nわたる節", children: [{ text: "A", children: ["A1", "A2"] }, "B"] };
    const folded = build({ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: titled }, { op: "add", el: { id: "note", type: "shape", x: 300, y: 2000 } });
    const fresh = build({ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: { ...titled, children: ["A", "B"] } }, { op: "add", el: { id: "note", type: "shape", x: 300, y: 2000 } });
    const v = foldView(treeIndex(folded), new Set(["tr-2"]));
    const shown = (id: string, freshId: string): [number, number] => [yOf(folded, id) - (v.shift.get(id) ?? 0), yOf(fresh, freshId)];
    const pairs: [string, string][] = [["tr-1", "tr-1"], ["tr-2", "tr-2"], ["tr-5", "tr-3"], ["note", "note"]];
    for (const [id, freshId] of pairs) {
      const [got, want] = shown(id, freshId);
      expect(got).toBe(want);
    }
    expect(v.frameH.get("tr")).toBe(hOf(fresh, "tr"));
  });

  // 乱数のテスト（fuzz.test.ts）と同じ決まり。親が 2 つ、輪の 2 つは、乱数で当たりにくい形を固定して残す
  test.each([
    ["親が 2 つある節", [{ op: "add", el: { id: "b3", type: "arrow", from: "tr-5", to: "tr-4" } }]],
    ["輪になった矢印", [{ op: "add", el: { id: "back", type: "arrow", from: "tr-4", to: "tr-1" } }]],
  ])("%s があっても、見える節は重ならない", (_name, extra) => {
    const els = tree(extra);
    for (const folded of [["tr-5"], ["tr-2"], ["tr-1"]]) {
      const v = foldView(treeIndex(els), new Set(folded));
      const shown = els.filter((e) => e.type === "shape" && !v.hidden.has(e.id)).map((e) => ({ x: e.x ?? 0, y: (e.y ?? 0) - (v.shift.get(e.id) ?? 0), w: e.w ?? 0, h: e.h ?? 0 }));
      for (const [i, p] of shown.entries()) for (const q of shown.slice(i + 1)) expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).toBe(false);
    }
  });
});

test("たたむボタンは、下の節が 3 つ以上の節にだけ出す（根は 4、A は 2）", () => {
  expect([...foldable(treeIndex(tree()))]).toEqual(["tr-1"]);
  expect([...foldable(treeIndex(tree([{ op: "add", el: { id: "a3", type: "shape", x: 600, y: 100, w: 100, h: 40 } }, { op: "add", el: { id: "aa3", type: "arrow", from: "tr-2", to: "a3" } }])))].sort()).toEqual(["tr-1", "tr-2"]);
});

describe("覚えたたたみを戻すか", () => {
  const saved = (id: string, label: string): Map<string, string> => new Map([[id, label]]);
  test.each([
    ["同じ id と文字なら戻す", [], saved("tr-2", "A"), ["tr-2"]],
    ["id が無ければ外す", [], saved("tr-9", "A"), []],
    ["text が変わったら外す", [{ op: "set", id: "tr-2", patch: { text: "A'" } }], saved("tr-2", "A"), []],
    ["title があれば title で照らす", [{ op: "set", id: "tr-2", patch: { title: "見出し" } }], saved("tr-2", "見出し"), ["tr-2"]],
    ["title が変わったら外す", [{ op: "set", id: "tr-2", patch: { title: "別" } }], saved("tr-2", "見出し"), []],
    ["title があれば、text だけ変わっても戻す", [{ op: "set", id: "tr-2", patch: { title: "見出し", text: "別" } }], saved("tr-2", "見出し"), ["tr-2"]],
    ["status や who を set しても外れない", [{ op: "set", id: "tr-2", patch: { status: "todo", who: "x" } }], saved("tr-2", "A"), ["tr-2"]],
    ["子が無くなった節は外す", [{ op: "rm", id: "tr-2-3" }, { op: "rm", id: "tr-2-4" }], saved("tr-2", "A"), []],
  ])("%s", (_name, extra, map, expected) => {
    expect([...liveFolds(treeIndex(tree(extra)), map)]).toEqual(expected);
  });
});

