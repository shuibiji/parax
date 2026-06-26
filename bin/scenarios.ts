#!/usr/bin/env bun
/**
 * @fileoverview scenarios skill 的命令入口:CLI 分发 + IO,纯逻辑在 lib/scenario-checks.ts。
 * 用法: bun scenarios.ts <cmd> ...
 *   validate <scenarios.md>            → {ok,errors} JSON。非法→exit 1,合法→0,读不了→2
 *   coverage <plan.md> <scenarios.md>  → 前提/红线 vs 场景计数 JSON(给 LLM 当参考,不判)。文件缺→1
 */
import { existsSync, readFileSync } from "node:fs";
import { expandTilde, readFileOrExit } from "../lib/file-io.ts";
import { validateScenarioFile, computeCoverage } from "../lib/scenario-checks.ts";

/** 跑一个子命令,写结果到 stdout/stderr,返回退出码。process.exit 在 main 统一收口。 */
function dispatch(cmd: string): number {
  switch (cmd) {
    case "validate": {
      const errors = validateScenarioFile(readFileOrExit(process.argv[3] ?? "", "scenarios validate"));
      process.stdout.write(JSON.stringify({ ok: errors.length === 0, errors }));
      return errors.length === 0 ? 0 : 1;
    }
    case "coverage": {
      const planPath = expandTilde(process.argv[3] ?? "");
      const scenariosPath = expandTilde(process.argv[4] ?? "");
      if (!planPath || !scenariosPath) {
        process.stderr.write("scenarios coverage: usage: scenarios.ts coverage <plan.md> <scenarios.md>\n");
        return 1;
      }
      if (!existsSync(planPath) || !existsSync(scenariosPath)) {
        process.stderr.write("scenarios coverage: file not found\n");
        return 1;
      }
      const result = computeCoverage(readFileSync(planPath, "utf8"), readFileSync(scenariosPath, "utf8"));
      process.stdout.write(JSON.stringify(result));
      return 0;
    }
    default: {
      process.stderr.write(`scenarios: unknown subcommand "${cmd}" (validate|coverage)\n`);
      return 1;
    }
  }
}

function main(): void {
  process.exit(dispatch(process.argv[2] ?? ""));
}

if (import.meta.main) {
  main();
}
