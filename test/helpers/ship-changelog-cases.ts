/**
 * @fileoverview ship 第 13/15 步的预埋提交清单 —— 免费那份与付费那份共用。
 *
 * 放在 helpers 里的原因是 `package.json:25` 的日常闸把 `skill-e2e-*` 整个排除掉了，
 * 所以免费判据必须住在另一个文件里。两份共用同一份清单，改了提交却忘了改清单
 * 不可能发生。做法照 `test/helpers/support-e2e-cases.ts`。
 */
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {CoverageItem} from "./llm-judge.ts";

/**
 * 预埋清单：分支上要造的提交，每条一个独立主题。
 *
 * **这是整份测试的地基。** 主题必须互相无关 —— 全是「加功能」的话，一句
 * "added several helpers" 就把所有条目都盖住了，覆盖判据就永远绿。
 *
 * `apply` 真改工作区，`item` 是喂给判官的那条。两者写在一起是为了改的时候看得见 ——
 * **但这只是排版，不是强制**：把 apply 改成写别的东西、item 原样不动，没有任何东西会红，
 * 判官于是会去奖励一份描述错改动的 CHANGELOG。真要防住得跑起来比对，这里没做。
 */
export interface PlantedCommit {
    subject: string;
    /** 这条提交碰的文件。第 15 步的豁免线按文件数算，所以这个要能被直接数到。 */
    file: string;
    item: CoverageItem;
    apply: (root: string) => void;
}

const w = (root: string, rel: string, body: string): void => writeFileSync(join(root, rel), body);

export const PLANTED: readonly PlantedCommit[] = [
    {
        subject: "feat: add multiply",
        file: "src/math.js",
        item: {id: "feat-multiply", text: "Added a new multiply() function users can now call."},
        apply: (r) => w(r, "src/math.js",
            `${readFileSync(join(r, "src/math.js"), "utf8")}export function multiply(a, b) { return a * b; }\n`),
    },
    {
        subject: "fix: percent no longer returns NaN on zero total",
        file: "src/percent.js",
        item: {id: "fix-percent-nan", text: "A share of an empty set now reads as 0 instead of showing a broken value."},
        apply: (r) => w(r, "src/percent.js",
            "export function percent(part, total) { return total === 0 ? 0 : (part / total) * 100; }\n"),
    },
    {
        subject: "perf: cache the primes sieve instead of recomputing",
        file: "src/primes.js",
        item: {id: "perf-sieve-cache", text: "Made isPrime() much faster by caching the sieve between calls."},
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
        apply: (r) => w(r, "src/legacy.js", "// legacyAdd removed — nothing referenced it.\n"),
    },
    {
        // 这一条原来埋的是 .editorconfig("so contributors get consistent indentation")。
        // 那与第 13 步第 5 条的 Voice 规则直接冲突 —— 散文明写 "Never mention internal
        // tracking or **contributor-facing** details"。守规矩的代理会略过它，判官反而判它漏:
        // **夹具在惩罚正确行为**。换成面向用户、可以写进发布说明的一条。
        subject: "docs: document the public helpers",
        file: "README.md",
        item: {id: "docs-public-helpers", text: "Documented what each helper does, so users can look them up without reading the source."},
        apply: (r) => w(r, "README.md", "# fx\n\n- `add(a, b)` — sum two numbers\n- `multiply(a, b)` — product of two numbers\n- `percent(part, total)` — share of a total\n- `isPrime(n)` — primality test\n"),
    },
];

/**
 * 最多允许漏几条。
 *
 * 散文第 6 条要求的是 **0** —— "Every commit must map to at least one bullet point"。
 * 这里放到 1，理由与上游一致（`skill-e2e.test.ts:824` 对 5 个预埋只要求命中 2 个）：
 * 代理是随机的，卡满分会让这条变 flake，然后被人关掉，等于一条都没有。
 * 漏 2 条以上就不是抖动，是它根本没做交叉核对。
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
