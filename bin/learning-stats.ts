/** 经验统计(条数+type分布+平均置信度)。stdout=JSON。 用法: bun learning-stats.ts <slug> */
import { learningsPath, statsLearnings } from "../lib/learning-store.ts";
process.stdout.write(JSON.stringify(statsLearnings(learningsPath(process.argv[2] ?? ""))));
