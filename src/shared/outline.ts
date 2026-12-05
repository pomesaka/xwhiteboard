// xwb outline。ボードを、議題のセクションごとに、問い・結論と付箋の文字で読む。議事録を書く前に、エージェントが要素の型や id を推さずに読むため。
// 付箋がどのセクションに入るかは、まとめの帯と同じ決まり（summary.ts の sectionsOf）
import { boxOf, statusBadge, type El, type NoteStatus } from "./model.ts";
import { sectionsOf } from "./summary.ts";

/** 付箋 1 枚。書いてある項目だけを出す。状態は、まとめの帯と同じ読み（carriedFrom だけなら carried） */
export interface OutlineNote {
  id: string;
  title?: string;
  text?: string;
  status?: NoteStatus;
  who?: string;
  due?: string;
  tag?: string;
  carriedFrom?: string;
}

export interface OutlineSection {
  id: string;
  title?: string;
  question?: string;
  answer?: string;
  notes: OutlineNote[];
}

/** 上から、同じ高さなら左から */
function byPlace(p: El, q: El): number {
  const a = boxOf(p), b = boxOf(q);
  return (a?.y ?? 0) - (b?.y ?? 0) || (a?.x ?? 0) - (b?.x ?? 0);
}

function noteOf(el: El): OutlineNote {
  const status = statusBadge(el)?.status;
  return {
    id: el.id,
    ...(el.title === undefined ? {} : { title: el.title }),
    ...(el.text === undefined ? {} : { text: el.text }),
    ...(status === undefined ? {} : { status }),
    ...(el.who === undefined ? {} : { who: el.who }),
    ...(el.due === undefined ? {} : { due: el.due }),
    ...(el.tag === undefined ? {} : { tag: el.tag }),
    ...(el.carriedFrom === undefined ? {} : { carriedFrom: el.carriedFrom }),
  };
}

/**
 * セクション（透明な枠でない container）ごとの、問い・結論と付箋。セクションも付箋も、ボードの上の位置の順。
 * 入れ子のセクションは、それぞれが 1 つずつ並び、付箋はいちばん内側のセクションにだけ出る。どのセクションにも入らない付箋は loose
 */
export function outline(els: readonly El[]): { sections: OutlineSection[]; loose: OutlineNote[] } {
  const home = sectionsOf(els);
  const notes = els.filter((e) => e.type === "shape").sort(byPlace);
  const sections = els
    .filter((e) => e.type === "container" && e.frame !== "none")
    .sort(byPlace)
    .map((c) => ({
      id: c.id,
      ...(c.title === undefined ? {} : { title: c.title }),
      ...(c.question === undefined ? {} : { question: c.question }),
      ...(c.answer === undefined ? {} : { answer: c.answer }),
      notes: notes.filter((n) => home.get(n.id)?.id === c.id).map(noteOf),
    }));
  return { sections, loose: notes.filter((n) => !home.has(n.id)).map(noteOf) };
}
