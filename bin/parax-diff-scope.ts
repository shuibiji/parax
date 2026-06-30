/**
 * @fileoverview 改动范围分类:根据 git diff 的文件路径推断改动类型。
 * 输出 SCOPE_*=true|false 行,供 review specialist 选择逻辑消费。
 * 用法: bun parax-diff-scope.ts <base>   stdout=SCOPE_*=... 行
 */
import { execFileSync } from "node:child_process";

/** 范围信号名 → 匹配模式集(文件后缀/路径片段) */
const SCOPE_RULES: [string, RegExp[]][] = [
  ["FRONTEND", [
    /\.(tsx|jsx|vue|svelte|astro|css|scss|less|sass|pcss|html|erb|haml)$/,
    /\/(components|views|styles|css|pages|layouts)\//,
    /tailwind\.config\.|postcss\.config\./,
  ]],
  ["BACKEND", [
    /\.(rb|py|go|rs|java|kt|php|ex)$/,
    /\/(models|controllers|services|middleware|handlers|repositories)\//,
    /\bserver\.(ts|js|go|py|rb)$/,
  ]],
  ["TESTS", [
    /\/(test|tests|spec|__tests__)\//,
    /\.(test|spec)\.(ts|tsx|js|jsx|rb|py|go|rs)$/,
  ]],
  ["DOCS", [
    /\.(md|mdx|rst|txt)$/,
    /\/(docs|doc|documentation)\//,
    /\b(README|CHANGELOG|CONTRIBUTING)\b/,
  ]],
  ["CONFIG", [
    /\.(json|yaml|yml|toml|ini|cfg)$/,
    /\/(config|\.github|\.vscode)\//,
    /\.env\.|\.eslintrc|\.prettierrc/,
  ]],
  ["MIGRATIONS", [
    /\/(migrations|db\/migrate)\//,
    /\.sql$/,
  ]],
  ["API", [
    /\/(api|routes|endpoints|graphql)\//,
    /\bopenapi\.|\bswagger\./,
  ]],
  ["AUTH", [
    /\/(auth|login|session|oauth|sso)\//,
    /\b(auth|authenticate|authorize)\.(ts|js|rb|py|go)$/,
  ]],
];

function main(): void {
  const base = process.argv[2] ?? "main";
  const out: Record<string, boolean> = {};
  for (const [name] of SCOPE_RULES) { out[name] = false; }

  let files: string;
  try {
    files = execFileSync("git", ["diff", `${base}...HEAD`, "--name-only"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    }).trim();
  } catch {
    // diff 失败 → 全部 false
    for (const [name] of SCOPE_RULES) { process.stdout.write(`SCOPE_${name}=false\n`); }
    process.exit(0);
  }

  if (!files) {
    for (const [name] of SCOPE_RULES) { process.stdout.write(`SCOPE_${name}=false\n`); }
    process.exit(0);
  }

  for (const f of files.split("\n")) {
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
