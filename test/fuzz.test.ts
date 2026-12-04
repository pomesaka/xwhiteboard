// 乱数の操作で、手で書いた例が通らない組み合わせを確かめる。種は固定で、何回走らせても同じ操作になる。
// 回数は、ふだんは数秒で終わる数。増やすときは XWB_FUZZ_SEEDS=3000 bun test test/fuzz.test.ts
// 落ちたら、出力の seed と操作を、手で書いたテスト（model.test.ts、restore.test.ts）に写してから直す。
import { expect, test } from "bun:test";
import { applyOps, boxOf, emptyDoc, isRecord, isSolid, membersOf, OUTER_GAP, type Box } from "../src/shared/model.ts";
import { agentOp, bandOverlaps, board, gesture, int, overlaps, randomTreeRoot, rng, violations } from "./random.ts";
import { checkBoard } from "../src/shared/check.ts";
import { treeParents } from "../src/shared/tree-arrange.ts";
import { foldView, treeIndex } from "../src/shared/fold.ts";
import { send, undone, type Op } from "./screen.ts";
import { filterOf } from "../src/shared/summary.ts";

const SEEDS = Number(process.env.XWB_FUZZ_SEEDS ?? 150);
/** 回数を増やしたときに、時間切れにならないようにする */
const TIMEOUT = 5000 + SEEDS * 20;

test("エージェントの操作のまとまりを続けても、列で並べるセクションの決まりが破れない", () => {
  const broken: unknown[] = [];
  let batches = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    let doc = emptyDoc("t");
    let n = 0;
    for (let step = 0; step < 14; step++) {
      // まとまりの中の操作は、前の操作までをかけた仮のボードを見て作る
      const batch: Op[] = [];
      let view = doc;
      const size = 1 + Math.floor(r() * 4);
      for (let i = 0; i < size; i++) {
        const op = agentOp(r, view, n++);
        const t = applyOps(view, [op]);
        if (!t.ok) continue;
        view = t.value.doc;
        batch.push(op);
      }
      const res = applyOps(doc, batch);
      if (!res.ok) continue;
      const kinds = violations(doc, batch);
      if (kinds.length > 0) {
        broken.push({ seed, step, kinds, batch });
        break;
      }
      batches++;
      doc = res.value.doc;
    }
  }
  expect(broken).toEqual([]);
  expect(batches).toBeGreaterThan(SEEDS * 5);
}, TIMEOUT);

test("画面の操作は、決まりを破らず、「元に戻す」と、要素の中身も重なり順も、元に戻る", () => {
  const broken: unknown[] = [];
  let tried = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    const doc = board(r);
    for (let i = 0; i < 12; i++) {
      const g = gesture(r, doc, i);
      const sent = g && g.ops.length > 0 ? send(doc, g) : null;
      if (!g || !sent) continue;
      tried++;
      const back = undone(sent.applied.doc, sent.undo);
      if (!Bun.deepEquals(back.elements, doc.elements)) broken.push({ seed, i, kind: g.kind, ops: g.ops, undo: sent.undo });
      // 画面の操作でも、決まりは破れない。自由に置くセクションどうしは重ねて置けるので、セクションの重なりだけは見ない
      const kinds = violations(doc, g.ops).filter((k) => k !== "セクションが重なる");
      if (kinds.length > 0) broken.push({ seed, i, kind: g.kind, kinds, ops: g.ops });
    }
  }
  expect(broken).toEqual([]);
  expect(tried).toBeGreaterThan(SEEDS * 5);
}, TIMEOUT);

