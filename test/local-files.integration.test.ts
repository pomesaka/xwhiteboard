// ローカルのファイルを返す決まりのうち、ファイルを見る部分と、サーバーの /files/ の経路。
// 一時フォルダにリポジトリを組む。サーバーは HOME を一時フォルダにして別のプロセスで立てる（本物のトークンに触らない）
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { fileUrlPath } from "../src/shared/file-link.ts";
import { fileLinkState, repoRoot, servedFile } from "../src/server/local-files.ts";

// WHY realpath: macOS の tmpdir は symlink（/var → /private/var）の下にある
const home = realpathSync(mkdtempSync(join(tmpdir(), "xwb-files-")));
const repo = join(home, "repo");
const board = join(repo, "boards", "x.board.json");

function put(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

beforeAll(() => {
  mkdirSync(join(repo, ".jj"), { recursive: true });
  mkdirSync(join(repo, "boards"));
  mkdirSync(join(repo, "notes", "sub.md"), { recursive: true });
  put(join(repo, "notes", "a.html"), "<h1>移管</h1>");
  put(join(repo, "notes", "b.md"), "# メモ");
  put(join(repo, "notes", ".hidden", "c.md"), "x");
  put(join(repo, "notes", "a.exe"), "x");
  put(join(home, "outside.md"), "外");
  symlinkSync(join(home, "outside.md"), join(repo, "notes", "link.md"));
  // .git がファイル（git worktree の形）のリポジトリと、入れ子のリポジトリ
  put(join(home, "wt", ".git"), "gitdir: x");
  mkdirSync(join(repo, "sub", ".git"), { recursive: true });
  mkdirSync(join(home, "norepo"), { recursive: true });
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("リポジトリのルート", () => {
  test.each([
    ["2 段上の .jj", () => board, () => repo],
    [".git がファイル", () => join(home, "wt", "b", "x.board.json"), () => join(home, "wt")],
    ["入れ子なら近い方", () => join(repo, "sub", "x.board.json"), () => join(repo, "sub")],
  ])("%s", (_name, from, expected) => {
    expect(repoRoot(from())).toBe(expected());
  });

  test("どこにも無ければ null", () => {
    // tmpdir の上に .git があると見つかってしまうので、見つからないことだけを、/ 直下の名前で確かめる
    expect(repoRoot("/xwb-no-such-dir/x.board.json")).toBeNull();
  });
});

describe("リンクの状態", () => {
  test.each([
    ["ある", "../notes/a.html", "ok"],
    ["無い", "../notes/nai.md", "missing"],
    ["../ でリポジトリの外", "../../outside.md", "outside"],
    ["中の symlink が外の実体を指す", "../notes/link.md", "outside"],
    [". で始まる区切り（サーバーが返さない）", "../notes/.hidden/c.md", "hidden"],
  ])("%s", (_name, ref, expected) => {
    expect<string>(fileLinkState(board, ref)).toBe(expected);
  });

  test("リポジトリが無いボードからのリンクは、no-repo", () => {
    expect(fileLinkState("/xwb-no-such-dir/x.board.json", "a.md")).toBe("no-repo");
  });
});

describe("返すファイル", () => {
  const roots = (): Set<string> => new Set([repo]);
  test("ある", () => {
    expect(servedFile(roots(), repo, "notes/a.html")).toEqual({ ok: true, path: join(repo, "notes", "a.html"), mime: "text/html; charset=utf-8" });
  });
  test.each([
    ["無い", () => repo, "notes/nai.md", 404],
    ["フォルダ", () => repo, "notes/sub.md", 404],
    ["中の symlink が外を指す", () => repo, "notes/link.md", 403],
    ["開いているボードのリポジトリでない", () => join(home, "wt"), "a.md", 403],
    ["ルートが相対パス", () => "repo", "notes/a.html", 403],
  ])("%s", (_name, root, rel, status) => {
    const r = servedFile(roots(), root(), rel);
    expect(r.ok ? 200 : r.status).toBe(status);
  });
});

describe("サーバーの /files/", () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const origin = `http://127.0.0.1:${port}`;
  let server: Subprocess | null = null;
  let token = "";
  let files = "";
  const get = (rel: string, t = files, method = "GET"): Promise<Response> => fetch(`${origin}${fileUrlPath(t, repo, rel)}`, { method });

  beforeAll(async () => {
    server = Bun.spawn(["bun", join(import.meta.dir, "../src/cli.ts"), "serve"], { env: { ...process.env, HOME: home, XWB_PORT: String(port) }, stdout: "ignore", stderr: "ignore" });
    for (let i = 0; i < 100; i++) {
      const up = await fetch(`${origin}/api/ping`).then((r) => r.ok).catch(() => false);
      if (up) break;
      await Bun.sleep(100);
    }
    token = readFileSync(join(home, ".cache", "xwb", "token"), "utf8").trim();
    // ファイル用のトークンは、画面と同じく、ボードの応答から受け取る。ボードを開くと、そのリポジトリが返せるようになる
    const headers = { "x-xwb-token": token, "content-type": "application/json" };
    const opened = await fetch(`${origin}/api/open`, { method: "POST", headers, body: JSON.stringify({ board }) });
    if (!opened.ok) throw new Error(await opened.text());
    const snap: unknown = await (await fetch(`${origin}/api/board?board=${encodeURIComponent(board)}`, { headers })).json();
    if (typeof snap !== "object" || snap === null || !("fileToken" in snap) || typeof snap.fileToken !== "string" || !("repoRoot" in snap)) throw new Error("ボードの応答にファイル用のトークンが無い");
    expect(snap.repoRoot).toBe(repo);
    files = snap.fileToken;
  });

  afterAll(() => {
    server?.kill();
  });

  test("HTML を、別の origin で動かす頭を付けて返す", async () => {
    const r = await get("notes/a.html");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("content-security-policy")).toStartWith("sandbox ");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await r.text()).toBe("<h1>移管</h1>");
  });

  test("HEAD でも同じ状態を返す（画面は、開く前に HEAD で確かめる）", async () => {
    expect((await get("notes/a.html", files, "HEAD")).status).toBe(200);
    expect((await get("notes/nai.md", files, "HEAD")).status).toBe(404);
  });

  test("Markdown は文字のまま", async () => {
    expect((await get("notes/b.md")).headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });

  test.each([
    ["トークンが違う", () => get("notes/a.html", "違う"), 401],
    ["API のトークンでは読めない", () => get("notes/a.html", token), 401],
    ["知らない拡張子", () => get("notes/a.exe"), 403],
    ["無い", () => get("notes/nai.md"), 404],
    ["区切りの中に隠した ..", () => fetch(`${origin}/files/${encodeURIComponent(files)}/${encodeURIComponent(repo)}/notes%2F..%2F..%2Foutside.md`), 403],
  ])("%s", async (_name, run, status) => {
    expect((await run()).status).toBe(status);
  });

  test("xwb check は、無いファイルへのリンクを知らせる", async () => {
    const headers = { "x-xwb-token": token, "content-type": "application/json" };
    const add = await fetch(`${origin}/api/ops`, { method: "POST", headers, body: JSON.stringify({ board, ops: [{ op: "add", el: { id: "a", type: "shape", x: 0, y: 0, text: "[x](../notes/nai.md) [y](../notes/a.html)" } }] }) });
    expect(add.ok).toBe(true);
    const j: unknown = await (await fetch(`${origin}/api/check?board=${encodeURIComponent(board)}`, { headers })).json();
    const kinds = typeof j === "object" && j !== null && "issues" in j && Array.isArray(j.issues) ? j.issues.map((i: { kind: string }) => i.kind) : null;
    expect(kinds).toEqual(["dead-link"]);
  });
});
