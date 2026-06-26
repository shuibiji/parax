/** 导出经验 markdown 汇总。stdout=markdown。 用法: bun learning-export.ts <slug> */
import { learningsPath, exportMarkdown } from "../lib/learning-store.ts";
process.stdout.write(exportMarkdown(learningsPath(process.argv[2] ?? "")));
