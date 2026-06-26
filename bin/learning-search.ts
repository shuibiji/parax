/** 检索经验(token-OR+置信度排序)。stdout=JSON。 用法: bun learning-search.ts <slug> <query> [--limit N] [--type X] */
import {
  learningsPath,
  searchLearnings,
  LEARNING_TYPES,
  type LearningType,
} from "../lib/learning-store.ts";
const slug = process.argv[2] ?? "";
const file = learningsPath(slug);
let limit = 10;
let type: LearningType | undefined;
for (let i = 4; i < process.argv.length; i++) {
  if (process.argv[i] === "--limit" && i + 1 < process.argv.length) {
    limit = parseInt(process.argv[i + 1]!, 10) || 10;
    i++;
  } else if (process.argv[i] === "--type" && i + 1 < process.argv.length) {
    const t = process.argv[i + 1]!;
    if (!(LEARNING_TYPES as readonly string[]).includes(t)) {
      process.stderr.write(
        `learning-search: illegal --type "${t}" (allowed: ${LEARNING_TYPES.join("|")})\n`,
      );
      process.exit(1);
    }
    type = t as LearningType;
    i++;
  }
}
process.stdout.write(
  JSON.stringify(searchLearnings(file, { query: process.argv[3] ?? "", limit, type })),
);
