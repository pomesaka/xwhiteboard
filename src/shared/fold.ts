// 木のたたみ（画面だけの状態）の、見せ方の判定。
// 画面（src/client/main.ts）だけが使う。ファイル、xwb shot、書き出し、検査は、たたみを見ない。
// WHY 木に専用の要素が無い: 型（template.ts）は、透明な枠・節・矢印に展開する。子は、枠の中身どうしをつなぐ矢印から読む
import { boxOf, GAP, isSolid, membersOf, PAD, type Box, type El } from "./model.ts";
import { layoutTree } from "./tree-arrange.ts";

/** 画面で、たたみを当てた後の見せ方 */
export interface FoldView {
  /** 画面から隠す要素（たたんだ節の下の節と、それらにつながる矢印と、それらを指すコメント） */
  hidden: Set<string>;
  /** 画面で上へずらす量。詰めた枠の中身だけが入る */
  shift: Map<string, number>;
  /** 詰めた枠の、画面の高さ */
  frameH: Map<string, number>;
  /** 見えている、たたんだ節ごとの、隠した節の数 */
  counts: Map<string, number>;
  /** 画面で動かせない要素（詰めた枠と、その中身）。画面の位置とファイルの座標が食い違うため */
  frozen: Set<string>;
}

/** たたみを覚えるときの、節の文字。描き直して文字が変わった節のたたみを外すのに使う */
export function foldSig(el: El): string {
  return el.title ?? el.text ?? "";
}

/**
 * ボードの木の形。透明な枠ごとの中身と、節の子。画面が描き直すたびに 1 回だけ作り、下の関数に渡す
 * WHY 1 回だけ作る: 節ごとに枠の中身を求め直すと、要素の数の 2 乗に枠の数を掛けた量になり、描き直すたびに走る
 */
export interface TreeIndex {
  els: readonly El[];
  /** 透明な枠の id → 枠と中身。中身は、その要素を含むいちばん内側（いちばん小さい）の透明な枠にだけ数える */
  frames: Map<string, { frame: El; members: El[] }>;
  /** 要素の id → 中身として数えた透明な枠の id */
  frameOfEl: Map<string, string>;
  /** 節の id → 子の id。同じ枠の中身どうしをつなぐ矢印のうち、from がこの節のものの to。並びは要素の並びの順 */
  kids: Map<string, string[]>;
}

export function treeIndex(els: readonly El[]): TreeIndex {
  const frames = new Map<string, { frame: El; members: El[] }>();
  const frameOfEl = new Map<string, string>();
  const area = new Map<string, number>();
  for (const frame of els) {
    if (frame.type !== "container" || frame.frame !== "none") continue;
    const b = boxOf(frame);
    area.set(frame.id, b ? b.w * b.h : Infinity);
    for (const m of membersOf(els, frame)) {
      const prev = frameOfEl.get(m.id);
      if (prev === undefined || (area.get(frame.id) ?? Infinity) < (area.get(prev) ?? Infinity)) frameOfEl.set(m.id, frame.id);
    }
    frames.set(frame.id, { frame, members: [] });
  }
  for (const el of els) {
    const f = frameOfEl.get(el.id);
    if (f !== undefined) frames.get(f)?.members.push(el);
  }
  const kids = new Map<string, string[]>();
  for (const a of els) {
    if (a.type !== "arrow" || typeof a.from !== "string" || typeof a.to !== "string" || a.from === a.to) continue;
    const f = frameOfEl.get(a.from);
    if (f === undefined || frameOfEl.get(a.to) !== f) continue;
    kids.set(a.from, [...(kids.get(a.from) ?? []), a.to]);
  }
  return { els, frames, frameOfEl, kids };
}

/** 節の子（TreeIndex の kids）。テストと、1 つの節だけを見る所が使う */
export function childrenOf(els: readonly El[], nodeId: string): string[] {
  return treeIndex(els).kids.get(nodeId) ?? [];
}

