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
    description: string;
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
            expect(text).not.toContain("](notes/");
        }
    });

    test("both documents list every namespaced Skill exactly once in the full catalog", () => {
        const expected = metadataSkills();
        const english = bounded(ENGLISH, "<!-- skills:en:start -->", "<!-- skills:en:end -->");
        const chinese = bounded(CHINESE, "<!-- skills:zh:start -->", "<!-- skills:zh:end -->");
        expect(expected).toHaveLength(29);
        expect(tableSkills(english)).toEqual(expected);
        expect(tableSkills(chinese)).toEqual(expected);
    });

    test("host counts, discovery paths, and native Hook facts stay accurate", () => {
        for (const text of DOCUMENTS) {
            expect(text).toContain("parax@skills-dir");
            for (const fact of ["/parax:<name>", "$parax-<name>", "/parax-<name>", "/parax-plan", "/parax:codex", "$parax-codex", "/parax-codex",
                "~/.claude/skills/parax/", "~/.parax/runtimes/claude", "~/.gemini/config/plugins/parax/skills/parax-*", "~/.parax/runtimes/agy", "rules/AGENTS.md",
                "`hooks.json`", "`PreToolUse`", "`PostToolUse`", "`Stop`", "`SessionStart`", "~/.gemini/GEMINI.md"]) {
                expect(text).toContain(fact);
            }
            expect(text).not.toContain("parax@parax-local");
            expect(text).toContain("~/.parax/runtimes/codex/codex-skills/parax-*");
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
        expect(PACKAGE.description).toContain("Claude Code, Codex, and Antigravity");
        for (const host of ["Claude Code", "Codex", "Antigravity"]) {
            expect(ENGLISH).toContain(`${host} | 29 Skills`);
            expect(CHINESE).toContain(`${host} | 29 个 Skill`);
        }
        expect(ENGLISH).toContain("Setup leaves `~/.gemini/GEMINI.md` untouched");
        expect(CHINESE).toContain("Setup 不改写 `~/.gemini/GEMINI.md`");
    });

    test("both documents retain the supported installation and lifecycle commands", () => {
        for (const text of DOCUMENTS) {
            const base = "https://github.com/shuibiji/parax/releases/latest/download";
            expect(text).toMatch(/Windows.*Node\.js/);
            const lines = text.split("\n");
            for (const command of [
                `curl -fsSL ${base}/install.sh | sh`,
                `curl -fsSL ${base}/install.sh | sh -s -- --host claude --version 1.0.0`,
                `irm ${base}/install.ps1 | iex`,
                '$f = Join-Path $env:TEMP "parax-install.ps1"',
                `irm ${base}/install.ps1 -OutFile $f`,
                "& $f -TargetHost claude -Version 1.0.0",
                "git clone https://github.com/shuibiji/parax.git parax && cd parax && bun install --frozen-lockfile && bun setup.ts",
                "parax setup --host both",
                "parax setup --host agy",
                "parax setup --host all",
                "parax config set routing_declined false",
                "parax upgrade",
                "parax uninstall",
                "parax doctor",
                "parax setup --repair",
            ]) {
                expect(lines, command).toContain(command);
            }
            for (const fact of ["`Git`", "`Bun 1.3.8+`", "`bun setup.ts --host claude`", "`bun bin/parax.ts upgrade`", "`--host auto`", "`--host claude`", "`--host codex`", "`--host agy`", "`--host both`", "`--host all`", "`parax recovery --host codex status`", "`parax recovery --host codex cancel <session-id>`", "`parax uninstall --host agy`", "`--quiet`", "`parax upgrade --version <X.Y.Z>`", "`~/.parax/install`", "| `--keep-state` |", "| `--force` | "]) {
                expect(text).toContain(fact);
            }
            expect(text).not.toMatch(/npm (?:install|uninstall) --global parax-skills|npx --yes parax-skills|npm\/npx|^\.\/setup$|^\.\\setup\.ps1$/im);
            expect(text).not.toMatch(/--(?:default|custom|with)|Context\s+Mode|Custom\s+Setup|自定义安装/i);
            expect(text).not.toContain("E404");
            expect(text).not.toMatch(/20\d{2}-\d{2}-\d{2}/);
        }
    });

    test("automatic host detection fails explicitly when none of the three hosts is installed", () => {
        const en = ENGLISH.split("\n").find((line) => line.includes("`--host auto`"));
        const zh = CHINESE.split("\n").find((line) => line.includes("`--host auto`"));
        expect(en).toMatch(/default,? `--host auto`/i);
        expect(en).toMatch(/only for (?:locally installed hosts|hosts installed locally)/);
        expect(en).toContain("none of the three CLIs (`claude`, `codex`, `agy`) is found, installation exits with an error instead of defaulting to Claude Code");
        expect(zh).toContain("默认的 `--host auto`");
        expect(zh).toContain("只为本机已安装的宿主");
        expect(zh).toContain("`claude`、`codex`、`agy` 三个宿主命令都没找到，安装会报错退出，不会默认选择 Claude Code");
    });

    test("both documents identify the release installer for each supported platform", () => {
        for (const section of [
            bounded(ENGLISH, "## Platform support", "## Project"),
            bounded(CHINESE, "## 平台支持", "## 项目"),
        ]) {
            const rows = section.trim().split("\n").slice(2).map((line) =>
                line.split("|").slice(1, -1).map((cell) => cell.trim()),
            );
            expect(rows.sort()).toEqual([
                ["Linux", "`curl` + `sh` (`install.sh`)"],
                ["WSL2", "`curl` + `sh` (`install.sh`)"],
                ["Windows", "PowerShell (`install.ps1`)"],
                ["macOS", "`curl` + `sh` (`install.sh`)"],
            ]);
        }
    });
});
