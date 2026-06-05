// sf-learn.ts — bin 命令(P3,SC-4):learnings 查询/维护(learn skill 的读侧)。
// 用法:bun sf-learn.ts <search <slug> <query> | stats <slug> | export <slug> | prune <slug>>
// 消费方契约:search/stats → JSON;export → markdown 文本;prune → 删过期后剩余条数 JSON。未知子命令 → exit 1。
import { learningsPath } from "../paths.ts";
import { searchLearnings, statsLearnings, exportMarkdown, pruneLearnings } from "../learnings.ts";

function main(): void {
  const sub = process.argv[2] ?? "";
  const slug = process.argv[3] ?? "";
  const file = learningsPath(slug);
  switch (sub) {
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