test("画面の操作と「元に戻す」の間に、エージェントの操作を挟んでも、決まりが破れない", () => {
  const broken: unknown[] = [];
  let tried = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    const doc = board(r);
    for (let i = 0; i < 12; i++) {
      const g = gesture(r, doc, i);
      const sent = g && g.ops.length > 0 ? send(doc, g) : null;
      if (!g || !sent) continue;
      // エージェントが、1〜2 個の操作を、1 つずつ送る
      let later = sent.applied.doc;
      const agent: Op[] = [];
      for (let k = 0; k < 1 + Math.floor(r() * 2); k++) {
        const op = agentOp(r, later, 100 + i * 10 + k);
        const res = applyOps(later, [op]);
        if (!res.ok) continue;
        later = res.value.doc;
        agent.push(op);
      }
      const back = undone(later, sent.undo);
      // WHY 外す: 戻す操作がセクションの場所か幅を書くときに、その場所が、エージェントの足したセクションや、伸びたセクションでふさがっていると、重なる。
      // 戻す操作は断らない（断ると、戻せるはずの残りまで戻らない）。重なった先の決まりは、扱わない。
      // 戻す操作が高さだけを戻すセクションは外さない（下を詰められていたら、押し下げて離す）
      const sites = (id: unknown, patch: unknown): boolean => isRecord(patch) && ["x", "y", "w"].some((k) => k in patch) && later.elements.find((e) => e.id === id)?.type === "container";
      const resited = sent.undo.some((u) => Array.isArray(u.set) && u.set.some((item) => isRecord(item) && sites(item.id, item.patch))) || sent.undo.some((u) => Array.isArray(u.add) && u.add.some((el) => isRecord(el) && el.type === "container"));
      const before = overlaps(later);
      if (resited && [...overlaps(back)].some((pair) => !before.has(pair))) continue;
      tried++;
      // 元と同じにはならない。確かめるのは、崩れないこと
      const kinds = violations(later, sent.undo);
      // 列で並べるセクションの中身だった要素は、戻す操作が場所を書くか消すかしていなければ、戻した後も、同じセクションの中身
      const moved = new Set(sent.undo.flatMap((u) => [...(Array.isArray(u.rm) ? u.rm : []), ...(Array.isArray(u.set) ? u.set.flatMap((item) => (isRecord(item) && isRecord(item.patch) && ("x" in item.patch || "y" in item.patch) ? [item.id] : [])) : [])]));
      for (const c of later.elements.filter((e) => e.type === "container" && e.cols !== undefined)) {
        const now = back.elements.find((e) => e.id === c.id);
        if (!now || now.cols === undefined) continue;
        const still = new Set(membersOf(back.elements, now).map((m) => m.id));
        if (membersOf(later.elements, c).some((m) => isSolid(m) && !moved.has(m.id) && !still.has(m.id))) kinds.push("中身だった要素が、セクションから外れる");
      }
      // 戻す操作が場所を書いたまとめの帯は、戻した場所で、下の要素に重ならない（その間にエージェントが行を増やしていても、押し下げる）
      const bandsSited = new Set(sent.undo.flatMap((u) => (Array.isArray(u.set) ? u.set.flatMap((item) => (isRecord(item) && isRecord(item.patch) && ("y" in item.patch || "x" in item.patch) && later.elements.find((e) => e.id === item.id)?.type === "summary" ? [item.id] : [])) : [])));
      // 見るのは、帯の上の端と同じか下から始まる要素（入っているセクションも）との重なり。
      // WHY 上から始まる要素を外す: 帯が離れている間に、エージェントが、帯の空けた場所へ、上から要素を動かしている（compact、帯を足す）ことがある。
      // セクションの場所を戻すときと同じに、戻した場所がふさがっている形は扱わない
      const was = new Set([...bandOverlaps(later), ...bandOverlaps(doc)]);
      const topOf = (id: string): number => {
        const el = back.elements.find((e) => e.id === id);
        const home = back.elements.filter((c) => c.type === "container" && el !== undefined && membersOf(back.elements, c).some((m) => m.id === id));
        return Math.min(boxOf(el ?? { id, type: "shape" })?.y ?? Infinity, ...home.map((c) => c.y ?? Infinity));
      };
      const fresh = [...bandOverlaps(back)].filter((pair) => {
        const [band, other] = pair.split("/");
        const bandY = back.elements.find((e) => e.id === band)?.y ?? 0;
        return !was.has(pair) && bandsSited.has(band ?? "") && topOf(other ?? "") >= bandY;
      });
      if (fresh.length > 0) kinds.push("戻した帯が、下の要素に重なる");
      if (kinds.length > 0) broken.push({ seed, i, kind: g.kind, kinds, ops: g.ops, agent, undo: sent.undo });
    }
  }
  expect(broken).toEqual([]);
  expect(tried).toBeGreaterThan(SEEDS * 5);
}, TIMEOUT);

