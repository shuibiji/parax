// sf-diff-scope.ts — bin 命令(P2):改动文件归类(SC-2)。薄壳:git diff 文件名 → diffScope → JSON。
// 用法:bun sf-diff-scope.ts <base> [cwd]
// 消费方契约:stdout = DiffScope JSON(frontend/backend/... 布尔)。base 无效 → 空文件集 → 全 false(exit 0)。
import { diffNameOnly } from "../git.ts";
import { diffScope } from "../diff-scope.ts";

function main(): void {
  const base = process.argv[2] ?? "";
  const cwd = process.argv[3];
  const files = diffNameOnly(base, cwd);
  process.stdout.write(JSON.stringify(diffScope(files)));
}

if (import.meta.main) main();
