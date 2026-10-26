/**
 * @fileoverview 根据 Git 改动路径输出评审范围信号
 */

import {execFileSync} from "node:child_process";

// 评审范围信号及对应的文件路径模式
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
        // 非前端的 TypeScript 和 JavaScript 文件归入后端范围
        /\.(ts|js|mjs|cjs|mts|cts)$/,
        // 其余系统与后端语言源码同样归入后端范围
        /\.(c|cc|cpp|h|hpp|cs|swift|m|mm|sh|bash|zsh|ps1|pl|lua|scala|clj|hs|dart|r|jl)$/,
    ]],
    ["TESTS", [
        /(^|\/)(test|tests|spec|__tests__|cypress|e2e)\//,
        /\.(test|spec)\./,
        /_(test|spec)\./,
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
        // 锁文件中的依赖版本变化归入配置范围
        /(^|\/)(bun\.lock|bun\.lockb|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock|go\.sum|composer\.lock)$/,
        // 依赖声明文件同样归入配置范围
        /(^|\/)(Gemfile|requirements\.txt|go\.mod)$/,
    ]],
    ["MIGRATIONS", [
        /(^|\/)migrations\//,
        /(^|\/)db\/migrate\//,
        // data_migrate 等工具的数据迁移目录同样归入迁移范围
        /(^|\/)db\/data\//,
        /(^|\/)data_migrations\//,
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

// 前端范围的路径模式
const FRONTEND_PATTERNS = SCOPE_RULES.find(([name]) => name === "FRONTEND")![1];

/**
 * 读取 Git 改动文件并输出全部评审范围信号
 */
function main(): void {
    const base = process.argv[2] ?? "main";
    const output: Record<string, boolean> = {};
    for (const [name] of SCOPE_RULES) {
        output[name] = false;
    }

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
        // Git 比较失败时输出全否结果
        for (const [name] of SCOPE_RULES) {
            process.stdout.write(`SCOPE_${name}=false\n`);
        }
        process.exit(0);
    }

    if (files.length === 0) {
        for (const [name] of SCOPE_RULES) {
            process.stdout.write(`SCOPE_${name}=false\n`);
        }
        process.exit(0);
    }

    for (const file of files) {
        const frontend = FRONTEND_PATTERNS.some((pattern) => pattern.test(file));
        for (const [name, patterns] of SCOPE_RULES) {
            // 前端文件不归入后端范围
            if (output[name] || (name === "BACKEND" && frontend)) {
                continue;
            }
            for (const pattern of patterns) {
                if (pattern.test(file)) {
                    output[name] = true;
                    break;
                }
            }
        }
    }

    for (const [name] of SCOPE_RULES) {
        process.stdout.write(`SCOPE_${name}=${output[name]}\n`);
    }
}

if (import.meta.main) {
    main();
}
