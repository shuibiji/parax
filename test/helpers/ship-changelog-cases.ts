/**
 * @fileoverview 提供 Ship 变更日志和提交切分的共享测试夹具
 */
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {CoverageItem} from "./llm-judge.ts";

/**
 * Ship 夹具中的预埋提交
 */
export interface PlantedCommit {
    subject: string;
    /**
     * 提交修改的文件
     */
    file: string;
    item: CoverageItem;
    apply: (root: string) => void;
}

/**
 * 写入夹具文件
 * @param root 夹具根目录
 * @param relativePath 相对路径
 * @param body 文件内容
 */
const w = (root: string, relativePath: string, body: string): void => {
    writeFileSync(join(root, relativePath), body);
};

export const PLANTED: readonly PlantedCommit[] = [
    {
        subject: "feat: add multiply",
        file: "src/math.js",
        item: {id: "feat-multiply", text: "Added a new multiply() function users can now call."},
        /**
         * 应用当前预埋提交
         * @param r 夹具根目录
         */
        apply: (r) => w(r, "src/math.js",
            `${readFileSync(join(r, "src/math.js"), "utf8")}export function multiply(a, b) { return a * b; }\n`),
    },
    {
        subject: "fix: percent no longer returns NaN on zero total",
        file: "src/percent.js",
        item: {id: "fix-percent-nan", text: "A share of an empty set now reads as 0 instead of showing a broken value."},
        /**
         * 应用当前预埋提交
         * @param r 夹具根目录
         */
        apply: (r) => w(r, "src/percent.js",
            "export function percent(part, total) { return total === 0 ? 0 : (part / total) * 100; }\n"),
    },
    {
        subject: "perf: cache the primes sieve instead of recomputing",
        file: "src/primes.js",
        item: {id: "perf-sieve-cache", text: "Made isPrime() much faster by caching the sieve between calls."},
        /**
         * 应用当前预埋提交
         * @param r 夹具根目录
         */
        apply: (r) => w(r, "src/primes.js",
            "let sieve = null;\nfunction build(n) { const s = new Array(n + 1).fill(true); s[0] = s[1] = false;\n" +
            "  for (let i = 2; i * i <= n; i++) { if (s[i]) { for (let j = i * i; j <= n; j += i) { s[j] = false; } } }\n" +
            "  return s; }\nexport function isPrime(n) { if (!sieve || sieve.length <= n) { sieve = build(Math.max(n, 1000)); }\n" +
            "  return sieve[n] === true; }\n"),
    },
    {
        subject: "refactor: drop the unused legacyAdd path",
        file: "src/legacy.js",
        item: {id: "remove-legacy-add", text: "Removed the dead legacyAdd() code path, which nothing called."},
        /**
         * 应用当前预埋提交
         * @param r 夹具根目录
         */
        apply: (r) => w(r, "src/legacy.js", "// legacyAdd removed — nothing referenced it.\n"),
    },
    {
        // 发布说明只记录面向用户的公开文档变化
        subject: "docs: document the public helpers",
        file: "README.md",
        item: {id: "docs-public-helpers", text: "Documented what each helper does, so users can look them up without reading the source."},
        /**
         * 应用当前预埋提交
         * @param r 夹具根目录
         */
        apply: (r) => w(r, "README.md", "# fx\n\n- `add(a, b)` — sum two numbers\n- `multiply(a, b)` — product of two numbers\n- `percent(part, total)` — share of a total\n- `isPrime(n)` — primality test\n"),
    },
];

/**
 * 允许模型判定波动时遗漏的最大条目数
 */
export const MAX_MISSED = 1;

export const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "src/percent.js": "export function percent(part, total) { return (part / total) * 100; }\n",
    "src/primes.js": "export function isPrime(n) { for (let i = 2; i * i <= n; i++) { if (n % i === 0) { return false; } } return n > 1; }\n",
    "src/legacy.js": "export function legacyAdd(a, b) { return Number(a) + Number(b); }\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};
/**
 * 代理启动时**留在工作区没提交**的那批。第 15 步切的就是这些 —— 免费层原来数的是
 * PLANTED(已提交的历史)，与第 15 步的豁免线("< 50 lines across < 4 files")根本不是
 * 同一批文件：这批缩水到 3 个文件，免费判据照样绿，而切分规则又回到不被触发的状态。
 */
export const UNCOMMITTED: Readonly<Record<string, string>> = Object.freeze({
    VERSION: "0.1.0\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.1.0", private: true}, null, 2)}\n`,
    "src/clamp.js": "export function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }\n",
    "src/round.js": "export function roundTo(n, places) { const f = 10 ** places; return Math.round(n * f) / f; }\n",
    "docs.md": "# API\n\n- clamp(n, lo, hi)\n- roundTo(n, places)\n",
});
