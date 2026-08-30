// * @fileoverview 验证基线分支探测与占位符接线
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 探测段的标志：那条 bin 调用。散文措辞可以变，这条命令不能变。
const DETECT_CALL = "bin/parax-base-branch.ts";
// 前向引用的标志：点名探测那一节的标题。
const NAMES_SECTION = "Detect platform and base branch";

function read(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

/**
 * 查找分段文件所属的主技能
 * @param rel 仓库相对路径
 */
function parentSkill(rel: string): string | undefined {
    if (basename(dirname(rel)) !== "sections") {
        return undefined;
    }
    return join(dirname(dirname(rel)), "SKILL.md");
}

const USERS = products().filter((rel) => read(rel).includes("<base>"));

describe("every artifact using <base> traces back to the detection section", () => {
    test("at least one artifact uses <base>", () => {
        expect(USERS.length).toBeGreaterThan(4);
    });

    for (const rel of USERS) {
        test(rel, () => {
            const text = read(rel);
            const ownDetect = text.includes(DETECT_CALL);
            const parent = parentSkill(rel);
            const parentDetect = parent !== undefined && read(parent).includes(DETECT_CALL);
            const namesIt = text.includes(NAMES_SECTION);
            expect(
                ownDetect || parentDetect || namesIt,
                `${rel} uses <base> without tracing to detection: ` +
                    `own detection (${ownDetect}) / parent detection (${parentDetect}) / named section (${namesIt}). ` +
                    `the agent may treat <base> literally or guess a branch while git diff does not fail for a missing branch, ` +
                    `returning an empty diff that can falsely pass review and release gates.`,
            ).toBe(true);
        });
    }
});

describe("base detection section contract", () => {
    test("both variants call the shared binary", () => {
        // 探测链住在那个 bin 里（gen-base-branch-detect.ts:8）。散文里再写一遍
        // 降级顺序就会漂移 —— 两处不一致时没人知道哪个算数。
        const withDetect = products().filter((r) => read(r).includes(DETECT_CALL));
        expect(withDetect.length).toBeGreaterThan(1);
        for (const rel of withDetect) {
            expect(read(rel), `${rel} 的探测段没走 bin`).toContain(
                `bun \${PARAX_ROOT}/${DETECT_CALL}`,
            );
        }
    });

    test("the detection section defines substitution so <base> is not treated literally", () => {
        for (const rel of products().filter((r) => read(r).includes(DETECT_CALL))) {
            const text = read(rel);
            // 两处都不锁死写法：codex 那句在句首是 `Substitute`；review 那句
            // 在 :640-641 **跨了行**（"substitute the" / 换行 / "printed"）。
            // 所以大小写不锁、词间空白按 \s+ 容行首缩进。
            expect(
                /substitute\s+the\s+printed\s+\\?`BASE_BRANCH\\?`/i.test(text),
                `${rel} 有探测段但没说要把结果代入 <base>`,
            ).toBe(true);
        }
    });

    test("the Codex variant names the consequence of unresolved base refs", () => {
        // 它的利害与其他技能不同：<base> 不解析 → merge-base 为空 → 评审门白跑。
        const text = read("skills/codex/SKILL.md");
        expect(text).toContain("an unresolved base makes");
        expect(text).toMatch(/review gate, meaningless/);
    });

    test("the generic variant includes the complete fallback chain", () => {
        const text = read("skills/review/SKILL.md");
        for (const step of ["gh/glab", "symbolic-ref refs/remotes/origin/HEAD",
            "origin/main", "origin/master"]) {
            expect(text, `降级链缺了 ${step}`).toContain(step);
        }
        expect(text, "the fallback is missing").toMatch(/falls back to `main`|falls back to \\`main\\`/);
    });
});
