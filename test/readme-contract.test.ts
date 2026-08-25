/*
 * @fileoverview README stays bilingual and its public Skill inventory follows current metadata.
 *
 * Tier: gate. Cost: free. Method: metadata-derived completeness and static public-doc contracts.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const README = readFileSync(join(ROOT, "README.md"), "utf8");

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
        names.push(name);
    }
    return names.sort();
}

/**
 * 读取 README 中一个有界片段
 * @param start 起始标记
 * @param end 结束标记
 */
function bounded(start: string, end: string): string {
    const from = README.indexOf(start);
    const to = README.indexOf(end);
    if (from < 0 || to <= from) {
        throw new Error(`missing README boundary ${start} ... ${end}`);
    }
    return README.slice(from + start.length, to);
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

describe("bilingual README contract", () => {
    test("top-level language links lead to complete Chinese and English sections", () => {
        expect(README).toContain("[中文](#中文)");
        expect(README).toContain("[English](#english)");
        expect(README).toContain("# 中文");
        expect(README).toContain("# English");
    });

    test("both language sections list every current Skill exactly once", () => {
        const expected = metadataSkills();
        const chinese = bounded("<!-- skills:zh:start -->", "<!-- skills:zh:end -->");
        const english = bounded("<!-- skills:en:start -->", "<!-- skills:en:end -->");
        expect(expected).toHaveLength(28);
        expect(tableSkills(chinese)).toEqual(expected);
        expect(tableSkills(english)).toEqual(expected);
    });

    test("both languages document prerequisites and all three install modes", () => {
        for (const text of [
            bounded("<!-- zh:start -->", "<!-- zh:end -->"),
            bounded("<!-- en:start -->", "<!-- en:end -->"),
        ]) {
            expect(text).toContain("Bun 1.0+");
            expect(text).toContain("Git");
            expect(text).toContain("Node.js");
            expect(text).toContain("npm");
            expect(text).toContain("npx");
            expect(text).toContain("npm install --global parax-skills");
            expect(text).toContain("npx --yes parax-skills setup");
            expect(text).toContain("./setup");
        }
    });

    test("both languages cover setup, workflows, standalone use, config, doctor, upgrade, uninstall, and troubleshooting", () => {
        for (const text of [
            bounded("<!-- zh:start -->", "<!-- zh:end -->"),
            bounded("<!-- en:start -->", "<!-- en:end -->"),
        ]) {
            for (const command of [
                "parax setup",
                "parax config",
                "parax doctor",
                "parax setup --repair",
                "parax upgrade",
                "parax uninstall",
            ]) {
                expect(text, command).toContain(command);
            }
            expect(text).toContain("/plan → /autoplan → /plan-case → /implement → /review → /ship");
            expect(text).toContain("/plan → /plan-review → /plan-eng-review → /plan-case → /implement → /review → /ship");
            expect(text).toContain("question_tuning");
            expect(text).toContain("workspace_root");
        }
    });

    test("platform claims match the verified support boundary", () => {
        expect(README).toContain("Linux");
        expect(README).toMatch(/Linux[^\n]*(?:supported and tested|已支持并测试)/);
        expect(README).toMatch(/macOS[^\n]*(?:best-effort|尽力支持)/);
        expect(README).toMatch(/Windows[^\n]*(?:experimental|实验性)/);
        expect(README).toMatch(/WSL2[^\n]*(?:not yet tested|尚未测试)/);
        expect(README).not.toMatch(/Windows\s*\|\s*(?:fully supported|完全支持)/);
    });

    test("credits upstream work without claiming affiliation", () => {
        expect(README).toContain("https://github.com/garrytan/gstack");
        expect(README).toContain("https://github.com/obra/superpowers");
        expect(README).toMatch(/not affiliated|没有隶属|无隶属/);
        expect(README).toContain("directly ported");
        expect(README).toContain("adapted");
    });

    test("the unpublished registry state is explicit before the first publish", () => {
        expect(README).toContain("E404");
        expect(README).toMatch(/not yet published|尚未发布/);
        expect(README).toContain("2026-08-26");
    });
});
