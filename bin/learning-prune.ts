/** 清理低置信/失效经验。stdout=JSON {kept,removed}。 用法: bun learning-prune.ts <slug> */
import { learningsPath, pruneLearnings } from "../lib/learning-store.ts";
process.stdout.write(JSON.stringify(pruneLearnings(learningsPath(process.argv[2] ?? ""))));
