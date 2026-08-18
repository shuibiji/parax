/**
 * @fileoverview 改动范围分类:根据基线到当前工作树的文件路径推断改动类型。
 * 输出 SCOPE_*=true|false 行,供 review checklist 选择逻辑消费。
 * 用法: bun parax-diff-scope.ts <base>   stdout=SCOPE_*=... 行
 */
import { execFileSync } from "node:child_process";

/** 范围信号名 → 匹配模式集(文件后缀/路径片段) */
const SCOPE_RULES: [string, RegExp[]][] = [
  ["FRONTEND", [
    /\.(tsx|jsx|vue|svelte|astro|css|scss|less|sass|pcss|html|erb|haml|slim|hbs|ejs)$/,
    /(^|\/)(components|views|styles|css|pages|layouts)\//,
    /(^|\/)app\/assets\/stylesheets\//,
    /tailwind\.config\.|postcss\.config\./,
  ]],
  ["BACKEND", [
    /\.(rb|py|go|rs|java|kt|php|ex|exs)$/,
    /\/(models|controllers|services|middleware|handlers|repositories)\//,
    /\bserver\.(ts|js|go|py|rb)$/,
    // 兜底:非前端的 TS/JS 全算后端(纯 TS/JS 工具文件不在任何路径规则下,
    // 会漏掉整个 diff 分类,不触发 security/performance checklist)
    /\.(ts|js|mjs|cjs|mts|cts)$/,
    // 兜底:其余系统/后端语言源码同样算后端——否则这些语言的改动
    // 不命中任何范围信号,correctness/security 等代码维度整个不触发
    /\.(c|cc|cpp|h|hpp|cs|swift|m|mm|sh|bash|zsh|ps1|pl|lua|scala|clj|hs|dart|r|jl)$/,
  ]],
  ["TESTS", [
    /(^|\/)(test|tests|spec|__tests__|cypress|e2e)\//,
    /\.(test|spec)\.(ts|tsx|js|jsx|rb|py|go|rs)$/,
    /_(test|spec)\.(ts|tsx|js|jsx|rb|py|go|rs)$/,
  ]],
  ["DOCS", [
    /\.(md|mdx|rst|txt)$/,
    /(^|\/)(docs|doc|documentation)\//,
    /\b(README|CHANGELOG|CONTRIBUTING)\b/,
  ]],
  ["CONFIG", [
    /\.(json|yaml|yml|toml|ini|cfg)$/,
    /(^|\/)(config|\.github|\.vscode)\//,
    /\.env\.|\.eslintrc|\.prettierrc/,
    // 锁文件:依赖版本变了就是配置面的变更,而它们多半没有上面那些后缀
    /(^|\/)(bun\.lock|bun\.lockb|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock|go\.sum|composer\.lock)$/,
  ]],
  ["MIGRATIONS", [
    /(^|\/)migrations\//,
    /(^|\/)db\/migrate\//,
    /^alembic\//,
    /\.(sql|prisma)$/,
  ]],
  ["API", [
    /(^|\/)(api|routes|endpoints|graphql)\//,
    /\bopenapi\.|\bswagger\./,
    /\.(graphql|gql)$/,
    /controller|route|endpoint/,
  ]],
  ["AUTH", [
    /\/(auth|login|session|oauth|sso)\//,
    /\b(auth|authenticate|authorize|permission|role|jwt|token)\.(ts|js|rb|py|go)$/,
    /(auth|session|jwt|oauth|permission|role)/,
  ]],
];

function main(): void {
  const base = process.argv[2] ?? "main";
  const out: Record<string, boolean> = {};
  for (const [name] of SCOPE_RULES) { out[name] = false; }

  let files: string[];
  try {
    const options = {
      encoding: "utf8" as const,
      stdio: ["ignore", "pipe", "ignore"] as ["ignore", "pipe", "ignore"],
      timeout: 5000,
    };
    let mergeBase: string;
    try {
      mergeBase = execFileSync("git", ["merge-base", `origin/${base}`, "HEAD"], options).trim();
    } catch {
      mergeBase = execFileSync("git", ["merge-base", base, "HEAD"], options).trim();
    }
    const tracked = execFileSync(
      "git", ["diff", mergeBase, "--name-only", "-z"], options,
    ).split("\0").filter(Boolean);
    const untracked = execFileSync(
      "git", ["ls-files", "--others", "--exclude-standard", "-z"], options,
    ).split("\0").filter(Boolean);
    files = [...new Set([...tracked, ...untracked])];
  } catch {
    // diff 失败 → 全部 false
    for (const [name] of SCOPE_RULES) { process.stdout.write(`SCOPE_${name}=false\n`); }
    process.exit(0);
  }

  if (files.length === 0) {
    for (const [name] of SCOPE_RULES) { process.stdout.write(`SCOPE_${name}=false\n`); }
    process.exit(0);
  }

  for (const f of files) {
    for (const [name, patterns] of SCOPE_RULES) {
      if (out[name]) {continue;} // 已命中,跳过
      for (const p of patterns) {
        if (p.test(f)) { out[name] = true; break; }
      }
    }
  }

  for (const [name] of SCOPE_RULES) {
    process.stdout.write(`SCOPE_${name}=${out[name]}\n`);
  }
}

if (import.meta.main) { main(); }
