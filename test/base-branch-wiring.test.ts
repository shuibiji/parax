/**
 * @fileoverview 业务接线：写了 `<base>` 的地方，必须能追溯到主干分支探测。
 *
 * 主干不一定叫 main —— 可能叫 master，开着 PR/MR 时还应该用它的目标分支
 * （`scripts/resolvers/gen-base-branch-detect.ts:4-8`）。名字猜错，整个 diff 就是错的，
 * 而 `git diff main...HEAD` 在没有 main 的仓库里**不报错**，只是给出空 diff ——
 * 于是"没有改动"这个结论是假的，评审门、发布门全都照过。
 *
 * 所以这一条不是散文措辞检查，是**接线检查**：产物里凡是出现 `<base>` 占位符的，
 * 都得有一条路通到那段探测。三种合法形态：
 *
 *  1. 自己带探测段（调 `bin/parax-base-branch.ts`）—— plan / ship 走这条
 *  2. 是分段文件，主技能带探测段 —— ship 的 7 个分段走这条（分段是运行时按需读，
 *     读到时代理已经跑过主文件的探测）
 *  3. 明确点名那一节 —— review / implement 的失败三段论走这条，原文写的是
 *     "substitute <base> with the BASE_BRANCH detected in ..."
 *
 * 三条都不满足 = 接线断了：代理会把 `<base>` 当字面量，或者自己猜一个分支名。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 探测段的标志：那条 bin 调用。散文措辞可以变，这条命令不能变。 */
const DETECT_CALL = "bin/parax-base-branch.ts";
/** 前向引用的标志：点名探测那一节的标题。 */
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

/** 分段文件 → 它主技能的 SKILL.md。非分段返回 undefined。 */
function parentSkill(rel: string): string | undefined {
    if (basename(dirname(rel)) !== "sections") return undefined;
    return join(dirname(dirname(rel)), "SKILL.md");
}

const USERS = products().filter((rel) => read(rel).includes("<base>"));

describe("用了 <base> 的产物都能追溯到探测段", () => {
    test("确实有产物在用 <base>（判据没有空转）", () => {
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
                `${rel} 用了 <base> 却追溯不到探测段 —— 三条都不满足：` +
                    `自带探测(${ownDetect}) / 主技能带(${parentDetect}) / 点名那一节(${namesIt})。` +
                    `代理会把 <base> 当字面量或自己猜分支名，而 git diff 对不存在的分支不报错，` +
                    `只给空 diff —— "没有改动"这个假结论会让评审门和发布门照过。`,
            ).toBe(true);
        });
    }
});

describe("探测段自己的合同", () => {
    test("两个变体都调同一条 bin，不各自实现一遍", () => {
        // 探测链住在那个 bin 里（gen-base-branch-detect.ts:8）。散文里再写一遍
        // 降级顺序就会漂移 —— 两处不一致时没人知道哪个算数。
        const withDetect = products().filter((r) => read(r).includes(DETECT_CALL));
        expect(withDetect.length).toBeGreaterThan(1);
        for (const rel of withDetect) {
            expect(read(rel), `${rel} 的探测段没走 bin`).toContain(
                `bun \${CLAUDE_PLUGIN_ROOT}/${DETECT_CALL}`,
            );
        }
    });

    test("探测段必须立下代入规则，否则 <base> 会被当字面量", () => {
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

    test("codex 变体点明了不解析的后果", () => {
        // 它的利害与其他技能不同：<base> 不解析 → merge-base 为空 → 评审门白跑。
        const text = read("skills/codex/SKILL.md");
        expect(text).toContain("an unresolved base makes");
        expect(text).toMatch(/review gate, meaningless/);
    });

    test("通用变体列全了降级链，缺一级就会在没有 main 的仓库上失败", () => {
        const text = read("skills/review/SKILL.md");
        for (const step of ["gh/glab", "symbolic-ref refs/remotes/origin/HEAD",
            "origin/main", "origin/master"]) {
            expect(text, `降级链缺了 ${step}`).toContain(step);
        }
        expect(text, "没写兜底").toMatch(/falls back to `main`|falls back to \\`main\\`/);
    });
});
