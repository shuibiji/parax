/**
 * @fileoverview 验证必读分段的转录判定和付费用例登记接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {
    missingFocusedRequiredReads,
    missingRequiredReads,
} from "./helpers/transcript-analysis.ts";
import type {ToolCallLike} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取去除导入语句后的测试源码
 * @param file 仓库内相对路径
 * @returns 测试主体源码
 */
function bodyOf(file: string): string {
    return readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .filter((line) =>
            !/^\s*(import\b|\s*from\s")/.test(line) &&
            !/^\s*[A-Za-z{},*\s]+\}\s*$/.test(line)
        )
        .join("\n");
}

/**
 * 创建一条分段 Read 调用记录
 * @param path 读取路径
 * @param status 调用结果
 * @returns 工具调用记录
 */
function readCall(path: string, status: "success" | "error" = "success"): ToolCallLike {
    return {tool: "Read", input: {file_path: path}, resultStatus: status};
}

const SECTION_DIR = "/tmp/fx-abc123/skills/ship/sections";

describe("missing required Read detection", () => {
    test("reports no missing reads when every section succeeded", () => {
        const transcript = {
            toolCalls: [
                readCall(`${SECTION_DIR}/tests.md`),
                readCall(`${SECTION_DIR}/test-coverage.md`),
            ],
        };
        expect(missingRequiredReads(transcript, ["tests.md", "test-coverage.md"]))
            .toEqual([]);
    });

    test("reports exactly one omitted section", () => {
        const transcript = {toolCalls: [readCall(`${SECTION_DIR}/tests.md`)]};
        expect(missingRequiredReads(transcript, ["tests.md", "test-coverage.md"]))
            .toEqual(["test-coverage.md"]);
    });

    test("reports every section when none were read", () => {
        expect(missingRequiredReads({toolCalls: []}, ["tests.md", "test-coverage.md"]))
            .toEqual(["tests.md", "test-coverage.md"]);
    });

    test("does not count a failed Read as completed", () => {
        const transcript = {
            toolCalls: [readCall(`${SECTION_DIR}/tests.md`, "error")],
        };
        expect(missingRequiredReads(transcript, ["tests.md"]))
            .toEqual(["tests.md"]);
    });

    test("does not count a same-named file outside sections", () => {
        const transcript = {
            toolCalls: [readCall("/tmp/fx-abc123/skills/ship/tests.md")],
        };
        expect(missingRequiredReads(transcript, ["tests.md"]))
            .toEqual(["tests.md"]);
    });

    test("ignores additional successful section reads", () => {
        const transcript = {toolCalls: [
            readCall(`${SECTION_DIR}/changelog.md`),
            readCall(`${SECTION_DIR}/tests.md`),
            readCall(`${SECTION_DIR}/pr-body.md`),
        ]};
        expect(missingRequiredReads(transcript, ["tests.md"])).toEqual([]);
    });
});

// 聚焦读取测试使用的生产分段
const FOCUSED_PATH = "/tmp/fx-abc123/skills/qa/SKILL.md";
const FOCUSED_SOURCE = {
    path: "skills/qa/sections/intake.md",
    body: "## Exact intake and run identity\n",
};


describe("focused required Read detection", () => {
    test("accepts an exact source excerpt after the focused file is read", () => {
        const transcript = {toolCalls: [readCall(FOCUSED_PATH)]};
        const body = `<!-- Source excerpt: ${FOCUSED_SOURCE.path} -->\n${FOCUSED_SOURCE.body}`;
        expect(missingFocusedRequiredReads(
            transcript,
            FOCUSED_PATH,
            body,
            [FOCUSED_SOURCE],
        )).toEqual([]);
    });

    test("rejects an inlined excerpt when the focused Read failed", () => {
        const transcript = {toolCalls: [readCall(FOCUSED_PATH, "error")]};
        const body = `<!-- Source excerpt: ${FOCUSED_SOURCE.path} -->\n${FOCUSED_SOURCE.body}`;
        expect(missingFocusedRequiredReads(
            transcript,
            FOCUSED_PATH,
            body,
            [FOCUSED_SOURCE],
        )).toEqual(["intake.md"]);
    });

    test("rejects changed or mislabeled source excerpts", () => {
        const transcript = {toolCalls: [readCall(FOCUSED_PATH)]};
        for (const body of [
            `<!-- Source excerpt: ${FOCUSED_SOURCE.path} -->\nchanged\n`,
            `<!-- Source excerpt: skills/other/sections/intake.md -->\n${FOCUSED_SOURCE.body}`,
        ]) {
            expect(missingFocusedRequiredReads(
                transcript,
                FOCUSED_PATH,
                body,
                [FOCUSED_SOURCE],
            )).toEqual(["intake.md"]);
        }
    });
});

describe("required Read registry wiring", () => {
    // 每个分段 Skill 对应一个验证真实转录的付费用例
    const VERIFIED_BY: Readonly<Record<string, string>> = {
        "design-consultation": "test/skill-e2e-design-consultation.test.ts",
        "design-shotgun": "test/skill-e2e-design-shotgun.test.ts",
        "design-html": "test/skill-e2e-design-html.test.ts",
        "design-review": "test/skill-e2e-design-review.test.ts",
        plan: "test/skill-e2e-plan-review-interruption-recovery.test.ts",
        codex: "test/skill-e2e-codex-recovery.test.ts",
        "plan-case-review": "test/skill-e2e-main-workflows.test.ts",
        review: "test/skill-e2e-main-workflows.test.ts",
        "plan-review": "test/skill-e2e-main-workflows.test.ts",
        "plan-design-review": "test/skill-e2e-plan-design-review.test.ts",
        "plan-eng-review": "test/skill-e2e-main-workflows.test.ts",
        qa: "test/skill-e2e-qa.test.ts",
        "qa-only": "test/skill-e2e-qa.test.ts",
        ship: "test/skill-e2e-ship-section-loading.test.ts",
    };

    test("assigns a verifier to every Skill with required reads", () => {
        const unassigned = Object.keys(CARVE_GUARDS).filter((skill) => !VERIFIED_BY[skill]);
        expect(
            unassigned,
            `Skills with requiredReads lack a verifier: ${unassigned.join(", ")}`,
        ).toEqual([]);
    });

    test("keeps external tests aligned with verifier ownership", () => {
        const conflicts: string[] = [];
        for (const [skill, guard] of Object.entries(CARVE_GUARDS)) {
            if (
                guard.behavioral === "external" &&
                guard.externalTest &&
                guard.externalTest !== VERIFIED_BY[skill]
            ) {
                conflicts.push(
                    `${skill}: registry=${guard.externalTest}, verifier=${VERIFIED_BY[skill]}`,
                );
            }
        }
        expect(conflicts).toEqual([]);
    });

    test("requires paid tests to verify successful reads of the registered sections", () => {
        for (const [skill, file] of Object.entries(VERIFIED_BY)) {
            const body = bodyOf(file);
            if (skill === "plan") {
                expect(body, file).toContain('join(fx.root, "skills", file)');
                for (const section of CARVE_GUARDS[skill]!.requiredReads) {
                    expect(body, file).toContain(`"${skill}/sections/${section}"`);
                }
            } else if (skill === "plan-design-review") {
                for (const section of CARVE_GUARDS[skill]!.requiredReads) {
                    expect(body, file).toContain(`skills/${skill}/sections/${section}`);
                }
            } else {
                expect(body, file).toMatch(/CARVE_GUARDS\[/);
                expect(body, file).toMatch(/(?:missingRequiredReads|missingFocusedRequiredReads)\(/);
            }
        }
    });
});
