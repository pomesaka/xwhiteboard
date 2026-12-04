// 木として並べる枠（arrange: "tree"）の、節の位置と大きさ、枠の大きさを決める。
// 並べ直す時点と、下にあるものの押し下げは、列で並べるセクション（cols）と同じく、model.ts の arrangeSections が持つ。
// WHY 矢印から読む: 親子を別のデータに持つと、人が画面で足した付箋や矢印、エージェントの set と食い違う。ボードの矢印だけを元にする
import { fittedFont, SMALL_FONT } from "./fit.ts";
import { boxOf, DEFAULT_SIZE, GAP, PAD, sectionTop, type Box, type El } from "./model.ts";

/** 段の間（前の段のいちばん広い節の右の端から、次の段の左の端まで）。型の tree も使う */
export const TREE_GAP_X = 70;
/** 節の高さ。題名（title）の無い節は、付箋の既定の幅とこの高さで始める */
export const TREE_NODE_H = 72;
/** 付箋の欄（title）を持つ節の大きさ。見出しと本文の 2 段が入る */
const TITLED = { w: 300, h: 104 };
/** 文字が入らないときに、高さを伸ばす刻みと上限 */
const GROW = 8;
const MAX_NODE_H = 400;

/**
 * 節の大きさ。題名の有無で決まる幅と高さから始め、文字が読める大きさ（SMALL_FONT）より小さくなるなら、高さを伸ばす。
 * 書かれていた w・h は使わない。WHY: 節ごとに大きさが違うと、段の幅がそろわず、同じ深さの節が縦に並ばない
 */
export function treeNodeSize(el: El): { w: number; h: number } {
  const base = el.title ? TITLED : { w: DEFAULT_SIZE.shape.w, h: TREE_NODE_H };
  let h = base.h;
  for (; h < MAX_NODE_H; h += GROW) {
    const px = fittedFont({ ...el, w: base.w, h });
    if (px !== null && px >= SMALL_FONT) break;
  }
  return { w: base.w, h };
}

/** 上から、左から、id の順 */
function byPlace(p: El, q: El): number {
  return (p.y ?? 0) - (q.y ?? 0) || (p.x ?? 0) - (q.x ?? 0) || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
}

/**
 * 節の親。枠の中の節どうしをつなぐ矢印の from。親が 2 つある節は、要素の並びで先の矢印の親にする。
 * extra は、親が 2 つめの矢印。cycles は、親をたどると輪になる節（輪の上の節だけ。輪から伸びた枝は入れない）。
 * 並べ方と検査（check.ts の tree-shape）が、これで木でない形を見つける
 */
export function treeParents(nodes: readonly El[], els: readonly El[]): { parent: Map<string, string>; extra: El[]; cycles: Set<string> } {
  const ids = new Set(nodes.map((n) => n.id));
  const parent = new Map<string, string>();
  const extra: El[] = [];
  for (const a of els) {
    if (a.type !== "arrow" || typeof a.from !== "string" || typeof a.to !== "string" || a.from === a.to) continue;
    if (!ids.has(a.from) || !ids.has(a.to)) continue;
    if (parent.has(a.to)) extra.push(a);
    else parent.set(a.to, a.from);
  }
  // 親をたどって、2 度めに来た節から先が輪
  const cycles = new Set<string>();
  const done = new Set<string>();
  for (const n of nodes) {
    const path: string[] = [];
    let id: string | undefined = n.id;
    while (id !== undefined && !done.has(id) && !path.includes(id)) {
      path.push(id);
      id = parent.get(id);
    }
    if (id !== undefined && path.includes(id)) for (const c of path.slice(path.indexOf(id))) cycles.add(c);
    for (const p of path) done.add(p);
  }
  return { parent, extra, cycles };
}

/**
 * 木として並べる枠の、並べた後の節と、枠の幅と高さ。
 * members は枠の中身（場所をふさぐ要素）。そのうち図形が節で、ほかの中身（題名の文字など）は動かさない。木は、節より上にある中身の下から始める。
 * 根は親の無い節。兄弟と根どうしは、今の位置の上からの順。親は、子のまとまりの縦の真ん中に置く。
 * 矢印が輪になった節は、輪の中で左にある節を根にする
 */
