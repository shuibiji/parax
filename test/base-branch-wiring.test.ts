/**
 * @fileoverview 验证所有基础分支占位符都连接到统一探测流程
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 基础分支探测命令的稳定标识
const DETECT_CALL = "bin/parax-base-branch.ts";
// 引用统一探测段落时使用的标题
const NAMES_SECTION = "Detect platform and base branch";

/**
 * 读取生成的 Skill 产物
 * @param rel 相对仓库根目录的文件路径
 * @returns 文件正文
 */
function read(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/**
 * 列出生成的 Skill 主文件和分段文件
 * @returns 生成产物路径列表
 */
function products(): string[] {
    return [
        ...new Bun.Glob("skills/*/SKILL.md").scanSync({cwd: ROOT}),
        ...new Bun.Glob("skills/*/sections/*.md").scanSync({cwd: ROOT}),
    ].sort();
}

/**
 * 查找分段文件所属的 Skill 主文件
 * @param rel 相对仓库根目录的文件路径
 * @returns 主 Skill 路径，非分段文件返回 undefined
 */
function parentSkill(rel: string): string | undefined {
    if (basename(dirname(rel)) !== "sections") {
        return undefined;
    }
    return join(dirname(dirname(rel)), "SKILL.md");
}

// 合同列出的十个基线探测入口
const DETECTOR_SKILLS = [
    "autoplan", "codex", "implement", "plan-case-review", "plan-design-review",
    "plan-review", "qa", "qa-only", "review", "ship",
];

const USERS = products().filter((rel) => read(rel).includes("<base>"));

describe("generated products using <base> trace to branch detection", () => {
    test("finds products that use <base>", () => {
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
                `${rel} uses <base> without its own detector, a parent detector, or a detector reference`,
            ).toBe(true);
        });
    }
});

describe("base branch detector contract", () => {
    test("the declared Skill templates include the detector placeholder", () => {
        const templates = new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT});
        const consumers = [...templates].filter((rel) => read(rel).includes("{{BASE_BRANCH_DETECT}}"));
        expect(consumers.map((rel) => basename(dirname(rel))).sort()).toEqual(DETECTOR_SKILLS);
    });

    for (const skill of DETECTOR_SKILLS) {
        test(`${skill} calls the shared detector and uses the printed branch`, () => {
            const text = read(`skills/${skill}/SKILL.md`);
            const args = skill === "ship" ? ' --fallback-base "$SHIP_POLICY_BASE"' : "";
            expect(text).toContain(`\`\`\`bash\nbun "\${PARAX_ROOT}/${DETECT_CALL}"${args}\n\`\`\``);
            expect(text).toContain("BASE_SOURCE: fallback");
            expect(text).toContain("refs/remotes/origin/main");
            expect(text).toContain("refs/remotes/origin/master");
            expect(text).toMatch(/substitute\s+the\s+printed\s+`BASE_BRANCH`/i);
        });
    }

    test("Codex explains the consequence of an unresolved base", () => {
        const text = read("skills/codex/SKILL.md");
        expect(text).toContain("If Git cannot resolve that base, it cannot compare the branches.");
    });

    test("the shared variant retains every fallback step", () => {
        const text = read("skills/review/SKILL.md");
        for (const step of [
            "gh/glab",
            "symbolic-ref refs/remotes/origin/HEAD",
            "origin/main",
            "origin/master",
        ]) {
            expect(text, `Fallback step is missing: ${step}`).toContain(step);
        }
        expect(text, "The final fallback is missing")
            .toMatch(/falls back to `main`|falls back to \\`main\\`/);
    });
});
