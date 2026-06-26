/**
 * @fileoverview codegraph CLI 入口:链式探测 → stdout JSON。
 * 用法: bun codegraph.ts [root]
 * 核心逻辑在 lib/codegraph-probe.ts。
 */
import {
  probeCodegraphDb,
  probeCodegraphStaleness,
  probeCodegraphLanguages,
} from "../lib/codegraph-probe.ts";

function main(): void {
  const root = process.argv[2] ?? process.cwd();
  try {
    const db = probeCodegraphDb(root);
    if (!db.available) {
      process.stdout.write(JSON.stringify(db));
      process.exit(db.exitCode);
    }
    const stale = probeCodegraphStaleness(root);
    const langs = probeCodegraphLanguages(root);
    process.stdout.write(
      JSON.stringify({
        available: true,
        exitCode: stale.exitCode !== 0 ? stale.exitCode : 0,
        reason: stale.reason ?? langs.reason,
        dbExists: true,
        stale: stale.stale,
        languages: langs.languages,
      }),
    );
    process.exit(stale.exitCode !== 0 ? stale.exitCode : 0);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(
      JSON.stringify({
        available: false,
        dbExists: false,
        exitCode: 1,
        reason: `probe error: ${msg}`,
      }),
    );
    process.exit(1);
  }
}

if (import.meta.main) {
  main();
}
