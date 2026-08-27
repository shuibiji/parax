/**
 * @fileoverview 审计交互 Skill 是否由真实 Agent SDK 提问测试覆盖
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

// 带提问格式章节的 Skill 视为交互 Skill
const FORMAT_SECTION = /##\s*AskUserQuestion Format/i;

/**
 * 发现所有交互 Skill
 * @returns 按名称排序的 Skill
 */
function interactiveSkills(): string[] {
    const directory = join(ROOT, "skills");
    return readdirSync(directory)
        .filter((name) => statSync(join(directory, name)).isDirectory())
        .filter((name) => existsSync(join(directory, name, "SKILL.md")))
        .filter((name) => FORMAT_SECTION.test(
            readFileSync(join(directory, name, "SKILL.md"), "utf8"),
        ))
        .sort();
}

// 已知交互 Skill 防止格式章节被静默删除
const EXPECTED_INTERACTIVE: readonly string[] = [
    "autoplan",
    "codegraph",
    "codex",
    "implement",
    "plan",
    "plan-case",
    "plan-eng-review",
    "plan-review",
    "plan-tune",
    "review",
    "ship",
];

/**
 * 发现真实驱动提问工具的测试文件
 * @returns Skill 到测试文件的映射
 */
function coverageBySkill(): Map<string, string[]> {
    const directory = join(ROOT, "test");
    const output = new Map<string, string[]>();
    for (const file of readdirSync(directory)) {
        if (!file.endsWith(".test.ts") || file === "auq-harness-audit.test.ts") {
            continue;
        }
        const source = readFileSync(join(directory, file), "utf8");
        if (!drivesAuqTool(source)) {
            continue;
        }
        for (const skill of skillsDrivenBy(source)) {
            const files = output.get(skill) ?? [];
            files.push(file);
            output.set(skill, files);
        }
    }
    return output;
}

/**
 * 提取测试文件直接或表驱动选择的 Skill
 * @param source 测试源码
 * @returns Skill 名称
 */
function skillsDrivenBy(source: string): string[] {
    const found = new Set<string>();
    for (const match of source.matchAll(/skillName:\s*"([a-z0-9-]+)"/g)) {
        found.add(match[1]!);
    }
    if (/skillName:\s*[A-Za-z_$][\w$]*\s*[,}]/.test(source)) {
        for (const array of source.matchAll(
            /const\s+[A-Z][A-Z0-9_]*\s*:[^=]*=\s*\[([^\]]*)\]/g,
        )) {
            for (const literal of array[1]!.matchAll(/"([a-z0-9-]+)"/g)) {
                found.add(literal[1]!);
            }
        }
    }
    return [...found];
}

/**
 * 判断测试是否通过 Agent SDK 传入 canUseTool
 * @param source 测试源码
 * @returns 是否真实拦截提问工具
 */
function drivesAuqTool(source: string): boolean {
    const importsRunner = /from\s+"\.\/helpers\/agent-sdk-runner\.ts"/.test(source);
    const passesCallback = /(^|[\s{,])canUseTool\s*:/m.test(source);
    return importsRunner && passesCallback;
}

describe("interactive Skill question coverage", () => {
    test("discovers at least the known interactive Skills", () => {
        const found = interactiveSkills();
        const missing = EXPECTED_INTERACTIVE.filter((skill) => !found.includes(skill));
        expect(
            missing,
            `These Skills lost their AskUserQuestion Format section: ${missing.join(", ")}`,
        ).toEqual([]);
        expect(found.length).toBeGreaterThanOrEqual(EXPECTED_INTERACTIVE.length);
    });

    test("gives every interactive Skill a real canUseTool question test", () => {
        const interactive = interactiveSkills();
        expect(interactive.length, "No interactive Skills were discovered").toBeGreaterThan(0);

        const covered = coverageBySkill();
        const uncovered = interactive.filter((skill) => !covered.has(skill));

        expect(
            uncovered,
            `These interactive Skills have no canUseTool question test:\n` +
            uncovered.map((skill) => `  - ${skill}`).join("\n") +
            `\nCovered: ${[...covered.keys()].sort().join(", ") || "none"}`,
        ).toEqual([]);
    });
});
