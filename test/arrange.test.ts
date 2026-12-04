// 木として並べる枠（arrange: "tree"）。並べ方は src/shared/tree-arrange.ts、並べ直す時点は model.ts の applyOps
import { describe, expect, test } from "bun:test";
import { checkBoard, LEVEL } from "../src/shared/check.ts";
import { applyOps, emptyDoc, parseEl, type Doc, type El } from "../src/shared/model.ts";
import { treeNodeSize } from "../src/shared/tree-arrange.ts";

type Op = Record<string, unknown>;

function run(...batches: Op[][]): Doc {
  let doc = emptyDoc("t");
  for (const ops of batches) {
    const r = applyOps(doc, ops);
    if (!r.ok) throw new Error(r.error);
    doc = r.value.doc;
  }
  return doc;
}
const get = (doc: Doc, id: string): El | undefined => doc.elements.find((e) => e.id === id);
const add = (el: Op, extra: Op = {}): Op => ({ op: "add", el, ...extra });
const set = (id: string, patch: Op): Op => ({ op: "set", id, patch });
const arrow = (from: string, to: string): Op => add({ id: `${from}-${to}`, type: "arrow", from, to });

/** 枠 t は (100,100)。節は中心が枠の中に入る場所に置く。r の子が a（上）と b（下） */
const frame = (extra: Op = {}): Op => add({ id: "t", type: "container", frame: "none", arrange: "tree", x: 100, y: 100, w: 600, h: 400, ...extra });
const node = (id: string, x: number, y: number, extra: Op = {}): Op => add({ id, type: "shape", text: id, x, y, ...extra });
const basic = [frame(), node("r", 130, 130), node("a", 400, 130), node("b", 400, 300), arrow("r", "a"), arrow("r", "b")];
/** 場所を書かずに in で足した r・a・b と、r から a・b への矢印 */
const inTree = [...["r", "a", "b"].map((id) => add({ id, type: "shape", text: id }, { in: "t" })), arrow("r", "a"), arrow("r", "b")];
const at = (x: number, y: number, w = 220, h = 72): Op => ({ x, y, w, h });

// 段の x: 124、414（124 + 220 + 70）。葉は 124 から 72 + 16 ずつ。親は子のまとまりの真ん中
describe("節を、矢印の親子で木に並べる", () => {
  const rows: [string, Op[][], Record<string, Op>][] = [
    ["根を左に、子を右の段へ。親は子の真ん中", [basic], { r: at(124, 168), a: at(414, 124), b: at(414, 212), t: { w: 558, h: 208 } }],
    ["兄弟の順は、今の位置の上から。子を兄の上へ動かすと入れ替わる", [basic, [set("b", { y: 110 })]], { b: at(414, 124), a: at(414, 212) }],
    ["題名のある節は 300×104 で、次の段はその幅から 70 右。子が低ければ、親の真ん中にそろえる", [[frame(), node("r", 130, 130, { title: "T" }), node("a", 400, 130), arrow("r", "a")]], { r: at(124, 124, 300, 104), a: at(494, 140) }],
    ["親が 2 つある節は、先の矢印の親の下に置く", [[...basic, arrow("a", "b")]], { a: at(414, 124), b: at(414, 212) }],
    ["全部が輪なら、左にある節を根にする", [[frame(), node("r", 130, 130), node("a", 400, 130), arrow("r", "a"), arrow("a", "r")]], { r: at(124, 124), a: at(414, 124) }],
    // 輪から伸びた枝の d は、輪より左にあっても根にしない
    ["輪から伸びた枝の節は、輪より左にあっても根にしない", [[frame(), node("r", 200, 130), node("a", 400, 130), node("d", 105, 300), arrow("r", "a"), arrow("a", "r"), arrow("a", "d")]], { r: at(124, 124), a: at(414, 124), d: { x: 704, y: 124 } }],
    ["親を消すと、子が根になって並ぶ", [basic, [{ op: "rm", id: "r" }]], { a: at(124, 124), b: at(124, 212) }],
    ["節を枠の外へ出すと、その場所に残り、残りを並べ直す", [basic, [set("a", { x: 2000, y: 2000 })]], { a: { x: 2000, y: 2000 }, r: at(124, 124), b: at(414, 124) }],
    ["矢印でつながらない付箋も、根として並ぶ", [[...basic, node("z", 130, 400)]], { z: at(124, 300), t: { h: 296 } }],
    ["節より上にある文字は動かさず、木はその下から", [[frame(), add({ id: "h", type: "text", text: "題", x: 124, y: 124, w: 200 }), node("r", 130, 200)]], { h: { x: 124, y: 124 }, r: at(124, 180) }],
    ["in で足すと、場所は並べ直しが決める", [[frame({ h: 100 }), ...inTree]], { r: at(124, 168), a: at(414, 124), b: at(414, 212) }],
    ["枠が下へ伸びたら、下のものを押し下げる", [[frame({ h: 100 }), add({ id: "u", type: "shape", x: 100, y: 250, w: 100, h: 50 }), ...inTree]], { t: { h: 208 }, u: { y: 368 } }],
    // 枠の右の外にある付箋 z は、段が増えて枠が右へ伸びても、枠に取り込まれず、伸びた右の端から 60 空けてずれる
    ["枠が右へ伸びたら、右のものをずらす", [basic, [node("z", 760, 130)], [add({ id: "c", type: "shape", text: "c" }, { in: "t" }), arrow("a", "c")]], { c: { x: 704 }, t: { w: 848 }, z: { x: 1008, y: 130 } }],
    ["節を指すコメントは、節に付いていく", [basic, [add({ id: "k", type: "comment", x: 420, y: 220, on: "b" })], [{ op: "rm", id: "a" }]], { b: at(414, 124), k: { x: 420, y: 132 } }],
    ["arrange を null にすると、並べ直しをやめる", [basic, [set("t", { arrange: null })], [set("a", { x: 400, y: 160 })]], { a: { x: 400, y: 160 }, b: at(414, 212) }],
  ];
  test.each(rows)("%s", (_name, batches, want) => {
    const doc = run(...batches);
    for (const [id, fields] of Object.entries(want)) expect(get(doc, id)).toMatchObject(fields);
    // 並べ終わった後は、何もしない操作で何も動かない
    const again = applyOps(doc, [{ op: "title", title: "t" }]);
    expect(again.ok && again.value.updated.filter((e) => e.type !== "container" || e.id === "t")).toEqual([]);
  });

  test("文字が入らない節は高さを伸ばし、下の兄弟がその分下がる", () => {
    const doc = run(basic, [set("a", { text: "長い本文を書いた節。".repeat(8) })]);
    const a = get(doc, "a");
    expect(a?.h).toBeGreaterThan(72);
    expect(get(doc, "b")?.y).toBe((a?.y ?? 0) + (a?.h ?? 0) + 16);
  });

  test("型の tree が作る枠には arrange が付く", () => {
    const doc = run([{ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: { text: "根", children: ["A"] } }]);
    expect(get(doc, "tr")?.arrange).toBe("tree");
  });
});