/** 子のある節の id の全部。画面が、たたむボタンを出す節を決めるのに使う */
export function treeParents(idx: TreeIndex): Set<string> {
  const solid = new Set(idx.els.filter(isSolid).map((e) => e.id));
  return new Set([...idx.kids.keys()].filter((id) => solid.has(id)));
}

/** たたむボタンを出す、下の節の数の下限。これより少ない枝は、たたんでも木が小さくならない */
export const MIN_FOLD = 3;

/** たたむボタンを出す節。下の節が MIN_FOLD 以上ある節（pomesaka の指定、2026-12-04） */
export function foldable(idx: TreeIndex): Set<string> {
  return new Set([...treeParents(idx)].filter((id) => descendantsOf(idx, id).size >= MIN_FOLD));
}

/**
 * 覚えたたたみ（id → 覚えたときの節の文字）のうち、今のボードで効くもの。
 * 外すのは、節が消えたとき、節の文字が変わったとき（人が画面で直したときも）、子が無くなったとき。
 * WHY 文字も見る: 型を描き直すと、節の id は根から数え直す。前に節を足すと番号がずれ、たたみが別の節に移るため
 */
export function liveFolds(idx: TreeIndex, saved: ReadonlyMap<string, string>, parents: ReadonlySet<string> = treeParents(idx)): Set<string> {
  const byId = new Map(idx.els.map((e) => [e.id, e]));
  const out = new Set<string>();
  for (const [id, sig] of saved) {
    const el = byId.get(id);
    if (el && foldSig(el) === sig && parents.has(id)) out.add(id);
  }
  return out;
}

/** 節の下の節の全部（節そのものは入れない）。矢印が輪になっていても止まる */
function descendantsOf(idx: TreeIndex, nodeId: string): Set<string> {
  const out = new Set<string>();
  const queue = [...(idx.kids.get(nodeId) ?? [])];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (id === nodeId || out.has(id)) continue;
    out.add(id);
    queue.push(...(idx.kids.get(id) ?? []));
  }
  return out;
}

/**
 * たたんだ節（folded）から、画面の見せ方を決める。
 * 詰め方は 2 つ。木として並べる枠（arrange）は、隠した節を除いて、ファイルと同じ並べ方（tree-arrange.ts の layoutTree）で並べ、縦のずれだけを使う。
 * arrange の無い枠（前のファイルの型の木）は、たたんだ節を葉とみなして、型（template.ts の tree）の決まりで並べ直す。
 * 節は、木のいちばん上の段から、葉ごとに 1 段（節の高さと GAP）を取り、親は子の段の真ん中に置く。横の位置は変えない。
 * 木でない中身（題名の文字など）と、枠の外は動かさない。
 * 詰めて空いて見える所にも、ファイルの上では隠した節がある。たたんでいる間にそこへ置いた要素は、開くと節と重なることがある（受け入れている。画面だけの状態にした代わり）
 * WHY 空いた段を詰めるのでなく並べ直す: 親は子の段の真ん中にあるので、子をたたんでも、親の箱が空いた段に残り、段だけを見ても詰まらない
 * box は、要素の四角の測り方（画面は描いた大きさ、テストは見積もり）。
 */
