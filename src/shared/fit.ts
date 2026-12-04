// 図形の文字が、箱に収まるかの見積もり。検査（check.ts）と、木として並べる枠の節の大きさ（tree-arrange.ts）が使う。
// 画面の CSS（board.css の .shape）と、画面の fitText に合わせてある。CSS の大きさや余白を変えたら、ここも直す
import { FONT, metaParts, NOTE_SUB_FONT, NOTE_TITLE_FONT, textWidth, type El, type ShapeKind } from "./model.ts";
import { plainText } from "./rich.ts";

/** 図形の文字は、これより小さくなったら読みにくい。これ未満にはしない（画面の fitText と同じ下限） */
export const SMALL_FONT = 11;
const MIN_FONT = 9;
const SHAPE_FONT = 15;
const LINE = 1.4;
/** 付箋の札の段（状態の札、tag、発言者を並べる 1 段）の高さ。どれか 1 つでもあれば、この高さを取る。画面の CSS（.shape .meta）と同じ値 */
const META_H = 21;

/**
 * 図形の中の、文字が入る場所の大きさ。画面の CSS（board.css の .shape と .s-* の padding）に合わせてある。
 * 割合の padding は、CSS では幅を基準に決まる。
 */
export function innerSize(kind: ShapeKind, w: number, h: number): { w: number; h: number } {
  switch (kind) {
    case "ellipse":
      return { w: w * 0.72, h: h - w * 0.24 };
    case "diamond":
      return { w: w * 0.6, h: h - w * 0.36 };
    case "hexagon":
    case "parallelogram":
      return { w: w * 0.64, h: h - 20 };
    case "cloud":
      return { w: w * 0.68, h: h - w * 0.34 };
    case "pill":
      return { w: w - 40, h: h - 20 };
    case "cylinder":
      return { w: w - 24, h: h - 38 };
    case "document":
      return { w: w - 24, h: h - 30 };
    case "queue":
      return { w: w - 42, h: h - 20 };
    default:
      return { w: w - 24, h: h - 20 };
  }
}

/**
 * 太字の文字の幅。付箋の見出しに使う。
 * WHY textWidth を使わない: textWidth は半角を一律 0.58em で見積もる。太字の半角はそれより広く、
 * 見積もりでは 1 行に入る見出し（「VALUE 案を外向けに掲げる」）が、画面では折り返した。
 * 測った値（2026-11-18、Chrome、Hiragino Sans の太字 15px、1 文字の px）:
 * 全角 15.0。大文字は W 16.2、M 15.1、そのほかは O と Q の 12.9 がいちばん広い（平均 11.7）。数字はどれも 11.1。
 * 小文字は平均 9.6（m は 15.8）。記号は % 14.5、@ 14.3、& 13.4。空白 5.0。
 * WHY 大文字と数字は、いちばん広い字の幅で見積もる: 平均で見積もると、M や W の並ぶ見出しが、検査に出ないまま画面で折り返す。
 * 多めに出るぶんには、見出しを短くすれば済む。
 * WHY 小文字は平均: 英単語の見出しはよくあり、いちばん広い字（m）で見積もると、入る見出しまで検査に出る。
 */
export function boldWidth(s: string, px: number): number {
  let em = 0;
  for (const ch of s) em += (ch.codePointAt(0) ?? 0) > 0xff ? 1 : /[WM%@&]/.test(ch) ? 1.08 : /[A-Z]/.test(ch) ? 0.86 : /[0-9]/.test(ch) ? 0.75 : 0.64;
  return em * px;
}

/** 付箋の見出しが、何行になるか。見出しが無ければ 0 */
export function titleLines(el: El): number {
  if (!el.title) return 0;
  const inner = innerSize(el.shape ?? "note", el.w ?? 0, el.h ?? 0);
  return Math.max(1, Math.ceil(boldWidth(el.title, NOTE_TITLE_FONT) / Math.max(NOTE_TITLE_FONT, inner.w)));
}

/** 図形の文字が収まる、いちばん大きい文字の大きさ。いちばん小さくしても収まらなければ null */
export function fittedFont(el: El): number | null {
  const inner = innerSize(el.shape ?? "note", el.w ?? 0, el.h ?? 0);
  // 本文が空なら、行は無い（見出しだけの付箋）
  const lines = el.text ? plainText(el.text).split("\n") : [];
  const heading = titleLines(el);
  const room = inner.h - (metaParts(el).length > 0 ? META_H : 0) - (heading > 0 ? heading * NOTE_TITLE_FONT * LINE + 2 : 0);
  for (let px = el.size ? FONT[el.size] : el.title ? NOTE_SUB_FONT : SHAPE_FONT; px >= MIN_FONT; px--) {
    const count = lines.reduce((n, l) => n + Math.max(1, Math.ceil(textWidth(l, px) / Math.max(px, inner.w))), 0);
    if (count * px * LINE <= room) return px;
  }
  return null;
}
