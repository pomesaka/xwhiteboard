// ボードからリンクしたローカルのファイル（資料の HTML や Markdown）を、ブラウザへ返す決まりのうち、ファイルを見る部分。
// WHY サーバーが返す: ブラウザは、http のページから file:// へ移れない。
// 返すのは、ボードのあるリポジトリの中のファイルだけ。リポジトリは、.jj か .git のある、一番近い上のフォルダ。
// ファイルを見ずに決まる部分（返してよい形、URL、ヘッダー）は src/shared/file-link.ts にある。
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileRule, isInside, repoRel, type FileLinkState } from "../shared/file-link.ts";

function isRepoRoot(dir: string): boolean {
  return existsSync(join(dir, ".jj")) || existsSync(join(dir, ".git"));
}

/**
 * ボードのあるリポジトリのルート。.jj か .git のある一番近い上のフォルダ。無ければ null。
 * WHY リポジトリが無ければ開かない: ボードのフォルダを代わりにすると、ホームのような広いフォルダの下を丸ごと読ませうる
 */
export function repoRoot(boardPath: string): string | null {
  for (let dir = dirname(boardPath); ; dir = dirname(dir)) {
    if (isRepoRoot(dir)) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** /files/ の URL に入れるトークン。API のトークンから決まり、ボードの API には使えない */
export function fileToken(apiToken: string): string {
  return createHash("sha256").update(`xwb-files:${apiToken}`).digest("hex").slice(0, 32);
}

/** 返すファイルか、返さない理由と HTTP の状態 */
export type Served = { ok: true; path: string; mime: string } | { ok: false; status: 403 | 404; state: Exclude<FileLinkState, "ok" | "no-repo">; error: string };

/**
 * /files/ で頼まれたファイルを、返してよいか確かめる。
 * roots は返してよいリポジトリのルート（開いているボードのもの）、root と rel は頼まれたルートと、その中の相対パス（区切りは /）。
 */
export function servedFile(roots: ReadonlySet<string>, root: string, rel: string): Served {
  if (!isAbsolute(root) || !roots.has(root)) return { ok: false, status: 403, state: "outside", error: "開いているボードのリポジトリでない" };
  const rule = fileRule(rel);
  if (!rule.ok) return { ok: false, status: 403, state: rule.reason === "hidden" ? "hidden" : "outside", error: rule.error };
  const path = join(root, rel);
  if (!existsSync(path) || !statSync(path).isFile()) return { ok: false, status: 404, state: "missing", error: `ファイルが無い: ${rel}` };
  // WHY 実体で比べる: リポジトリの中の symlink が、外のファイルを指すことがある
  if (!isInside(realpathSync(root), realpathSync(path))) return { ok: false, status: 403, state: "outside", error: "リポジトリの外" };
  return { ok: true, path, mime: rule.mime };
}

/** ボード（絶対パス）に書いたファイルへのリンク（相対パス）が、開けるか。サーバーが返すかどうかと同じ判定（servedFile）を通る */
export function fileLinkState(boardPath: string, ref: string): FileLinkState {
  const root = repoRoot(boardPath);
  if (root === null) return "no-repo";
  const rel = repoRel(root, boardPath, ref);
  if (rel === null) return "outside";
  const served = servedFile(new Set([root]), root, rel);
  return served.ok ? "ok" : served.state;
}
