// CLI（src/cli.ts）を、サーバーを別のプロセスで立てて、コマンドとして打って確かめる。
// HOME を一時フォルダにして、本物の ~/.cache/xwb（トークン）に触らない
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { membersOf, parseDoc, type Doc } from "../src/shared/model.ts";

const home = mkdtempSync(join(tmpdir(), "xwb-cli-"));
const board = join(home, "b", "x.board.json");
// WHY 決まったポートを使わない: 4747（会議で開いている画面）や、ほかの確かめのサーバーとぶつからないように
const port = 20000 + Math.floor(Math.random() * 20000);
const env = { ...process.env, HOME: home, XWB_PORT: String(port) };
const cli = join(import.meta.dir, "../src/cli.ts");
let server: Subprocess | null = null;
/** サーバーが書いたトークン（HOME を差し替えたので、本物とは別） */
const token = (): string => readFileSync(join(home, ".cache", "xwb", "token"), "utf8").trim();

function xwb(...args: string[]): { code: number; out: string; err: string } {
  const p = Bun.spawnSync(["bun", cli, ...args], { env });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

function read(): Doc {
  const r = parseDoc(readFileSync(board, "utf8"));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

beforeAll(async () => {
  mkdirSync(join(home, "b"));
  server = Bun.spawn(["bun", cli, "serve"], { env, stdout: "ignore", stderr: "ignore" });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    up = await fetch(`http://127.0.0.1:${port}/api/ping`).then((r) => r.ok).catch(() => false);
    if (!up) await Bun.sleep(100);
  }
  if (!up) throw new Error(`サーバーが ${port} で立たない`);
  expect(xwb("open", board, "--no-open").code).toBe(0);
});

afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

describe("xwb move", () => {
  test("いくつもの id を順にセクションへ移し、移した id を返す", () => {
    expect(xwb("add", board, JSON.stringify([{ id: "s", type: "container", x: 0, y: 0, cols: 1 }, { id: "a", type: "shape", x: 0, y: 600 }, { id: "b", type: "shape", x: 300, y: 600 }])).code).toBe(0);
    const r = xwb("move", board, "a", "b", "--in", "s");
    expect(r.code).toBe(0);
    expect(r.out).toContain('"a"');
    expect(r.out).toContain('"b"');
    const doc = read();
    const s = doc.elements.find((e) => e.id === "s");
    if (!s) throw new Error("s が無い");
    expect(membersOf(doc.elements, s).map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("xwb add", () => {
  test("JSON を 2 つ以上の引数で渡すと、配列で渡すよう断り、何も足さない", () => {
    const before = read().elements.length;
    const r = xwb("add", board, '{"type":"shape"}', '{"type":"shape"}');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("配列");
    expect(read().elements.length).toBe(before);
  });
});

describe("位置引数の数", () => {
  test("決まった数より多い引数は断る", () => {
    const r = xwb("ls", board, "extra");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("ls の引数が多い（余った引数: extra）");
  });
});

describe("xwb outline", () => {
  test("議題のセクションごとに、論点・結論と付箋を返す", () => {
    const b = join(home, "b", "o.board.json");
    expect(xwb("open", b, "--no-open").code).toBe(0);
    const els = [
      { id: "s1", type: "container", x: 0, y: 0, w: 500, h: 400, title: "議題 1", question: "何人", answer: "2 人" },
      { id: "n1", type: "shape", x: 40, y: 200, w: 100, h: 60, text: "媒体", status: "todo", who: "設楽" },
      { id: "n2", type: "shape", x: 0, y: 1000, w: 100, h: 60, title: "外" },
    ];
    expect(xwb("add", b, JSON.stringify(els)).code).toBe(0);
    const r = xwb("outline", b);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual({
      sections: [{ id: "s1", title: "議題 1", question: "何人", answer: "2 人", notes: [{ id: "n1", text: "媒体", status: "todo", who: "設楽" }] }],
      loose: [{ id: "n2", title: "外" }],
    });
  });
});

// 書き出しそのもの（既定の一時フォルダと、2 つめの引数の先に書くこと）は、ここでは確かめない。
// HOME を差し替えたサーバーからは Chrome が起動できないため。verify の手順（4811）で確かめる
describe("xwb shot の出力先", () => {
  test.each<[string, string[], string]>([
    ["-o と 2 つめの引数の両方", ["a.png", "-o", "b.png"], "出力先は、-o か 2 つめの引数のどちらか 1 つで書く"],
    [".png で終わらない出力先", ["a.jpg"], "出力先は .png で終わる名前にする: a.jpg"],
  ])("%s は、CLI が断る", (_name, args, message) => {
    const r = xwb("shot", board, ...args);
    expect([r.code, r.err.trim()]).toEqual([1, `xwb: ${message}`]);
  });

  test.each(["x.png", "/tmp/x.jpg"])("サーバーは、.png で終わる絶対パスでない out（%s）を断る", async (out) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/shot`, { method: "POST", headers: { "content-type": "application/json", "x-xwb-token": token() }, body: JSON.stringify({ board, out }) });
    const body: unknown = await r.json();
    expect([r.status, body]).toEqual([400, { error: "out は .png で終わる絶対パス" }]);
  });
});