export function foldView(idx: TreeIndex, folded: ReadonlySet<string>, box: (el: El) => Box | null = boxOf): FoldView {
  const els = idx.els;
  const hidden = new Set<string>();
  const under = new Map<string, Set<string>>();
  for (const id of folded) {
    const d = descendantsOf(idx, id);
    if (d.size === 0) continue;
    under.set(id, d);
    for (const h of d) hidden.add(h);
  }
  const counts = new Map<string, number>();
  for (const [id, d] of under) if (!hidden.has(id)) counts.set(id, d.size);
  for (const el of els) {
    if (el.type === "arrow" && ((typeof el.from === "string" && hidden.has(el.from)) || (typeof el.to === "string" && hidden.has(el.to)))) hidden.add(el.id);
  }
  // 隠した節を指すコメント（on）も隠す。指す先が見えないと、何についてのコメントか読めない
  for (const el of els) if (el.type === "comment" && el.on !== undefined && hidden.has(el.on)) hidden.add(el.id);
  const shift = new Map<string, number>();
  const frameH = new Map<string, number>();
  const frozen = new Set<string>();
  const frames = new Map<string, { frame: El; members: El[] }>();
  for (const id of counts.keys()) {
    const f = idx.frameOfEl.get(id);
    const hit = f === undefined ? undefined : idx.frames.get(f);
    if (hit) frames.set(hit.frame.id, hit);
  }
  for (const { frame, members } of frames.values()) {
    const fb = box(frame);
    if (!fb) continue;
    frozen.add(frame.id);
    for (const m of members) frozen.add(m.id);
    // 木として並べる枠は、並べ直し（tree-arrange.ts）に、隠した節を除いて並べさせる。ファイルの木と同じ決まりで詰まる
    if (frame.arrange === "tree") {
      const visible = members.filter((m) => isSolid(m) && !hidden.has(m.id));
      const laid = layoutTree(frame, fb, visible, els.filter((e) => !hidden.has(e.id)));
      for (const n of laid.cells) {
        const was = members.find((m) => m.id === n.id);
        const y0 = was ? box(was)?.y : undefined;
        if (y0 !== undefined && n.y !== undefined && n.y !== y0) shift.set(n.id, y0 - n.y);
      }
      frameH.set(frame.id, laid.h);
      continue;
    }
    const boxes = new Map(members.flatMap((m) => {
      const b = box(m);
      return b ? [[m.id, b] satisfies [string, Box]] : [];
    }));
    const kids = new Map(members.map((m) => [m.id, (idx.kids.get(m.id) ?? []).filter((c) => boxes.has(c))]));
    const inTree = new Set<string>();
    for (const [id, cs] of kids) if (cs.length > 0) for (const t of [id, ...cs]) inTree.add(t);
    const yOf = (id: string): number => boxes.get(id)?.y ?? 0;
    // 木の段の上の端と、1 段の高さ。隠した節も数える（たたむ前の木の上の端から並べ直す）
    const top = Math.min(...[...inTree].map(yOf));
    const slot = Math.max(...[...inTree].map((id) => boxes.get(id)?.h ?? 0)) + GAP;
    const childIds = new Set([...kids.values()].flat());
    const roots = [...inTree].filter((id) => !childIds.has(id) && !hidden.has(id)).sort((p, q) => yOf(p) - yOf(q));
    // 親が 2 つある節や、輪になった矢印でも、1 度だけ置く。先に、置く順の木（子の並び）を決める
    const order = new Map<string, string[]>();
    const walk = (id: string): void => {
      order.set(id, []);
      for (const c of kids.get(id) ?? []) {
        if (order.has(c) || hidden.has(c)) continue;
        order.get(id)?.push(c);
        walk(c);
      }
    };
    for (const r of roots) if (!order.has(r)) walk(r);
    const leaves = (id: string): number => Math.max(1, (order.get(id) ?? []).reduce((n, c) => n + leaves(c), 0));
    let bottom = -Infinity;
    const place = (id: string, at: number): void => {
      const b = boxes.get(id);
      if (!b) return;
      const y = at + (leaves(id) * slot - GAP) / 2 - b.h / 2;
      if (y !== b.y) shift.set(id, b.y - y);
      bottom = Math.max(bottom, y + b.h);
      let t = at;
      for (const c of order.get(id) ?? []) {
        place(c, t);
        t += leaves(c) * slot;
      }
    };
    let at = top;
    for (const r of roots) {
      if (!order.has(r)) continue;
      place(r, at);
      at += leaves(r) * slot;
    }
    for (const m of members) {
      const b = boxes.get(m.id);
      if (b && !inTree.has(m.id) && !hidden.has(m.id)) bottom = Math.max(bottom, b.y + b.h);
    }
    if (bottom !== -Infinity) frameH.set(frame.id, bottom + PAD - fb.y);
  }
  return { hidden, shift, frameH, counts, frozen };
}
