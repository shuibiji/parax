// diff-scope.ts — 对标 gstack bin/gstack-diff-scope:纯文件路径模式归类,不靠 LLM(SC-17)。
// 供 tech-review 子类型 / review 增量范围 / implement 并行 lane 判断。确定性。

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

/** 把改动文件列表归类成布尔集(SC-17)。空列表 → 全 false。 */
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
      if (!scope[key] && PATTERNS[key].some((re) => re.test(file))) scope[key] = true;
    }
  }
  return scope;
}
