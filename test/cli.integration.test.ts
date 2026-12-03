// CLI（src/cli.ts）を、サーバーを別のプロセスで立てて、コマンドとして打って確かめる。
// HOME を一時フォルダにして、本物の ~/.cache/xwb（トークン）に触らない
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
