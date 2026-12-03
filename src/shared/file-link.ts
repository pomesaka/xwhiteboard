// ボードからリンクしたローカルのファイルを、サーバーが返すときの決まり。ファイルを見ずに決まる部分（純粋な関数）。
// ファイルを見る部分（リポジトリを探す、symlink を解く）は src/server/local-files.ts にある。
// URL は /files/<ファイル用のトークン>/<リポジトリのルートの絶対パス>/<ルートからの相対パス>。ルートは 1 つの区切りに encode し、相対パスは区切りごとに encode する。
// WHY トークンをパスに入れる: 資料の HTML が相対パスで読む CSS や画像も、同じトークンつきの URL になる
// WHY ファイル用のトークンを分ける: パスのトークンは、アドレスバーと、資料のスクリプト（location.href）から見える。
// 漏れても、ボードを読み書きする API には使えず、開いているボードのリポジトリのファイルを読めるだけにする
import { FILE_LINK_EXT, resolveRef } from "./rich.ts";

/**
 * ローカルのファイルへのリンクが開けるか。
 * - missing: ファイルが無い
 * - outside: ボードのあるリポジトリの外を指す
 * - no-repo: ボードがリポジトリの中に無い
 * - hidden: . で始まるフォルダかファイル（.git、.env など）を指す
 */
export type FileLinkState = "ok" | "missing" | "outside" | "no-repo" | "hidden";

/**
 * 返すファイルの種類。リンクの行き先になる資料（FILE_LINK_EXT）と、資料の HTML が相対パスで読む部品。
 * WHY .md と .txt は text/plain: text/markdown だと、ブラウザが表示せずに保存しようとする
 */
const SERVED_MIME_TABLE = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  md: "text/plain; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  pdf: "application/pdf",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  woff: "font/woff",
  woff2: "font/woff2",
} satisfies Record<string, string> & Record<(typeof FILE_LINK_EXT)[number], string>;
const SERVED_MIME: Record<string, string> = SERVED_MIME_TABLE;

/**
 * ルートからの相対パス（区切りは /）を返してよい形か。返してよければ、その種類（content-type）。
 * WHY . で始まる区切りを断る: .git、.env のような隠したファイルとフォルダを返さない。.. もここで断る
 */
export function fileRule(rel: string): { ok: true; mime: string } | { ok: false; reason: "hidden" | "type"; error: string } {
  const parts = rel.split("/");
  if (parts.some((p) => p === "" || p.startsWith(".") || p.includes("\\"))) return { ok: false, reason: "hidden", error: "返せないパス" };
  const name = parts[parts.length - 1] ?? "";
  const mime = SERVED_MIME[name.slice(name.lastIndexOf(".") + 1)];
  if (!name.includes(".") || mime === undefined) return { ok: false, reason: "type", error: "返せない種類のファイル" };
  return { ok: true, mime };
}

/** path が root の下にあるか（root そのものは含まない）。どちらも絶対パスで、/ で区切る */
export function isInside(root: string, path: string): boolean {
  return path.startsWith(`${root}/`);
}

/** ボード（絶対パス）に書いたファイルへのリンク（相対パス）の、リポジトリのルートからの相対パス。ルートの外なら null */
export function repoRel(root: string, boardPath: string, ref: string): string | null {
  const path = resolveRef(boardPath, ref);
  return isInside(root, path) ? path.slice(root.length + 1) : null;
}

/** ファイルを返す URL のパス */
export function fileUrlPath(token: string, root: string, rel: string): string {
  return `/files/${encodeURIComponent(token)}/${encodeURIComponent(root)}/${rel.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * fileUrlPath の逆。読めなければ null。
 * WHY 相対パスの区切りに / を含むものを断る: %2F で区切りを隠すと、fileRule が .. を見落とす
 */
export function parseFileUrlPath(pathname: string): { token: string; root: string; rel: string } | null {
  if (!pathname.startsWith("/files/")) return null;
  const parts: string[] = [];
  for (const p of pathname.slice("/files/".length).split("/")) {
    try {
      parts.push(decodeURIComponent(p));
    } catch {
      return null;
    }
  }
  const [token, root, ...rel] = parts;
  if (token === undefined || root === undefined || rel.length === 0 || rel.some((p) => p.includes("/"))) return null;
  return { token, root, rel: rel.join("/") };
}

/**
 * 返すファイルに付けるヘッダー。
 * WHY HTML と SVG だけ sandbox: スクリプトが動くのはこの 2 つ。xwb の画面と別の origin（opaque）で動かし、ボードの API を呼ばせない。
 * PDF に sandbox を付けると、Chrome は内蔵のビューアで開かない
 * WHY no-referrer: 資料の URL にはトークンが入る。資料から外のサイトを読むときに、Referer で漏らさない
 */
export function servedHeaders(mime: string): Record<string, string> {
  const scripted = mime.startsWith("text/html") || mime.startsWith("image/svg+xml");
  return {
    "content-type": mime,
    ...(scripted ? { "content-security-policy": "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads" } : {}),
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  };
}
