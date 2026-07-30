/**
 * @fileoverview `$SLUG` 只在同一个 bash 块内有效,散文里的内联命令不许用它。
 *
 * 约束的出处是 `scripts/resolvers/preamble/gen-slug-setup.ts:8-10`：每次 Bash 调用
 * 是全新的 shell,变量不跨调用。所以散文里的内联命令要写 `<slug>` 占位符让模型填真值,
 * 只有自己先算过 slug 的自包含 bash 块才写 `$SLUG`。
 *
 * ## 为什么这条必须有守卫
 *
 * 写错了**不报错**。实测:`$SLUG` 未设时 `rm -f ~/.parax/projects/$SLUG/x.json` 的
 * 路径塌成 `projects//x.json`,而 `-f` 把"文件不存在"吞掉 —— **退出码 0,该删的还在**。
 * 于是散文说"坏记录已删",实际没删,下次跑读到同一条坏记录,同样失败。
 * 这就是本守卫写出来时抓到的真 bug(`skills/codex/SKILL.md:799`)。
 *
 * 判据分两条,因为两种写法的失败方式不同:
 *  - 散文里的内联命令(反引号包着、不在 bash 块里)用 $SLUG → 一定失败
 *  - bash 块里用 $SLUG 但块内没自己算过 → 同样失败
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

/** slug-setup 段自己那两句是在**声明**这个变量,不是拿它当命令用。 */
const DECLARATIONS = ["set `$SLUG`", "Use `$SLUG` for all"];

describe("散文里的内联命令不许用 $SLUG", () => {
    test("扫到了产物", () => {
        expect(products().length).toBeGreaterThan(20);
    });

    for (const rel of products()) {
        test(`${rel}`, () => {
            const lines = readFileSync(join(ROOT, rel), "utf8").split("\n");
            const bad: string[] = [];
            let inBlock = false;
            for (const [i, line] of lines.entries()) {
                if (line.trim().startsWith("```")) {
                    inBlock = !inBlock;
                    continue;
                }
                if (inBlock || line.trim().startsWith("#")) continue;
                if (DECLARATIONS.some((d) => line.includes(d))) continue;
                for (const m of line.matchAll(/`([^`]*\$SLUG[^`]*)`/g)) {
                    // 只咬**命令**,不咬"提到这个变量"。判据是反引号里带路径分隔符 ——
                    // 裸写 `$SLUG` 解释它是什么不会执行,拼进路径的才会。
                    if (!m[1]!.includes("/")) continue;
                    bad.push(`  :${i + 1}  \`${m[1]}\``);
                }
            }
            expect(
                bad.join("\n"),
                `${rel} 的散文里有内联命令用了 $SLUG —— 新 shell 里它是空的,路径会塌,` +
                    `而 rm -f / ls 这类命令还会返回 0,失败是静默的。改用 <slug> 占位符。`,
            ).toBe("");
        });
    }
});

describe("用 $SLUG 的 bash 块必须块内自己算过", () => {
    for (const rel of products()) {
        test(`${rel}`, () => {
            const text = readFileSync(join(ROOT, rel), "utf8");
            const bad: string[] = [];
            for (const m of text.matchAll(/```bash\n([\s\S]*?)```/g)) {
                const block = m[1]!;
                if (!block.includes("$SLUG")) continue;
                // 自算的形状:SLUG=$(bun .../parax-slug.ts ...)
                if (/SLUG=\$\([^)]*parax-slug/.test(block)) continue;
                const line = text.slice(0, m.index).split("\n").length;
                const first = block.split("\n").find((l) => l.includes("$SLUG"))!;
                bad.push(`  :${line}  ${first.trim().slice(0, 70)}`);
            }
            expect(
                bad.join("\n"),
                `${rel} 有 bash 块用 $SLUG 却没在块内算过它 —— 上一个块算的到不了这里`,
            ).toBe("");
        });
    }
});
