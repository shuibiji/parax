/*
 * @fileoverview 分离的中英文 README 必须完整、互链，并跟随公开 Skill 名单。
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
 * 从当前模板 frontmatter 推导宿主实际显示的公开 Skill 名单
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

// 静态判据只守结构、逐字事实和已知歧义，不尝试用词表判断整体文案语义。
describe("split bilingual README contract", () => {
    test("the complete English and Chinese documents link to each other and ship together", () => {
        expect(ENGLISH).toContain("[简体中文](README.zh-CN.md)");
        expect(CHINESE).toContain("[English](README.md)");
        expect(PACKAGE.files).toEqual(expect.arrayContaining(["README.md", "README.zh-CN.md"]));
        expect(ENGLISH).not.toContain("<!-- zh:start -->");
        expect(CHINESE).not.toContain("<!-- en:start -->");
    });

    test("both documents list every installed namespaced Skill exactly once", () => {
        const expected = metadataSkills();
        const english = bounded(ENGLISH, "<!-- skills:en:start -->", "<!-- skills:en:end -->");
        const chinese = bounded(CHINESE, "<!-- skills:zh:start -->", "<!-- skills:zh:end -->");
        expect(expected).toHaveLength(28);
        expect(tableSkills(english)).toEqual(expected);
        expect(tableSkills(chinese)).toEqual(expected);
        expect(expected).toContain("parax:plan");
        expect(expected).not.toContain("plan");
    });

    test("both documents distinguish Claude plugin namespaces from Codex prefixes", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("parax@skills-dir");
            expect(text).toContain("/parax:plan");
            expect(text).toContain("/parax-plan");
            expect(text).toContain("~/.parax/runtime/claude-plugin");
            expect(text).toContain("~/.claude/skills/parax");
            expect(text).toContain("hooks/hooks.json");
            expect(text).toContain("~/.claude/settings.json");
            expect(text).toContain("~/.codex/skills/parax-*");
            expect(text).toContain("claude plugin install");
            expect(text).toContain("claude plugin disable parax@skills-dir --scope user");
            expect(text).toContain("claude plugin enable parax@skills-dir --scope user");
            expect(text).toContain("--plugin-dir");
        }
    });

    test("both documents explain the problem, handoffs, command selection, authority, and safety", () => {
        for (const text of DOCUMENTS) {
            for (const marker of [
                "run.json",
                "/parax:plan",
                "/parax:autoplan",
                "/parax:plan-review",
                "/parax:plan-eng-review",
                "/parax:plan-design-review",
                "/parax:design-review",
                "/parax:review",
                "/parax:qa",
                "/parax:qa-only",
                "/parax:ship",
                "/parax:parax-upgrade",
            ]) {
                expect(text, marker).toContain(marker);
            }
        }
        expect(ENGLISH).toContain("A claim is not a handoff");
        expect(CHINESE).toContain("不靠模型复述一遍来证明完成");
    });

    test("both documents cover prerequisites and all three version-aware install modes", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("Bun 1.0+");
            expect(text).toContain("Git");
            expect(text).toContain("Node.js");
            expect(text).toContain("npm install --global parax-skills");
            expect(text).toContain("npm install --global parax-skills@latest");
            expect(text).toContain("npm install --global parax-skills@1.0.0");
            expect(text).toContain("npx --yes parax-skills@latest setup");
            expect(text).toContain("npx --yes parax-skills@1.0.0 setup");
            expect(text).toContain("./setup");
        }
    });

    test("both documents cover setup, standalone use, config, doctor, repair, upgrade, uninstall, and troubleshooting", () => {
        for (const text of DOCUMENTS) {
            for (const command of [
                "parax setup",
                "parax setup --host both",
                "parax config",
                "parax doctor",
                "parax setup --repair",
                "parax upgrade",
                "parax uninstall",
            ]) {
                expect(text, command).toContain(command);
            }
            expect(text).toContain(
                "/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:ship",
            );
            expect(text).toContain("question_tuning");
            expect(text).toContain("workspace_root");
            expect(text).toContain("E404");
        }
    });

    test("both documents cover locale, dependency, reset, and TTY boundaries", () => {
        for (const text of DOCUMENTS) {
            for (const marker of [
                "parax config reset <key>",
                "tui_language",
                "PARAX_LANG",
                "LC_ALL",
                "codex login",
                "Playwright Chromium",
                "Codegraph",
                "/codegraph init",
                "PARAX_UPGRADE_OK",
                "--force",
                "--default",
                "--custom",
                "--with",
                "setup.ps1",
                "https://chatgpt.com/codex/install.sh",
                "https://chatgpt.com/codex/install.ps1",
            ]) {
                expect(text, marker).toContain(marker);
            }
        }
        expect(ENGLISH).toContain("Browser automation");
        expect(ENGLISH).toContain("targets the current Git project root");
        expect(CHINESE).toContain("浏览器能力");
        expect(CHINESE).toContain("以当前 Git 项目根目录为目标");
        expect(ENGLISH).toContain("All nine keys");
        expect(ENGLISH).toContain("eight user-facing settings");
        expect(CHINESE).toContain("9 个配置");
        expect(CHINESE).toContain("8 个面向用户的配置");
    });

    test("known command pairs are distinguished instead of sharing vague descriptions", () => {
        expect(ENGLISH).toContain("/parax:ship` is a repository release workflow. It does not deploy");
        expect(ENGLISH).toContain("/parax:parax-upgrade` updates ParaX");
        expect(ENGLISH).toContain("/parax:design-review`, which audits a running page");
        expect(CHINESE).toContain("`/parax:ship` 管的是这个仓库的发布，不会替应用执行生产部署");
        expect(CHINESE).toContain("`/parax:parax-upgrade` 更新的是 ParaX");
        expect(CHINESE).toContain("`/parax:design-review` 看的是“页面已经做出来以后，实际表现怎么样”");
    });

    test("platform claims match the verified support boundary in both languages", () => {
        expect(ENGLISH).toMatch(/Linux[^\n]*supported and tested/);
        expect(ENGLISH).toMatch(/macOS[^\n]*best-effort/);
        expect(ENGLISH).toMatch(/WSL2[^\n]*not yet tested/);
        expect(ENGLISH).toMatch(/Native Windows[^\n]*experimental/);
        expect(CHINESE).toMatch(/Linux[^\n]*已支持并测试/);
        expect(CHINESE).toMatch(/macOS[^\n]*尽力支持/);
        expect(CHINESE).toMatch(/WSL2[^\n]*尚未测试/);
        expect(CHINESE).toMatch(/原生 Windows[^\n]*实验性/);
        for (const text of DOCUMENTS) {
            expect(text).not.toMatch(/Windows\s*\|\s*(?:fully supported|完全支持)/);
        }
    });

    test("both documents credit upstream work without claiming affiliation", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("https://github.com/garrytan/gstack");
            expect(text).toContain("https://github.com/obra/superpowers");
        }
        expect(ENGLISH).toContain("not affiliated");
        expect(ENGLISH).toContain("Directly ported");
        expect(ENGLISH).toContain("Adapted for ParaX");
        expect(CHINESE).toContain("没有隶属");
        expect(CHINESE).toContain("在机制层直接移植");
        expect(CHINESE).toContain("按 ParaX 的业务重新设计");
    });

    test("the unpublished registry state stays explicit until the first publication", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("E404");
            expect(text).toContain("2026-08-26");
        }
        expect(ENGLISH).toContain("not yet published");
        expect(CHINESE).toContain("还没有正式发布");
    });
});
