// ローカルのファイルを返す決まりのうち、ファイルを見ずに決まる部分（src/shared/file-link.ts）
import { describe, expect, test } from "bun:test";
import { fileRule, fileUrlPath, isInside, parseFileUrlPath, repoRel, servedHeaders } from "../src/shared/file-link.ts";
import { resolveRef } from "../src/shared/rich.ts";
import { rng } from "./random.ts";

describe("返してよいパスか", () => {
  test.each([
    ["HTML", "notes/a.html", "text/html; charset=utf-8"],
    ["htm", "a.htm", "text/html; charset=utf-8"],
    ["Markdown は文字のまま見せる", "a.md", "text/plain; charset=utf-8"],
    ["テキスト", "a.txt", "text/plain; charset=utf-8"],
    ["PDF", "a.pdf", "application/pdf"],
    ["資料の HTML が読む CSS", "notes/s.css", "text/css; charset=utf-8"],
    ["資料の HTML が読む SVG", "img/a.svg", "image/svg+xml"],
    ["資料の HTML が読むフォント", "f/a.woff2", "font/woff2"],
  ])("%s", (_name, rel, mime) => {
    expect(fileRule(rel)).toEqual({ ok: true, mime });
  });

  test.each([
    [".git の下", ".git/config"],
    [". で始まるファイル", "notes/.env.md"],
    [".. を含む", "a/../b.md"],
    ["空の区切り", "a//b.md"],
    ["知らない拡張子", "a.exe"],
    ["JSON", "a.json"],
    ["拡張子が大文字", "a.HTML"],
    ["拡張子が無い", "Makefile"],
  ])("%s は断る", (_name, rel) => {
    expect(fileRule(rel).ok).toBe(false);
  });

  test.each([
    [". で始まる区切りは hidden", ".notes/a.md", "hidden"],
    ["知らない拡張子は type", "a.exe", "type"],
  ])("%s", (_name, rel, reason) => {
    const r = fileRule(rel);
    expect<string | null>(r.ok ? null : r.reason).toBe(reason);
  });
});

describe("ルートの下にあるか", () => {
  test.each([
    ["下のファイル", "/r/a.md", true],
    ["名前が前方一致するだけの隣のフォルダ", "/r2/a.md", false],
    ["上のフォルダ", "/a.md", false],
    ["ルートそのもの", "/r", false],
  ])("%s", (_name, path, expected) => {
    expect(isInside("/r", path)).toBe(expected);
  });

  test("どんな相対パスでも、ルートの下と判定したパスは、返してよい形なら区切りに .. を含まない", () => {
    const r = rng(1);
    const segs = ["a", "..", ".", "x.md", "b"];
    for (let i = 0; i < 2000; i++) {
      const ref = Array.from({ length: 1 + Math.floor(r() * 6) }, () => segs[Math.floor(r() * segs.length)]).join("/");
      const path = resolveRef("/r/boards/x.board.json", ref);
      if (!isInside("/r", path)) continue;
      const rel = path.slice("/r/".length);
      expect(rel.split("/")).not.toContain("..");
    }
  });
});

describe("リンクの、リポジトリのルートからの相対パス", () => {
  test.each([
    ["上のフォルダの資料", "../notes/a.html", "notes/a.html"],
    ["同じフォルダ", "a.md", "boards/a.md"],
    ["ルートの外", "../../x.md", null],
  ])("%s", (_name, ref, expected) => {
    expect(repoRel("/r", "/r/boards/x.board.json", ref)).toBe(expected);
  });
});

describe("返すファイルのヘッダー", () => {
  test.each([
    ["HTML は sandbox で動かす", "text/html; charset=utf-8", true],
    ["SVG は sandbox で動かす", "image/svg+xml", true],
    ["PDF は sandbox にしない（Chrome が内蔵のビューアで開かない）", "application/pdf", false],
    ["Markdown は sandbox にしない", "text/plain; charset=utf-8", false],
  ])("%s", (_name, mime, sandboxed) => {
    const h = servedHeaders(mime);
    expect(h["content-type"]).toBe(mime);
    expect(h["content-security-policy"]?.startsWith("sandbox ") ?? false).toBe(sandboxed);
    expect(h["referrer-policy"]).toBe("no-referrer");
  });
});

describe("ファイルを返す URL", () => {
  test.each([
    ["ふつうのパス", "/m/repo", "notes/a.html"],
    ["ルートに空白と日本語と記号", "/m/会議 #1/100%", "notes/a.html"],
    ["相対パスに記号と日本語", "/m/repo", "資料/a?b%c.md"],
  ])("%s は、組み立てて読み戻すと同じになる", (_name, root, rel) => {
    expect(parseFileUrlPath(fileUrlPath("tk", root, rel))).toEqual({ token: "tk", root, rel });
  });

  test("乱数の名前でも、組み立てて読み戻すと同じになる", () => {
    const r = rng(2);
    const chars = "aZ0 #%?&=+日本/.-_";
    const name = (): string => Array.from({ length: 1 + Math.floor(r() * 6) }, () => chars[Math.floor(r() * chars.length)]).join("").replaceAll("/", "x");
    for (let i = 0; i < 500; i++) {
      const root = `/${name()}/${name()}`;
      const rel = `${name()}/${name()}.md`;
      expect(parseFileUrlPath(fileUrlPath(name(), root, rel))?.rel).toBe(rel);
      expect(parseFileUrlPath(fileUrlPath("t", root, rel))?.root).toBe(root);
    }
  });

  test.each([
    ["区切りの中に隠した /", "/files/t/%2Fm%2Frepo/a%2F..%2F..%2Fx.md"],
    ["壊れた %", "/files/t/%2Fm/a%zz.md"],
    ["相対パスが無い", "/files/t/%2Fm"],
    ["/files/ でない", "/api/board"],
  ])("%s は読まない", (_name, pathname) => {
    expect(parseFileUrlPath(pathname)).toBeNull();
  });
});
