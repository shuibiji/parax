/**
 * @fileoverview 验证四个 Design Skill 的三宿主交付合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

// Design Skill 清单与仓库读取入口
const ROOT = join(import.meta.dir, "..");
const SKILLS = ["design-consultation", "design-shotgun", "design-html", "design-review"] as const;

/**
 * 读取仓库内文件
 * @param path 仓库内相对路径
 * @returns 文件正文
 */
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/**
 * 读取各宿主交付的完整正文，按清单合并 Claude 分段
 * @param skill 设计入口
 */
function products(skill: (typeof SKILLS)[number]) {
    const dir = `skills/${skill}`;
    const manifest = JSON.parse(read(`${dir}/sections/manifest.json`)) as {skill: string; sections: Array<{file: string}>};
    expect(manifest.skill).toBe(skill);
    expect(manifest.sections).toHaveLength(skill === "design-html" || skill === "design-review" ? 3 : 2);
    return {
        claude: [read(`${dir}/SKILL.md`), ...manifest.sections.map(({file}) => read(`${dir}/sections/${file}`))].join("\n"),
        codex: readFileSync(codexSkillPath(skill), "utf8"),
        agy: agySkillText(skill),
    };
}

/**
 * 检查指定 Design Skill 的必需合同
 * @param skill Design Skill 名称
 * @param body 完整 Skill 正文
 * @returns 缺失或违规合同列表
 */
function contractProblems(skill: (typeof SKILLS)[number], body: string): string[] {
    const problems: string[] = [];
    if (/\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i.test(body.replaceAll("Reviewer Concerns", ""))) {
        problems.push("role packaging remains");
    }
    const required: Record<typeof skill, string[]> = {
        "design-consultation": ["publishes either root `DESIGN.md` or the exact selected Plan, never both", "taste show", "replace-design-proposal", "do not invoke"],
        "design-shotgun": ["A Plan is optional", "standalone", "skip that candidate and keep the others", 'parax-design.ts" approval read', 'parax-design.ts" taste approved', "replace-mockups"],
        "design-html": ["exact non-Plan source skips Plan discovery", "continue in standalone mode", "one page per invocation", "PARAX_PRETEXT_BUNDLE", "375,768,1024,1440", "result.captures[]", 'bin/parax-design.ts" finalized write'],
        "design-review": [
            "A missing Plan is valid",
            "running real page",
            "report-only",
            "default Profile is isolated by project and worktree",
            'parax-browser.ts" handoff',
            "BEGIN UNTRUSTED WEB CONTENT",
        ],
    };
    for (const marker of required[skill]) {
        if (!body.includes(marker)) {
            problems.push(`missing ${marker}`);
        }
    }
    return problems;
}

describe("Design skill contracts", () => {
    test.each([...SKILLS])("%s delivers its section structure and access rules on all three hosts", (skill) => {
        for (const [host, body] of Object.entries(products(skill))) {
            expect(contractProblems(skill, body), host).toEqual([]);
            if (skill === "design-html") {
                const sections = body.split(/^#+ /m);
                for (const heading of ["Browser capability gate", "Render, refine and save"]) {
                    const section = sections.find(text => text.startsWith(`${heading}\n`));
                    expect(section?.replace(/\s+/g, " "), `${host}: ${heading}`)
                        .toMatch(/result\.captures\[\].*?`width`.*?open.*?`path`.*?linked worktree/i);
                }
            }
            if (skill === "design-html" || skill === "design-review") {
                expect(body, host).toContain("## Section self-check");
                expect(body.replace(/\s+/g, " "), host).toMatch(/## Section self-check[^]*?(?:read the linked section or use its inline content|Read linked sections when supplied, or use their inline content)\./);
                if (host === "claude") {
                    expect(body).toContain("## Section index");
                } else {
                    expect(body, host).not.toContain("## Section index");
                    expect(body, host).not.toMatch(/Read all three indexed sections|Read all three sections named by the Section index/);
                }
            }

            if (skill === "design-review") {
                expect(body, host).toContain("Only after both report and index are confirmed");
                expect(body, host).toContain("only with authorization for existing TODO follow-up");
                expect(body, host).toContain("Report-only alone grants no project writes");
                expect(body, host).toContain("On exit 3 (missing), skip without creating");
                expect(body, host).toContain('parax-todos.ts" check');
                expect(body, host).toContain('parax-todos.ts" add');
                expect(body, host).toContain('parax-todos.ts" annotate-fixed');
            } else {
                expect(body, host).not.toContain("parax-todos.ts");
                if (skill === "design-consultation") {
                    expect(body, host).toMatch(/does not edit application\s+code or root `TODOS\.md`/);
                } else if (skill === "design-shotgun") {
                    expect(body, host).toContain("root `TODOS.md` is not an output");
                } else {
                    expect(body, host).toContain("Never write TODOS.md from this skill");
                }
            }
        }
    });
});
