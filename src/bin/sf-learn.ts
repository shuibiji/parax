// sf-learn.ts — bin 命令(P3,SC-4):learnings 查询/维护(learn skill 的读侧)。
// 用法:bun sf-learn.ts <log <slug> <json> | search <slug> <query> | stats <slug> | export <slug> | prune <slug>>
// 消费方契约:log → 校验+追加(非法 → 抛错 exit 非零);search/stats → JSON;export → markdown;prune → JSON。未知子命令 → exit 1。
import { learningsPath } from "../paths.ts";
import { logLearning, searchLearnings, statsLearnings, exportMarkdown, pruneLearnings } from "../learnings.ts";
import type { Learning } from "../learnings.ts";

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (sub) {
    case "log": {
      // 写侧(SC-8 schema-safe):logLearning 内部 validate,非法 type/key/confidence → 抛 → 非零退出。
      const rec = JSON.parse(process.argv[4] ?? "{}") as Omit<Learning, "ts">;
      logLearning(file, rec);
      return;
    }
    case "search": {
      const query = process.argv[4] ?? "";
      process.stdout.write(JSON.stringify(searchLearnings(file, { query })));
      return;
    }
    case "stats":
      process.stdout.write(JSON.stringify(statsLearnings(file)));
      return;
    case "export":
      process.stdout.write(exportMarkdown(file));
      return;
    case "prune":
      // pruneLearnings 返回 {kept, removed};原样透出供调用方读。
      process.stdout.write(JSON.stringify(pruneLearnings(file)));
      return;
    default:
      process.stderr.write(`sf-learn: unknown subcommand "${sub}" (search|stats|export|prune)\n`);
      process.exit(1);
  }
}

if (import.meta.main) main();