test("木の枠に in で足せるのは図形だけ", () => {
  const r = applyOps(run([frame()]), [add({ id: "x", type: "text", text: "x" }, { in: "t" })]);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toContain("図形（shape）だけ");
});

describe("節の大きさ", () => {
  test.each([
    ["題名の無い節", { text: "a" }, { w: 220, h: 72 }],
    ["題名のある節", { title: "T", text: "a" }, { w: 300, h: 104 }],
    ["書いた w・h は使わない", { text: "a", w: 500, h: 300 }, { w: 220, h: 72 }],
  ])("%s", (_name, fields, want) => {
    expect(treeNodeSize({ id: "n", type: "shape", ...fields })).toEqual(want);
  });
});

describe("arrange の書き方", () => {
  test.each([
    ['"tree" 以外の値', { type: "container", arrange: "grid" }, "arrange は"],
    ["cols と一緒", { type: "container", arrange: "tree", cols: 2 }, "cols と arrange は一緒に書けない"],
    ["セクションでない要素", { type: "shape", arrange: "tree" }, "arrange"],
  ])("%s は断る", (_name, fields, message) => {
    const r = parseEl({ id: "x", x: 0, y: 0, w: 100, h: 100, ...fields });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });
});

describe("check の tree-shape", () => {
  const kinds = (doc: Doc): string[] => checkBoard(doc, { style: true }).filter((i) => i.kind === "tree-shape").map((i) => i.ids[0] ?? "");
  test.each([
    ["木の形なら出ない", [basic], []],
    ["親が 2 つある節は、後の矢印を出す", [[...basic, arrow("a", "b")]], ["a-b"]],
    ["輪も出す。輪から伸びた枝は入れない", [[frame(), node("r", 130, 130), node("a", 400, 130), node("d", 400, 300), arrow("r", "a"), arrow("a", "r"), arrow("a", "d")]], ["r"]],
    ["arrange の無い枠では出ない", [[...basic, arrow("a", "b"), set("t", { arrange: null })]], []],
  ])("%s", (_name, batches, want) => {
    expect(kinds(run(...batches))).toEqual(want);
  });
  test("書き方の提案（style）", () => expect(LEVEL["tree-shape"]).toBe("style"));
});