test("付箋の状態を変えて、まとめの帯が伸び縮みしても、帯が、重なっていなかった要素に重ならない", () => {
  const broken: unknown[] = [];
  let tried = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    let doc = board(r);
    for (let i = 0; i < 12; i++) {
      const bands = doc.elements.filter((e) => e.type === "summary");
      const notes = doc.elements.filter((e) => e.type === "shape");
      const band = bands[Math.floor(r() * bands.length)];
      const note = notes[Math.floor(r() * notes.length)];
      if (!band || !note) break;
      // 帯が集める状態を付けるか、外す。付箋の場所と大きさは変えない
      // 帯の条件に当てはまる値を付箋に書くか、状態を外す
      const filter = filterOf(band);
      const fit = { status: filter?.status ?? "decided", carriedFrom: null, ...(filter?.who === undefined ? {} : { who: filter.who }), ...(filter?.tag === undefined ? {} : { tag: filter.tag }) };
      const op: Op = { op: "set", id: note.id, patch: r() < 0.6 ? fit : { status: null, carriedFrom: null } };
      const res = applyOps(doc, [op]);
      if (!res.ok) continue;
      tried++;
      const before = bandOverlaps(doc);
      const fresh = [...bandOverlaps(res.value.doc)].filter((pair) => !before.has(pair));
      const kinds = violations(doc, [op]);
      if (fresh.length > 0 || kinds.length > 0) {
        broken.push({ seed, i, op, fresh, kinds });
        break;
      }
      doc = res.value.doc;
    }
  }
  expect(broken).toEqual([]);
  expect(tried).toBeGreaterThan(SEEDS * 3);
}, TIMEOUT);

test("場所を書かずに足したセクションと型は、帯の段に入らず、帯から 60 以上離れ、その後の format で帯は動かない", () => {
  const broken: unknown[] = [];
  let tried = 0;
  const apart = (a: Box, b: Box): boolean => a.x + a.w + OUTER_GAP <= b.x || b.x + b.w + OUTER_GAP <= a.x || a.y + a.h + OUTER_GAP <= b.y || b.y + b.h + OUTER_GAP <= a.y;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    let doc = board(r);
    // 帯の段。いくつかの帯を、セクションの上に、場所を書いて並べる。帯は行の無い条件にして、高さを 108 にそろえる（帯の段がセクションにかからない）
    const top = Math.min(0, ...doc.elements.flatMap((e) => (boxOf(e)?.y ?? [])));
    const bands = Math.floor(r() * 4) + 1;
    const withBands = applyOps(doc, Array.from({ length: bands }, (_, i) => ({ op: "add", el: { id: `band${i}`, type: "summary", show: { tag: "無い札" }, x: i * 540 + Math.floor(r() * 3) * 100, y: top - 400 + Math.floor(r() * 3) * 40 } })));
    if (!withBands.ok) {
      broken.push({ seed, bands: withBands.error });
      continue;
    }
    doc = withBands.value.doc;
    tried += 1;
    const kinds = [
      { op: "add", el: { id: "new", type: "container" } },
      { op: "template", kind: "tree", id: "new", root: { text: "根", children: ["a", "b"] } },
      { op: "template", kind: "versus", id: "new", left: { title: "左" }, right: { title: "右" } },
      { op: "template", kind: "matrix", id: "new", xAxis: { label: "x", low: "l", high: "h" }, yAxis: { label: "y", low: "l", high: "h" }, cells: [[{ title: "a" }, { title: "b" }], [{ title: "c" }, { title: "d" }]] },
    ];
    const op = kinds[Math.floor(r() * kinds.length)];
    const added = applyOps(doc, [op]);
    if (!added.ok) {
      broken.push({ seed, error: added.error });
      continue;
    }
    const after = added.value.doc;
    const placed = boxOf(after.elements.find((e) => e.id === "new") ?? { id: "x", type: "shape" });
    const bandBoxes = after.elements.flatMap((e) => (e.type === "summary" ? [{ id: e.id, box: boxOf(e) }] : []));
    for (const b of bandBoxes) if (placed && b.box && !apart(placed, b.box)) broken.push({ seed, near: b.id, placed, band: b.box });
    // 帯の段に入らない。WHY: 帯の段の右に置くと、後から場所を書いて足した帯とぶつかる（会議のボードで起きた）
    const rowBottom = Math.min(...bandBoxes.flatMap((b) => (b.box ? [b.box.y + b.box.h] : [])));
    if (placed && placed.y < rowBottom + OUTER_GAP) broken.push({ seed, inBandRow: placed, rowBottom });
    const formatted = applyOps(after, [{ op: "format" }]);
    if (!formatted.ok) {
      broken.push({ seed, format: formatted.error });
      continue;
    }
    for (const b of bandBoxes) {
      const now = boxOf(formatted.value.doc.elements.find((e) => e.id === b.id) ?? { id: "x", type: "shape" });
      if (now?.x !== b.box?.x || now?.y !== b.box?.y) broken.push({ seed, moved: b.id, before: b.box, after: now });
    }
  }
  expect(broken).toEqual([]);
  expect(tried).toBe(SEEDS);
}, TIMEOUT);

