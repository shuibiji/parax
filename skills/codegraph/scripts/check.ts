// check.ts — codegraph 可用性探测(db 存在+新鲜度+语言)。放 skills/codegraph/scripts/
// 遵循 agentskills 标准目录。用法:bun check.ts [root]。
// 消费方契约:stdout = {available,exitCode,reason,dbExists,stale,languages} JSON。
// exit 0=可用 1=未初始化 2=过期 3=语言不支持。所有非零退出均为 advisory(C1)。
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

/** 探测 codegraph 索引是否比 git HEAD 旧。
 *  gitMtimeFn/dbMtimeFn 可注入供测试;默认读真实 fs。无 git → skip。 */
export function probeCodegraphStaleness(
  root: string,
  gitMtimeFn: () => bigint | null = () => {
    try {
      const ts = execSync("git log -1 --format=%ct", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      return ts ? BigInt(ts) * 1000n : null;
    } catch { return null; }
  },
  dbMtimeFn: (r: string) => bigint = (r) => {
    return BigInt(Math.floor(statSync(join(r, ".codegraph", "codegraph.db")).mtimeMs));
  },
): CheckResult & { stale?: boolean } {
  const gitMtime = gitMtimeFn();
  if (gitMtime === null) {
    return { available: true, stale: undefined, exitCode: CHECK_RESULT.AVAILABLE, reason: "no git — staleness check skipped" };
  }
  const dbMtime = dbMtimeFn(root);
  if (dbMtime < gitMtime) {
    return { available: true, stale: true, exitCode: 2, reason: "index older than git HEAD — run codegraph sync" };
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
