// CLI（cli.ts）の引数の読み方。cli.ts は読み込むと main が走るので、テストから呼べるよう、副作用の無いここに分ける。
// WHY 知らないフラグと多い引数を断る: 黙って捨てると、書いたつもりの値（shot の出力先、空白で切れた title や reply の本文、打ち間違えたフラグ）が効いていないことに気づけない

/** 値を取らないフラグ */
const BOOL_FLAGS = new Set(["--no-open", "--force", "--help", "--comments", "--reopen", "--clear", "--dry-run", "--rebuild", "--style"]);
/** 次の引数を値に取るフラグ。-o は --out と同じ */
const VALUE_FLAGS = new Set(["--out", "--scale", "--in", "--above", "--title", "--root", "--cols"]);

/**
 * コマンドごとの、位置引数の数の上限。switch（cli.ts）のコマンドを全部載せる（test/cli-args.test.ts が突き合わせる）。
 * rm と move は id をいくつでも取る。add は、配列で渡すよう案内する専用の断りを cli.ts に持つ
 */
export const MAX_POS: Record<string, number> = {
  serve: 0, stop: 0, channel: 0, channels: 0, open: 1, add: Infinity, move: Infinity, set: 3, rm: Infinity, apply: 2, title: 2, ls: 1, outline: 1,
  template: 2, compact: Infinity, format: 1, summary: 1, check: 1, order: 3, changes: 1, reply: 3, resolve: 2, claim: 2, focus: 2, unclaim: 2, shot: 2, convert: 1,
};

/** 引数を、位置引数とフラグに分ける。知らないフラグと、値を取るフラグの値が無いときは error */
export function parseArgs(argv: readonly string[]): { pos: string[]; flags: Map<string, string>; error?: string } {
  const pos: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const name = a === "-o" ? "--out" : a;
    if (BOOL_FLAGS.has(name)) flags.set(name, "true");
    else if (VALUE_FLAGS.has(name)) {
      const v = argv[++i];
      if (v === undefined) return { pos, flags, error: `${a} の後に値を書く` };
      flags.set(name, v);
    } else if (a.startsWith("-") && a !== "-") return { pos, flags, error: `知らないフラグ: ${a}` };
    else pos.push(a);
  }
  return { pos, flags };
}

/** 位置引数が多すぎるときの断りの文。知らないコマンドと、数が上限までなら null */
export function arityError(cmd: string, pos: readonly string[]): string | null {
  const max = MAX_POS[cmd];
  if (max === undefined || pos.length <= max) return null;
  return `${cmd} の引数が多い（余った引数: ${pos.slice(max).join(" ")}）。空白を含む文字は引用符で囲む`;
}
