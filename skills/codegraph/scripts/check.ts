// check.ts — codegraph 可用性探测(db 存在+新鲜度+语言)。放 skills/codegraph/scripts/
// 遵循 agentskills 标准目录。用法:bun check.ts [root]。
// 消费方契约:stdout = {available,exitCode,reason,dbExists,stale,languages} JSON。
// exit 0=可用 1=未初始化 2=过期(索引落后工作区)。所有非零退出均为 advisory(C1)。
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { CHECK_RESULT, type CheckResult } from "../../../lib/external-check.ts";

/** 探测 .codegraph/codegraph.db 是否存在。 */
export function probeCodegraphDb(root: string): CheckResult & { dbExists: boolean } {
  const cg = join(root, ".codegraph");
  if (!existsSync(cg)) {
    return { available: false, dbExists: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: ".codegraph/ directory not found — run codegraph init" };
  }
  const db = join(cg, "codegraph.db");
  if (!existsSync(db)) {
    return { available: false, dbExists: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: ".codegraph/codegraph.db not found — run codegraph index" };
  }
  return { available: true, dbExists: true, exitCode: CHECK_RESULT.AVAILABLE };
}

/** 计算工作区里最新源文件的 mtime(毫秒)。
 *  用 git 列出已跟踪 + 未忽略的未跟踪文件(-z 防文件名特殊字符),逐个 stat 取最大值。
 *  无 git / 空仓库 / 列不出文件 → 返回 null(交由上层 skip)。
 *  单个文件在列出后被删 → 跳过该文件,不抛。 */
function defaultNewestSrcMtime(root: string): bigint | null {
  // git -C <root> 确保探测目标仓库,而非当前进程目录。-z 用 NUL 分隔。
  const listTracked = execSync(`git -C "${root}" ls-files -z`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const listUntracked = execSync(`git -C "${root}" ls-files --others --exclude-standard -z`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const files = (listTracked + listUntracked).split("\0").filter((f) => f !== "");
  if (files.length === 0) {
    return null;
  }
  let newest = 0n;
  for (const rel of files) {
    try {
      const m = BigInt(Math.floor(statSync(join(root, rel)).mtimeMs));
      if (m > newest) { newest = m; }
    } catch {
      // 列出后文件消失/不可读 → 跳过,不影响整体判断
    }
  }
  return newest > 0n ? newest : null;
}

/** 探测 codegraph 索引是否落后于工作区最新源文件。
 *  newestSrcMtimeFn/dbMtimeFn 可注入供测试;默认读真实 fs。
 *  任一函数返回 null 或抛错 → skip(exit 0),绝不向上抛(C4)。 */
export function probeCodegraphStaleness(
  root: string,
  newestSrcMtimeFn: (r: string) => bigint | null = defaultNewestSrcMtime,
  dbMtimeFn: (r: string) => bigint = (r) => {
    return BigInt(Math.floor(statSync(join(r, ".codegraph", "codegraph.db")).mtimeMs));
  },
): CheckResult & { stale?: boolean } {
  // 两个注入函数都可能抛(git 失败/db 缺失/文件竞态),统一在此兜底为 skip。
  let srcMtime: bigint | null;
  try {
    srcMtime = newestSrcMtimeFn(root);
  } catch {
    return { available: true, stale: undefined, exitCode: CHECK_RESULT.AVAILABLE, reason: "source mtime unavailable — staleness check skipped" };
  }
  if (srcMtime === null) {
    return { available: true, stale: undefined, exitCode: CHECK_RESULT.AVAILABLE, reason: "no git or no source files — staleness check skipped" };
  }

  let dbMtime: bigint;
  try {
    dbMtime = dbMtimeFn(root);
  } catch {
    return { available: true, stale: undefined, exitCode: CHECK_RESULT.AVAILABLE, reason: "index mtime unavailable — staleness check skipped" };
  }

  if (dbMtime < srcMtime) {
    return { available: true, stale: true, exitCode: 2, reason: "index behind the working tree — run codegraph sync" };
  }
  return { available: true, stale: false, exitCode: CHECK_RESULT.AVAILABLE };
}

/** 探测 .codegraph/ 里的 tree-sitter grammar 文件,推断支持的语言。
 *  不可读 → 返回 undefined(不阻塞)。 */
export function probeCodegraphLanguages(root: string): CheckResult & { languages?: string[] } {
  const cg = join(root, ".codegraph");
  if (!existsSync(cg)) {
    return { available: true, languages: undefined, exitCode: CHECK_RESULT.AVAILABLE };
  }
  try {
    const files = readdirSync(cg);
    const grammars = files
      .filter((f) => f.startsWith("tree-sitter-") && f.endsWith(".wasm"))
      .map((f) => f.replace(/^tree-sitter-/, "").replace(/\.wasm$/, ""));
    return { available: true, languages: grammars, exitCode: CHECK_RESULT.AVAILABLE };
  } catch {
    return { available: true, languages: undefined, exitCode: CHECK_RESULT.AVAILABLE, reason: "could not read grammar files — language detection skipped" };
  }
}

/** CLI 入口:链式探测 → stdout JSON → exit advisory code。 */
function main(): void {
  const root = process.argv[2] ?? process.cwd();
  try {
    const db = probeCodegraphDb(root);
    if (!db.available) { process.stdout.write(JSON.stringify(db)); process.exit(db.exitCode); }

    const stale = probeCodegraphStaleness(root);
    const langs = probeCodegraphLanguages(root);

    process.stdout.write(JSON.stringify({
      available: true,
      exitCode: stale.exitCode !== 0 ? stale.exitCode : CHECK_RESULT.AVAILABLE,
      reason: stale.reason ?? langs.reason,
      dbExists: true,
      stale: stale.stale,
      languages: langs.languages,
    }));
    process.exit(stale.exitCode !== 0 ? stale.exitCode : CHECK_RESULT.AVAILABLE);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(JSON.stringify({
      available: false, dbExists: false, exitCode: CHECK_RESULT.NOT_INSTALLED, reason: `probe error: ${msg}`,
    }));
    process.exit(CHECK_RESULT.NOT_INSTALLED);
  }
}

if (import.meta.main) { main(); }