test("木の形とたたむ節をどう選んでも、見える節は重ならず、詰めた枠に収まり、枠は高くならない", () => {
  const broken: unknown[] = [];
  let tried = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    const ops: Op[] = [{ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: randomTreeRoot(r) }];
    // 枠の外の付箋と、木をまたぐ矢印、輪になる矢印を混ぜる
    ops.push({ op: "add", el: { id: "out", type: "shape", x: 3000, y: 0 } });
    const res = applyOps(emptyDoc("t"), ops);
    if (!res.ok) throw new Error(res.error);
    let els = res.value.doc.elements;
    const nodes = els.filter((e) => e.type === "shape" && e.id.startsWith("tr-"));
    const pick = (): string => nodes[Math.floor(r() * nodes.length)]?.id ?? "tr-1";
    const extra: Op[] = [{ op: "add", el: { id: "x1", type: "arrow", from: "out", to: pick() } }];
    if (r() < 0.3) extra.push({ op: "add", el: { id: "x2", type: "arrow", from: pick(), to: pick() } });
    // 自分を指す矢印（pick が同じ節を選んだとき）も、断られずに足せる
    const more = applyOps(res.value.doc, extra);
    if (!more.ok) throw new Error(more.error);
    els = more.value.doc.elements;
    const folded = new Set(nodes.filter(() => r() < 0.3).map((n) => n.id));
    const v = foldView(treeIndex(els), folded);
    if (v.counts.size === 0) continue;
    tried++;
    const shown = els.flatMap((e) => {
      const b = e.type === "shape" && !v.hidden.has(e.id) ? boxOf(e) : null;
      return b && e.id.startsWith("tr-") ? [{ id: e.id, ...b, y: b.y - (v.shift.get(e.id) ?? 0) }] : [];
    });
    const frame = els.find((e) => e.id === "tr");
    const fh = v.frameH.get("tr");
    const problems: string[] = [];
    for (const [i, p] of shown.entries()) for (const q of shown.slice(i + 1)) if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) problems.push(`重なり ${p.id} ${q.id}`);
    if (fh === undefined || frame?.h === undefined || frame.y === undefined) problems.push("枠の高さが無い");
    else {
      if (fh > frame.h) problems.push(`枠が高くなった ${fh} > ${frame.h}`);
      for (const p of shown) if (p.y < frame.y || p.y + p.h > frame.y + fh) problems.push(`枠の外 ${p.id}`);
    }
    for (const a of els) if (a.type === "arrow" && !v.hidden.has(a.id) && [a.from, a.to].some((end) => typeof end === "string" && v.hidden.has(end))) problems.push(`隠した節への矢印が見える ${a.id}`);
    if (problems.length > 0) broken.push({ seed, folded: [...folded], problems: problems.slice(0, 3) });
  }
  expect(broken).toEqual([]);
  expect(tried).toBeGreaterThan(SEEDS / 3);
}, TIMEOUT);