export function layoutTree(c: El, cb: Box, members: readonly El[], els: readonly El[]): { cells: El[]; w: number; h: number } {
  const nodes = members.filter((m) => m.type === "shape").sort(byPlace);
  if (nodes.length === 0) return { cells: [], w: cb.w, h: cb.h };
  const header = members.filter((m) => m.type !== "shape");
  const { parent, cycles } = treeParents(nodes, els);
  const kids = new Map<string, El[]>(nodes.map((n) => [n.id, []]));
  for (const n of nodes) {
    const p = parent.get(n.id);
    if (p !== undefined) kids.get(p)?.push(n);
  }
  // 置く順の木。輪をたどらないように、1 度置いた節は飛ばす
  const order = new Map<string, El[]>();
  const depth = new Map<string, number>();
  const visit = (n: El, d: number): void => {
    depth.set(n.id, d);
    const mine: El[] = [];
    order.set(n.id, mine);
    for (const k of kids.get(n.id) ?? []) {
      if (depth.has(k.id)) continue;
      mine.push(k);
      visit(k, d + 1);
    }
  };
  const roots: El[] = [];
  // 輪は、輪の上の節のうち、左にある節（同じなら上、id）を根にする。輪から伸びた枝の節は根にしない
  // WHY 左から: 並べ直すと、根は左の段に、ほかの節は右の段に行く。上からの順で選ぶと、並べた後に輪の中の別の節が上に来て、次の並べ直しで根が変わる
  const loopFirst = nodes.filter((n) => cycles.has(n.id)).sort((p, q) => (p.x ?? 0) - (q.x ?? 0) || byPlace(p, q));
  for (const n of [...nodes.filter((n) => !parent.has(n.id)), ...loopFirst]) {
    if (depth.has(n.id)) continue;
    roots.push(n);
    visit(n, 0);
  }
  roots.sort(byPlace);
  const size = new Map(nodes.map((n) => [n.id, treeNodeSize(n)]));
  const colW: number[] = [];
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    colW[d] = Math.max(colW[d] ?? 0, size.get(n.id)?.w ?? 0);
  }
  const colX: number[] = [];
  let x = cb.x + PAD;
  for (const [d, w] of colW.entries()) {
    colX[d] = x;
    x += w + TREE_GAP_X;
  }
  /** 節と、その下の節が縦に取る高さ */
  const span = new Map<string, number>();
  const measure = (n: El): number => {
    const ks = order.get(n.id) ?? [];
    const block = ks.reduce((sum, k) => sum + measure(k), 0) + GAP * Math.max(0, ks.length - 1);
    const h = Math.max(size.get(n.id)?.h ?? 0, block);
    span.set(n.id, h);
    return h;
  };
  for (const r of roots) measure(r);
  const cells: El[] = [];
  const place = (n: El, top: number): void => {
    const s = size.get(n.id) ?? { w: 0, h: 0 };
    const all = span.get(n.id) ?? s.h;
    cells.push({ ...n, x: colX[depth.get(n.id) ?? 0] ?? cb.x + PAD, y: Math.round(top + (all - s.h) / 2), w: s.w, h: s.h });
    const ks = order.get(n.id) ?? [];
    const block = ks.reduce((sum, k) => sum + (span.get(k.id) ?? 0), 0) + GAP * Math.max(0, ks.length - 1);
    let at = top + (all - block) / 2;
    for (const k of ks) {
      place(k, at);
      at += (span.get(k.id) ?? 0) + GAP;
    }
  };
  const headerBoxes = header.flatMap((m) => boxOf(m) ?? []);
  // 木は、節より上にある中身（題名の文字）の下から始める。節より下にある中身は、木の始まりに数えない
  const firstY = Math.min(...nodes.map((n) => n.y ?? 0));
  const headerBottom = Math.max(-Infinity, ...headerBoxes.filter((b) => b.y < firstY).map((b) => b.y + b.h));
  let top = Math.max(cb.y + sectionTop(c), headerBottom + GAP * 2);
  for (const r of roots) {
    place(r, top);
    top += (span.get(r.id) ?? 0) + GAP;
  }
  const boxes = [...cells.map((m) => ({ r: (m.x ?? 0) + (m.w ?? 0), b: (m.y ?? 0) + (m.h ?? 0) })), ...headerBoxes.map((b) => ({ r: b.x + b.w, b: b.y + b.h }))];
  const right = Math.max(...boxes.map((b) => b.r));
  const bottom = Math.max(...boxes.map((b) => b.b));
  return { cells, w: right + PAD - cb.x, h: bottom + PAD - cb.y };
}
