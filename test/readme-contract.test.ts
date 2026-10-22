/**
 * @fileoverview 验证双语 README 的公开硬事实和机器结构
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const ENGLISH = readFileSync(join(ROOT, "README.md"), "utf8");
const CHINESE = readFileSync(join(ROOT, "README.zh-CN.md"), "utf8");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    files?: string[];
};
const HERO_LIGHT = join(ROOT, "assets", "readme", "parax-hero-light.svg");
const HERO_DARK = join(ROOT, "assets", "readme", "parax-hero-dark.svg");
const DOCUMENTS = [ENGLISH, CHINESE] as const;

/**
 * 从当前模板 frontmatter 推导公开 Skill 名单
 * @returns 排序后的 Skill 名称
 */
function metadataSkills(): string[] {
    const names: string[] = [];
    for (const directory of readdirSync(join(ROOT, "skills")).sort()) {
        const path = join(ROOT, "skills", directory, "SKILL.md.tmpl");
        if (!existsSync(path)) {
            continue;
        }
        const source = readFileSync(path, "utf8");
        const frontmatter = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? "";
        const name = /^name:\s*(\S+)$/m.exec(frontmatter)?.[1];
        if (!name) {
            throw new Error(`missing Skill name in ${path}`);
        }
        names.push(`parax:${name}`);
    }
    return names.sort();
}

/**
 * 读取文档中一个有界片段
 * @param text 文档全文
 * @param start 起始标记
 * @param end 结束标记
 * @returns 标记之间的正文
 */
function bounded(text: string, start: string, end: string): string {
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    if (from < 0 || to <= from) {
        throw new Error(`missing README boundary ${start} ... ${end}`);
    }
    return text.slice(from + start.length, to);
}

/**
 * 从 Skill 表第一列提取命令名
 * @param section README Skill 表片段
 * @returns 排序后的 Skill 命令
 */
function tableSkills(section: string): string[] {
    return section.split("\n")
        .map((line) => /^\| `\/([^`]+)` \|/.exec(line)?.[1] ?? null)
        .filter((name): name is string => name !== null)
        .sort();
}

// 这里只守文件关系、派生清单和公开硬事实，不锁定标题、文案与视觉排版。
describe("split bilingual README contract", () => {
    test("the bilingual entry pages and local theme assets ship together", () => {
        expect(ENGLISH).toContain('href="README.zh-CN.md"');
        expect(CHINESE).toContain('href="README.md"');
        expect(PACKAGE.files).toEqual(expect.arrayContaining(["README.md", "README.zh-CN.md"]));
        expect(existsSync(HERO_LIGHT)).toBe(true);
        expect(existsSync(HERO_DARK)).toBe(true);
        for (const text of DOCUMENTS) {
            expect(text).toContain('srcset="assets/readme/parax-hero-dark.svg"');
            expect(text).toContain('srcset="assets/readme/parax-hero-light.svg"');
            expect(text).toContain('src="assets/readme/parax-hero-light.svg"');
            expect(text).not.toContain("img.shields.io");
        }
    });

    test("both documents list every namespaced Skill exactly once in the full catalog", () => {
        const expected = metadataSkills();
        const english = bounded(ENGLISH, "<!-- skills:en:start -->", "<!-- skills:en:end -->");
        const chinese = bounded(CHINESE, "<!-- skills:zh:start -->", "<!-- skills:zh:end -->");
        expect(expected).toHaveLength(27);
        expect(tableSkills(english)).toEqual(expected);
        expect(tableSkills(chinese)).toEqual(expected);
    });

    test("host counts, discovery paths, and Codex Hook facts stay accurate", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("parax@skills-dir");
            expect(text).not.toContain("parax@parax-local");
            expect(text).toContain("~/.codex/parax/codex-skills/parax-*");
            expect(text).toContain("$CODEX_HOME/skills/parax-*");
            expect(text).toContain("$CODEX_HOME/hooks.json");
            expect(text).toContain("$parax-careful");
            expect(text).toContain("$parax-freeze");
            expect(text).toContain("$parax-unfreeze");
            expect(text).toContain("/hooks");
            expect(text).toContain("/parax:plan");
            expect(text).toContain("$parax-plan");
            expect(text).toContain("${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md");
            expect(text).toContain("${CODEX_HOME:-$HOME/.codex}/AGENTS.md");
            expect(text).toContain("## Skill routing");
            expect(text).toContain("parax config set routing_declined false");
            expect(text).not.toContain("parax routing");
            expect(text).not.toContain("hooks/hooks.json");
            expect(text).not.toContain("Codex Freeze Hook");
        }
        expect(ENGLISH).toContain("Claude Code | 27 Skills");
        expect(ENGLISH).toContain("Codex | 26 Skills");
        expect(CHINESE).toContain("Claude Code | 27 个 Skill");
        expect(CHINESE).toContain("Codex | 26 个 Skill");
    });

    test("both documents retain the supported installation and lifecycle commands", () => {
        for (const text of DOCUMENTS) {
            for (const command of [
                "npm install --global parax-skills",
                "npx --yes parax-skills@latest setup",
                "./setup",
                ".\\setup.ps1",
                "parax setup --host claude --default --quiet",
                "parax setup --host codex --default --quiet",
                "parax config set routing_declined false",
                "parax upgrade",
                "parax uninstall",
                "parax doctor",
                "parax setup --repair",
            ]) {
                expect(text, command).toContain(command);
            }
            expect(text).not.toContain("E404");
            expect(text).not.toMatch(/20\d{2}-\d{2}-\d{2}/);
        }
    });

    test("platform claims do not overstate unverified systems", () => {
        expect(ENGLISH).toMatch(/Linux[^\n]*Supported and tested/);
        expect(ENGLISH).toMatch(/macOS[^\n]*not been fully tested/);
        expect(ENGLISH).toMatch(/WSL2[^\n]*Not yet tested/);
        expect(ENGLISH).toMatch(/Native Windows[^\n]*Experimental/);
        expect(CHINESE).toMatch(/Linux[^\n]*已支持并测试/);
        expect(CHINESE).toMatch(/macOS[^\n]*尚未完整验证/);
        expect(CHINESE).toMatch(/WSL2[^\n]*尚未测试/);
        expect(CHINESE).toMatch(/原生 Windows[^\n]*实验性/);
    });
});