test("木として並べる枠に、節を足す・消す・文字を伸ばす・動かすを重ねても、節は重ならず、枠に収まり、子は親より右の段にある", () => {
  const broken: unknown[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed);
    let doc = emptyDoc("t");
    const first = applyOps(doc, [{ op: "template", kind: "tree", id: "tr", x: 0, y: 0, root: randomTreeRoot(r) }, { op: "add", el: { id: "below", type: "shape", x: 0, y: 2400 } }]);
    if (!first.ok) throw new Error(first.error);
    doc = first.value.doc;
    for (let step = 0; step < 6; step++) {
      const nodes = doc.elements.filter((e) => e.type === "shape" && e.id !== "below");
      const pick = (): string => nodes[Math.floor(r() * nodes.length)]?.id ?? "tr-1";
      const k = r();
      const id = `n${step}`;
      const ops: Op[] =
        k < 0.35
          ? [{ op: "add", in: "tr", el: { id, type: "shape", text: id } }, { op: "add", el: { id: `a${step}`, type: "arrow", from: pick(), to: id } }]
          : k < 0.5
            ? [{ op: "rm", id: pick() }]
            : k < 0.7
              ? [{ op: "set", id: pick(), patch: { text: "長い本文。".repeat(int(r, 1, 12)) } }]
              : k < 0.85
                ? [{ op: "set", id: pick(), patch: { y: int(r, 0, 600) } }]
                : [{ op: "add", el: { id: `a${step}`, type: "arrow", from: pick(), to: pick() } }];
      const res = applyOps(doc, ops);
      if (!res.ok) continue;
      doc = res.value.doc;
      const frame = doc.elements.find((e) => e.id === "tr");
      const fb = frame ? boxOf(frame) : null;
      // 節を枠の外へ動かすと、木から外れる（その場所に残る）。見るのは、枠の中身の節だけ
      const inside = frame ? membersOf(doc.elements, frame).filter((e) => e.type === "shape") : [];
      const problems: string[] = [];
      const boxes = inside.flatMap((e) => {
        const b = boxOf(e);
        return b ? [{ id: e.id, ...b }] : [];
      });
      for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) problems.push(`重なり ${p.id} ${q.id}`);
      if (fb) for (const p of boxes) if (p.x < fb.x || p.y < fb.y || p.x + p.w > fb.x + fb.w || p.y + p.h > fb.y + fb.h) problems.push(`枠の外 ${p.id}`);
      const { parent } = treeParents(inside, doc.elements);
      const byId = new Map(boxes.map((b) => [b.id, b]));
      // 矢印が木になっているとき（検査の tree-shape が出ないとき）だけ、子は親より右の段にある。輪では、輪の中の左の節を根にするため
      const treeShaped = !checkBoard(doc, { style: true }).some((i) => i.kind === "tree-shape");
      for (const [child, par] of parent) {
        const c = byId.get(child);
        const p = byId.get(par);
        if (treeShaped && c && p && c.x <= p.x) problems.push(`子 ${child} が親 ${par} より右でない`);
      }
      const again = applyOps(doc, [{ op: "title", title: "t" }]);
      if (again.ok && again.value.updated.length > 0) problems.push(`落ち着いていない ${again.value.updated.map((e) => e.id).join(",")}`);
      const below = doc.elements.find((e) => e.id === "below");
      if (fb && below && (below.y ?? 0) < fb.y + fb.h) problems.push("下の付箋が枠に入った");
      if (problems.length > 0) {
        broken.push({ seed, step, ops, problems: problems.slice(0, 3) });
        break;
      }
    }
  }
  expect(broken).toEqual([]);
}, TIMEOUT);
