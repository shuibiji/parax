// sf-diff-scope.ts — 把改动文件按前端/后端/测试/迁移等归类。
// 用法:bun sf-diff-scope.ts <base> [cwd]
// 消费方契约:stdout = DiffScope JSON(frontend/backend/... 布尔)。base 无效 → 空文件集 → 全 false(exit 0)。
// 逻辑内联(单消费者:仅本命令用 diffScope);git 读取走共享 lib/git-diff.ts。
import { diffNameOnly } from "../lib/git-diff.ts";

export interface DiffScope {
  frontend: boolean;
  backend: boolean;
  api: boolean;
  auth: boolean;
  migrations: boolean;
  tests: boolean;
  config: boolean;
  docs: boolean;
}

/** 各 scope 的文件路径模式(任一文件命中即该 scope=true)。 */
const PATTERNS: Record<keyof DiffScope, RegExp[]> = {
  frontend: [/\.(tsx|jsx|vue|svelte|astro|css|scss|less|sass|html)$/i, /(^|\/)(components|styles|views)\//i],
  backend: [/\.(go|rb|py|java|rs)$/i, /(^|\/)(server|services|api|controllers)\//i],
  api: [/(^|\/)(api|routes|endpoints)\//i, /\.proto$/i, /openapi|swagger/i],
  auth: [/(auth|login|session|oauth|token|credential)/i],
  migrations: [/\.sql$/i, /(^|\/)(migrate|migrations)\//i],
  tests: [/\.(test|spec)\.[a-z]+$/i, /(^|\/)(test|tests|spec|__tests__|e2e|cypress)\//i],
  config: [/\.(json|ya?ml|toml|ini|env)$/i, /(^|\/)(config|\.config)\//i, /tsconfig|package\.json/i],
  docs: [/\.(md|mdx|rst|txt)$/i, /(^|\/)docs?\//i],
};

/**
 * 把改动文件列表归类成布尔集:任一文件命中某 scope 的模式,该 scope 即 true。
 * @param files 改动文件路径列表
 * @returns 各 scope 的布尔集;空列表 → 全 false
 */
export function diffScope(files: string[]): DiffScope {
  const scope: DiffScope = {
    frontend: false,
    backend: false,
    api: false,
    auth: false,
    migrations: false,
    tests: false,
    config: false,
    docs: false,
  };
  for (const file of files) {
    for (const key of Object.keys(PATTERNS) as (keyof DiffScope)[]) {
      if (!scope[key] && PATTERNS[key].some((re) => re.test(file))) {scope[key] = true;}
    }
  }
  return scope;
}

function main(): void {
  const base = process.argv[2] ?? "";
  const cwd = process.argv[3];
  const files = diffNameOnly(base, cwd);
  process.stdout.write(JSON.stringify(diffScope(files)));
}

if (import.meta.main) {main();}
