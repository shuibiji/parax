/**
 * @fileoverview 生成新评审文件名。<type>-<当前时间戳>.md。
 * 用法: bun journal-name.ts <type>
 */
import { getTimestamp } from "../lib/plan-timestamp.ts";

const type = process.argv[2] ?? "";
if (type !== "review") {
  process.stderr.write(`journal-name: illegal type "${type}" (allowed: review)\n`);
  process.exit(1);
}
process.stdout.write(`review-${getTimestamp()}.md`);
