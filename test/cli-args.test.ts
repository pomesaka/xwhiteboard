// CLI の引数の読み方（src/cli-args.ts）
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { arityError, MAX_POS, parseArgs } from "../src/cli-args.ts";

describe("位置引数の数", () => {
  // switch に足したコマンドを MAX_POS に載せ忘れると、余った引数を黙って捨てる元の作りに戻る
  test("cli.ts の switch のコマンドは、全部 MAX_POS に載っている", () => {
    const src = readFileSync(join(import.meta.dir, "../src/cli.ts"), "utf8");
    const cases = [...src.matchAll(/^ {4}case "([a-z]+)":/gm)].map((m) => m[1]);
    expect(cases.length).toBeGreaterThan(20);
    expect(cases.filter((c) => c === undefined || !(c in MAX_POS))).toEqual([]);
  });

  test.each(Object.entries(MAX_POS).filter(([, n]) => Number.isFinite(n)))("%s は %i 個まで通り、1 つ多いと断る", (cmd, max) => {
    const args = (n: number): string[] => Array.from({ length: n }, (_, i) => `a${i}`);
    expect(arityError(cmd, args(max))).toBeNull();
    expect(arityError(cmd, args(max + 1))).toBe(`${cmd} の引数が多い（余った引数: a${max}）。空白を含む文字は引用符で囲む`);
  });

  test.each(["rm", "move"])("%s は id をいくつでも取る", (cmd) => {
    expect(arityError(cmd, ["b", "1", "2", "3", "4", "5"])).toBeNull();
  });
});

describe("フラグ", () => {
  test.each<[string, string[], { pos: string[]; flags: [string, string][]; error?: string }]>([
    ["-o は --out", ["b", "-o", "x.png"], { pos: ["b"], flags: [["--out", "x.png"]] }],
    ["値を取らないフラグ", ["b", "--comments"], { pos: ["b"], flags: [["--comments", "true"]] }],
    ["- は位置引数（標準入力）", ["b", "-"], { pos: ["b", "-"], flags: [] }],
    ["知らないフラグは断る（打ち間違いが、次の引数を値として飲み込まない）", ["b", "--comment", "out.png"], { pos: ["b"], flags: [], error: "知らないフラグ: --comment" }],
    ["値を取るフラグの値が無い", ["b", "--scale"], { pos: ["b"], flags: [], error: "--scale の後に値を書く" }],
  ])("%s", (_name, argv, expected) => {
    const r = parseArgs(argv);
    expect({ pos: r.pos, flags: [...r.flags], ...(r.error === undefined ? {} : { error: r.error }) }).toEqual(expected);
  });
});
