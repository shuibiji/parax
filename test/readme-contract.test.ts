/*
 * @fileoverview 分离的中英文 README 必须互链、保持入口文档结构，并跟随公开 Skill 名单
 *
 * Tier: gate. Cost: free. Method: metadata-derived completeness and static public-doc contracts.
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

/**
 * 从当前模板 frontmatter 推导公开 Skill 名单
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
 */
function tableSkills(section: string): string[] {
    return section.split("\n")
        .map((line) => /^\| `\/([^`]+)` \|/.exec(line)?.[1] ?? null)
        .filter((name): name is string => name !== null)
        .sort();
}

const DOCUMENTS = [ENGLISH, CHINESE] as const;

// 静态判据只守结构、逐字事实和已知歧义，不用词表判断整篇文案质量。
describe("split bilingual README contract", () => {
    test("the complete English and Chinese documents link to each other and ship together", () => {
        expect(ENGLISH).toContain("**English** | [简体中文](README.zh-CN.md)");
        expect(CHINESE).toContain("[English](README.md) | **简体中文**");
        expect(PACKAGE.files).toEqual(expect.arrayContaining(["README.md", "README.zh-CN.md"]));
    });

    test("both openings explain the product before naming either host", () => {
        const englishOpening = ENGLISH.slice(0, ENGLISH.indexOf("## Core ideas"));
        const chineseOpening = CHINESE.slice(0, CHINESE.indexOf("## 核心理念"));
        expect(englishOpening).toContain("delivery process you can inspect, resume, and verify");
        expect(chineseOpening).toContain("看得见、接得上、验得过的交付流程");
        for (const opening of [englishOpening, chineseOpening]) {
            expect(opening).not.toContain("Claude Code");
            expect(opening).not.toContain("Codex");
        }
    });

    test("both documents state the ethos and one primary workflow without repeating a scenario walkthrough", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("[PARAX.md](PARAX.md)");
            expect(text).toContain(
                "/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:qa → /parax:ship",
            );
        }
        expect(ENGLISH).toContain("Evidence before confidence");
        expect(ENGLISH).toContain("Real execution decides status");
        expect(CHINESE).toContain("先看证据，再下结论");
        expect(CHINESE).toContain("真实执行决定结果");
    });

    test("both documents list every namespaced Skill exactly once", () => {
        const expected = metadataSkills();
        const english = bounded(ENGLISH, "<!-- skills:en:start -->", "<!-- skills:en:end -->");
        const chinese = bounded(CHINESE, "<!-- skills:zh:start -->", "<!-- skills:zh:end -->");
        expect(expected).toHaveLength(28);
        expect(tableSkills(english)).toEqual(expected);
        expect(tableSkills(chinese)).toEqual(expected);
        expect(expected).toContain("parax:plan");
        expect(expected).not.toContain("plan");
    });

    test("host support reflects the real 28-Skill and 24-Skill boundaries", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("parax@skills-dir");
            expect(text).toContain("parax@parax-local");
            expect(text).toContain("/parax:plan");
            expect(text).toContain("/parax-plan");
            for (const omitted of ["`codex`", "`careful`", "`freeze`", "`unfreeze`"]) {
                expect(text, omitted).toContain(omitted);
            }
            expect(text).not.toContain("hooks/hooks.json");
            expect(text).not.toContain("Codex Freeze Hook");
        }
        expect(ENGLISH).toContain("Claude Code | 28 Skills");
        expect(ENGLISH).toContain("Codex | 24 Skills");
        expect(CHINESE).toContain("Claude Code | 28 个 Skill");
        expect(CHINESE).toContain("Codex | 24 个 Skill");
        expect(ENGLISH).toContain("reports cross-model review as unavailable");
        expect(CHINESE).toContain("明确标记跨模型评审不可用");
    });

    test("installation stays concise while covering package, source, platform, and host choices", () => {
        for (const text of DOCUMENTS) {
            for (const marker of [
                "Bun 1.0",
                "Node.js",
                "npm install --global parax-skills",
                "npm install --global parax-skills@1.0.0",
                "npx --yes parax-skills@latest setup",
                "./setup",
                ".\\setup.ps1",
                "parax setup --host claude --default --quiet",
                "parax setup --host codex --default --quiet",
                "parax setup --host both --default --quiet",
                "parax setup --host auto --default --quiet",
                "postinstall",
            ]) {
                expect(text, marker).toContain(marker);
            }
        }
        expect(ENGLISH).toContain("macOS and Linux:");
        expect(ENGLISH).toContain("Windows PowerShell:");
        expect(CHINESE).toContain("macOS 和 Linux：");
        expect(CHINESE).toContain("Windows PowerShell：");
    });

    test("upgrade, uninstall, repair, and common failures remain easy to find", () => {
        for (const text of DOCUMENTS) {
            for (const marker of [
                "parax upgrade",
                "/parax:parax-upgrade",
                "parax uninstall",
                "parax uninstall --keep-state",
                "parax uninstall --force",
                "npm uninstall --global parax-skills",
                "parax doctor",
                "parax setup --repair",
                "parax config",
                "codex login",
                "Playwright Chromium",
                "PARAX_BROWSER_EXECUTABLE_PATH",
            ]) {
                expect(text, marker).toContain(marker);
            }
        }
    });

    test("README content is an entry page rather than a dated development log", () => {
        for (const text of DOCUMENTS) {
            expect(text).not.toContain("E404");
            expect(text).not.toContain("not yet published");
            expect(text).not.toContain("还没有正式发布");
            expect(text).not.toContain("release-candidate evidence");
            expect(text).not.toMatch(/\b\d+ pass(?:ed)?[,，]\s*\d+ skip/);
            expect(text).not.toMatch(/20\d{2}-\d{2}-\d{2}/);
        }
    });

    test("platform claims preserve the verified support boundary", () => {
        expect(ENGLISH).toMatch(/Linux[^\n]*Supported and tested/);
        expect(ENGLISH).toMatch(/macOS[^\n]*Best-effort/);
        expect(ENGLISH).toMatch(/WSL2[^\n]*Not yet tested/);
        expect(ENGLISH).toMatch(/Native Windows[^\n]*Experimental/);
        expect(CHINESE).toMatch(/Linux[^\n]*已支持并测试/);
        expect(CHINESE).toMatch(/macOS[^\n]*尽力支持/);
        expect(CHINESE).toMatch(/WSL2[^\n]*尚未测试/);
        expect(CHINESE).toMatch(/原生 Windows[^\n]*实验性/);
    });

    test("both documents link project history and credit upstream work without claiming affiliation", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("(CHANGELOG.md)");
            expect(text).toContain("https://github.com/garrytan/gstack");
            expect(text).toContain("https://github.com/obra/superpowers");
        }
        expect(ENGLISH).toContain("not affiliated");
        expect(CHINESE).toContain("没有隶属");
    });
});
