// sf-slug.ts — bin 命令(P1):remote URL / 目录名 → slug。薄壳:argv → slugify → stdout。
// 用法:bun sf-slug.ts <input>     消费方契约:stdout 是 slug 字符串(始终 exit 0)。
import { slugify } from "../slug.ts";

/** 解析 argv[2] → slugify → 打到 stdout(无换行,便于 shell 捕获)。 */
function main(): void {
  process.stdout.write(slugify(process.argv[2] ?? ""));
}

if (import.meta.main) main();
