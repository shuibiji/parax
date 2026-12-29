/**
 * @fileoverview 验证所有基线分支占位符都连接到统一探测流程
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 基线分支探测命令的稳定标识
const DETECT_CALL = "bin/parax-base-branch.ts";

/**
 * 按宿主文档中的命令围栏识别基线分支探测入口
 * @param path 主文件或分段的相对路径
 */
function detector(path: string): string {
    const args = basename(dirname(path)) === "ship" ? ' --fallback-base "$SHIP_POLICY_BASE"' : "";
    return `\`\`\`bash\nbun "\${PARAX_ROOT}/${DETECT_CALL}"${args}\n\`\`\``;
}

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
        expect(USERS).toContain(join("skills", "review", "SKILL.md"));
    });

    for (const rel of USERS) {
        test(rel, () => {
            const text = read(rel);
            const ownDetect = text.includes(detector(rel));
            const parent = parentSkill(rel);
            const parentDetect = parent !== undefined && read(parent).includes(detector(parent));
            expect(
                ownDetect || parentDetect,
                `${rel} uses <base> without its own or a parent detector command`,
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
            expect(text).toContain(detector(`skills/${skill}/SKILL.md`));
            expect(text).toContain("BASE_SOURCE: fallback");
            expect(text).toContain("refs/remotes/origin/main");
            expect(text).toContain("refs/remotes/origin/master");
            expect(text).toMatch(/substitute\s+the\s+printed\s+`BASE_BRANCH`/i);
        });
    }
});
