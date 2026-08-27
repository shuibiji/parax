/**
 * @fileoverview 验证生成产物只在自包含 Bash 块内使用 SLUG 变量
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 列出所有生成的 Skill 与分段产物
 * @returns 仓库相对路径
 */
function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

// 变量声明文字不是可执行命令
const DECLARATIONS = ["set `$SLUG`", "Use `$SLUG` for all"];

describe("inline prose commands do not use $SLUG", () => {
    test("discovers generated products", () => {
        expect(products().length).toBeGreaterThan(20);
    });

    for (const relativePath of products()) {
        test(`${relativePath}`, () => {
            const lines = readFileSync(join(ROOT, relativePath), "utf8").split("\n");
            const invalid: string[] = [];
            let inBlock = false;
            for (const [index, line] of lines.entries()) {
                if (line.trim().startsWith("```")) {
                    inBlock = !inBlock;
                    continue;
                }
                if (inBlock || line.trim().startsWith("#")) {
                    continue;
                }
                if (DECLARATIONS.some((declaration) => line.includes(declaration))) {
                    continue;
                }
                for (const match of line.matchAll(/`([^`]*\$SLUG[^`]*)`/g)) {
                    // 只有带路径分隔符的反引号内容才是命令
                    if (!match[1]!.includes("/")) {
                        continue;
                    }
                    invalid.push(`  :${index + 1}  \`${match[1]}\``);
                }
            }
            expect(
                invalid.join("\n"),
                `${relativePath} has an inline command that uses $SLUG outside its shell`,
            ).toBe("");
        });
    }
});

describe("Bash blocks using $SLUG compute it locally", () => {
    for (const relativePath of products()) {
        test(`${relativePath}`, () => {
            const text = readFileSync(join(ROOT, relativePath), "utf8");
            const invalid: string[] = [];
            for (const match of text.matchAll(/```bash\n([\s\S]*?)```/g)) {
                const block = match[1]!;
                if (!block.includes("$SLUG")) {
                    continue;
                }
                if (/SLUG=\$\([^)]*parax-slug/.test(block)) {
                    continue;
                }
                const line = text.slice(0, match.index).split("\n").length;
                const first = block.split("\n").find((value) => value.includes("$SLUG"))!;
                invalid.push(`  :${line}  ${first.trim().slice(0, 70)}`);
            }
            expect(
                invalid.join("\n"),
                `${relativePath} uses $SLUG in a Bash block without computing it locally`,
            ).toBe("");
        });
    }
});
