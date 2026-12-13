/**
 * @fileoverview 验证 Skill 发现页中的简介简短、可区分且符合行为边界
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

import {extractNameAndDescription} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 收集所有 Skill 模板简介
 * @returns 按 Skill 名称索引的简介
 */
function descriptions(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const directory of readdirSync(join(ROOT, "skills")).sort()) {
        const path = join(ROOT, "skills", directory, "SKILL.md.tmpl");
        if (!existsSync(path)) {
            continue;
        }
        const {name, description} = extractNameAndDescription(readFileSync(path, "utf8"));
        if (!name || !description) {
            throw new Error(`missing frontmatter description in ${path}`);
        }
        result[name] = description.replace(/\s+/g, " ").trim();
    }
    return result;
}

/**
 * 提取简介的首个句子
 * @param value 完整简介
 * @returns 首句
 */
function firstSentence(value: string): string {
    return /^[\s\S]*?[.!?](?:\s|$)/.exec(value)?.[0].trim() ?? value;
}

const DESCRIPTION = descriptions();

// 固定字面量仅防止已知的过期措辞重新出现
const RETIRED_LITERALS = [
    "Upgrade parax to the latest version via npm",
    "Always runs",
    "via:\"autoplan\"",
    "human decisions",
    "get it deployed",
    "built to WHILE",
] as const;

describe("Skill discovery descriptions", () => {
    test("all 29 descriptions are present, unique, and scan-sized", () => {
        const entries = Object.entries(DESCRIPTION);
        expect(entries).toHaveLength(29);
        expect(new Set(entries.map(([, value]) => value)).size).toBe(entries.length);
        for (const [name, value] of entries) {
            expect(value.length, `${name} description is too long for /skills`).toBeLessThanOrEqual(240);
            expect(firstSentence(value).length, `${name} opening sentence is too long`).toBeLessThanOrEqual(120);
        }
    });

    test("known stale and internal-facing wording does not return", () => {
        const corpus = Object.values(DESCRIPTION).join("\n");
        for (const literal of RETIRED_LITERALS) {
            expect(corpus).not.toContain(literal);
        }
    });

    test("planning entry, full review, and focused reviews are distinct", () => {
        expect(DESCRIPTION.plan).toContain("engineering requirement");
        expect(DESCRIPTION.autoplan).toContain("requirements, applicable design, BDD cases and engineering");
        expect(DESCRIPTION["plan-review"]).toContain("standalone workflow");
        expect(DESCRIPTION["plan-eng-review"]).toContain("focused engineering gate");
        expect(DESCRIPTION["plan-case-review"]).toContain("concrete BDD scenarios");
        expect(DESCRIPTION["plan-case-review"]).toContain("back to the same Plan");
    });

    test("planned design and running-page design are distinguished", () => {
        expect(DESCRIPTION["plan-design-review"]).toContain("before implementation");
        expect(DESCRIPTION["plan-design-review"]).toContain("running page with design-review");
        expect(DESCRIPTION["design-review"]).toContain("running page");
        expect(DESCRIPTION["design-review"]).toContain("plan-design-review instead");
    });

    test("Review, QA, QA-only, Ship, and Upgrade state different boundaries", () => {
        expect(DESCRIPTION.review).toContain("effective diff");
        expect(DESCRIPTION.qa).toContain("repair only authorized, reproduced failures");
        expect(DESCRIPTION["qa-only"]).toContain("reports the evidence");
        expect(DESCRIPTION["qa-only"]).toContain("Git state stay unchanged");
        expect(DESCRIPTION.ship).toContain("does not deploy the application");
        expect(DESCRIPTION.upgrade).toContain("recorded release or Git installation mode");
        expect(DESCRIPTION.upgrade).toContain("Upgrades ParaX while preserving its recorded");
    });

    test("the external reviewer supports all hosts and safety templates retain their Claude boundary", () => {
        expect(DESCRIPTION.codex).toContain("Available on Claude, Codex and AGY.");
        expect(DESCRIPTION.codex).not.toContain("Claude Code only");
        for (const name of ["careful", "freeze", "unfreeze"]) {
            expect(DESCRIPTION[name], name).toContain("Claude Code only");
        }
    });
});
