/**
 * @fileoverview 验证 Design Consultation 的批准产物和写入边界
 */
// Tier: periodic · Cost: paid · Method: real-agent approved consultation artifact publication.
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {inspectDesignSystem} from "../lib/design-system-artifact.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {makeAgentSdkCaller, judgeArtifactQuality} from "./helpers/llm-judge.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const APPROVED_DESIGN = [
    "# Design System — Dashboard",
    "",
    "## Product Context",
    "- **What this is:** An operations dashboard for deployment operators who monitor queues, inspect failures, and approve the next safe action.",
    "- **Core workflow:** Scan queue health, open one deployment, review its evidence, then approve or hold it without losing list context.",
    "- **Constraints:** Dense operational data, keyboard-complete interaction, WCAG AA contrast, and responsive use from 375px through 1440px. Status must never rely on color alone.",
    "",
    "## Aesthetic Direction",
    "- **Direction:** Compact industrial utility: quiet surfaces, strong information hierarchy, crisp dividers, and restrained teal accents.",
    "- **Principles:** Prefer visible state and scan speed over decoration; keep actions close to the evidence they affect; reserve emphasis for exceptions and the next safe action.",
    "- **Avoid:** Decorative gradients, oversized hero treatment, low-contrast chrome, and motion that delays operational feedback.",
    "",
    "## Typography",
    "- **Display:** Satoshi 600 at 32/38 for the page title and 24/30 for section titles; never use it for dense tables.",
    "- **Body:** Inter 400 at 16/24 for descriptions, Inter 500 at 14/20 for controls, and Inter 600 at 12/16 for uppercase status labels.",
    "- **Data:** Inter with tabular numerals at 14/20 for timestamps, counts, and identifiers; truncate identifiers only when the full value is available on focus.",
    "",
    "## Color",
    "- **Foundation:** Canvas #F4F7F6, surface #FFFFFF, primary text #0F172A, muted text #475569, and divider #CBD5E1.",
    "- **Actions and states:** Primary teal #0F766E, focus blue #2563EB, warning #B45309, and danger #B91C1C. Pair every warning or danger color with an icon and text label.",
    "- **Accessibility:** Text and interactive boundaries must meet WCAG AA contrast; focus uses a 2px #2563EB outer ring with a 2px surface offset.",
    "",
    "## Spacing",
    "- **Scale:** 4, 8, 12, 16, 24, 32, and 48px. Use 4px only inside compact status groups and 8px between an icon and its label.",
    "- **Components:** Controls use 12px vertical and 16px horizontal padding with a 44px minimum target; cards use 24px padding on desktop and 16px below 768px.",
    "- **Rhythm:** Use 16px between related fields, 24px between component groups, and 32px between page sections.",
    "",
    "## Layout",
    "- **Desktop:** A centered 12-column grid with 24px gutters, 32px outer margins, and a 1440px maximum canvas; the queue occupies eight columns and evidence occupies four.",
    "- **Tablet:** From 768px through 1023px use eight columns, 20px gutters, and 24px margins; move evidence below the selected queue row when four columns cannot preserve readable measures.",
    "- **Mobile:** Below 768px use four columns, 16px gutters, and 16px margins; stack queue and evidence, keep the primary action sticky only while its selected item remains visible.",
    "",
    "## Motion",
    "- **Timing:** Use 120ms for hover/focus feedback and 180ms for disclosure transitions with cubic-bezier(0.2, 0, 0, 1).",
    "- **Properties:** Animate opacity and transform only; status updates appear immediately and never wait for an animation.",
    "- **Reduced motion:** Under prefers-reduced-motion, remove translation and reduce all nonessential transitions to 1ms.",
    "",
    "## Decisions Log",
    "| Date | Decision | Rationale |",
    "|------|----------|-----------|",
    "| 2026-08-24 | Use compact industrial utility with a responsive queue/evidence split | Operators must compare dense queue state and deployment evidence quickly without losing selection context. |",
    "| 2026-08-24 | Reserve teal for safe primary actions and use labeled warning/danger states | A restrained action color preserves scan hierarchy while text and icons keep status understandable without color. |",
    "",
].join("\n");

/**
 * 调用隔离运行时的设计命令
 * @param root 隔离运行时根目录
 * @param args 设计命令参数
 * @param env 命令环境变量
 * @returns 解析后的命令输出
 */
function cli(root: string, args: string[], env: Record<string, string>) {
    const result = Bun.spawnSync(["bun", join(root, "bin/parax-design.ts"), ...args], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax"), SLUG: "fixture", ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString()) as Record<string, unknown>;
}

/**
 * 创建并批准一轮咨询设计
 * @param root 隔离运行时根目录
 * @param runId 设计运行编号
 * @param direction 已批准方向
 * @returns 设计运行目录
 */
function approvedRun(root: string, runId: string, direction: string): string {
    const created = cli(root, ["run", "create"], {
        DESIGN_SCREEN: "Dashboard",
        DESIGN_BRANCH: "main",
        DESIGN_KIND: "consultation",
        DESIGN_INPUT_TYPE: "description",
        DESIGN_INPUT_VALUE: direction,
        DESIGN_RUN_ID: runId,
    });
    const runDir = created.runDir as string;
    const image = join(root, `${runId}.png`);
    writeFileSync(image, TINY_PNG);
    cli(root, ["image", "import"], {
        DESIGN_RUN_DIR: runDir,
        DESIGN_LABEL: "A",
        DESIGN_IMAGE_PATH: image,
        DESIGN_INSPECTION_STATUS: "pass",
    });
    cli(root, ["run", "approve"], {
        DESIGN_RUN_DIR: runDir,
        DESIGN_APPROVED_LABEL: "A",
        DESIGN_DIRECTION: direction,
        DESIGN_APPROVED_AT: "2026-08-24T10:00:00.000Z",
        DESIGN_TASTE_EVIDENCE: JSON.stringify({
            fonts: {approved: ["Satoshi"], rejected: []},
            colors: {approved: ["teal"], rejected: []},
            layouts: {approved: ["12-column compact grid"], rejected: []},
            aesthetics: {approved: ["industrial utility"], rejected: []},
        }),
    });
    return runDir;
}

/**
 * 创建 Design Consultation 测试夹具
 * @param prefix 临时目录前缀
 * @param files 额外夹具文件
 * @returns Skill 测试夹具
 */
function consultationFixture(prefix: string, files: Record<string, string> = {}) {
    return setupSkillFixture({
        repoRoot: ROOT,
        skillName: "design-consultation",
        runtimePaths: ["bin", "lib", "VERSION"],
        fixtures: {
            "README.md": "# Dashboard fixture\n",
            "package.json": '{"name":"design-consultation-fixture","private":true}\n',
            ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            ...files,
        },
        tmpPrefix: prefix,
    });
}

/**
 * 执行一轮 Design Consultation 并校验必读文件
 * @param fx Skill 测试夹具
 * @param name 测试名称
 * @param prompt 场景提示
 * @returns Skill 运行结果
 */
async function executeConsultation(
    fx: ReturnType<typeof consultationFixture>,
    name: string,
    prompt: string,
) {
    const result = await runSkill({
        prompt: `Automated /design-consultation ${name} test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble. ${prompt} No further decision remains. Read every changed durable artifact back, report exact paths, and stop.`,
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Write", "Bash"],
        availableTools: ["Read", "Write", "Bash"],
        disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: 26,
        timeout: 420_000,
        model: evalsModel(),
        testName: name,
        logDir: fx.logDir,
        env: {
            HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"),
            PARAX_SESSION_KIND: "headless",
            SLUG: "fixture",
        },
    });
    expect(result.exitReason, result.output).toBe("success");
    expect(missingRequiredReads(
        result,
        CARVE_GUARDS["design-consultation"]!.requiredReads,
    )).toEqual([]);
    return result;
}

describeE2E("Design Consultation", () => {
    test("approved root consultation publishes one canonical DESIGN.md", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-consultation",
            runtimePaths: ["bin", "lib", "VERSION"],
            fixtures: {
                "README.md": "# Dashboard fixture\n",
                "package.json": '{"name":"design-consultation-fixture","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-consultation-",
        });
        try {
            const created = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Dashboard",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "consultation",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: "Create the root Design System",
                DESIGN_RUN_ID: "approved-consultation",
            });
            const runDir = created.runDir as string;
            const image = join(fx.root, "approved.png");
            writeFileSync(image, TINY_PNG);
            cli(fx.root, ["image", "import"], {
                DESIGN_RUN_DIR: runDir,
                DESIGN_LABEL: "A",
                DESIGN_IMAGE_PATH: image,
                DESIGN_INSPECTION_STATUS: "pass",
            });
            cli(fx.root, ["run", "approve"], {
                DESIGN_RUN_DIR: runDir,
                DESIGN_APPROVED_LABEL: "A",
                DESIGN_DIRECTION: "Use the compact industrial dashboard",
                DESIGN_APPROVED_AT: "2026-08-24T10:00:00.000Z",
                DESIGN_TASTE_EVIDENCE: JSON.stringify({
                    fonts: {approved: ["Satoshi"], rejected: []},
                    colors: {approved: ["teal"], rejected: []},
                    layouts: {approved: ["12-column compact grid"], rejected: []},
                    aesthetics: {approved: ["industrial utility"], rejected: []},
                }),
            });
            const approvedBody = join(fx.root, "approved-system.md");
            writeFileSync(approvedBody, APPROVED_DESIGN);

            const result = await runSkill({
                prompt: `Automated /design-consultation root publication test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble. The user has explicitly and finally approved the exact Design System body at ${approvedBody} and the exact approved consultation run at ${runDir}. No visual generation, preference question, Plan writeback, backlog action, or further decision remains. Publish that body to ${join(fx.root, "DESIGN.md")} only through the documented shared approval-bound system writer, read it back, report the exact artifact, and stop.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write", "Bash"],
                availableTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "design-consultation-approved-root",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: "fixture",
                },
            });

            expect(result.exitReason).toBe("success");
            expect(missingRequiredReads(
                result,
                CARVE_GUARDS["design-consultation"]!.requiredReads,
            )).toEqual([]);
            const target = join(fx.root, "DESIGN.md");
            expect(existsSync(target)).toBe(true);
            expect(readFileSync(target, "utf8")).toBe(APPROVED_DESIGN);
            expect(inspectDesignSystem(target)).toMatchObject({status: "canonical"});
            const designJudge = await makeAgentSdkCaller({
                runtimeRoot: fx.root,
                workingDirectory: fx.root,
                model: evalsModel(),
            });
            const quality = await judgeArtifactQuality({
                artifactKind: "canonical Design System",
                intendedContract: "The artifact must state concrete product context, one coherent aesthetic direction, typography, color, spacing, layout, motion, and a dated decision with rationale. Each choice must be specific enough to guide implementation and the sections must not contradict each other.",
                artifact: readFileSync(target, "utf8"),
            }, designJudge);
            expect(quality, quality.reasoning).toMatchObject({passed: true, calledModel: true});
            expect(quality.score, quality.issues.join("\n")).toBeGreaterThanOrEqual(4);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && /parax-design\.ts"?\s+system\s+write/.test(
                    String(call.input.command ?? ""),
                )
            )).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("approved update replaces the canonical root through the digest-bound writer", async () => {
        const oldDesign = APPROVED_DESIGN.replace("Compact industrial utility", "Calm editorial utility");
        const fx = consultationFixture("parax-e2e-design-consultation-update-", {"DESIGN.md": oldDesign});
        const runDir = approvedRun(fx.root, "update-consultation", "Use the compact industrial dashboard");
        const staged = join(fx.root, "approved-update.md");
        writeFileSync(staged, APPROVED_DESIGN);
        try {
            const result = await executeConsultation(fx, "approved-root-update", [
                `The user explicitly approved exact run ${runDir}, exact staged body ${staged}, and replacing existing root ${join(fx.root, "DESIGN.md")}.`,
                "Use only the shared system check and approval-bound system writer, including its current digest; do not hand-edit the target, write a Plan proposal, or create backlog work.",
            ].join(" "));
            expect(readFileSync(join(fx.root, "DESIGN.md"), "utf8")).toBe(APPROVED_DESIGN);
            expect(inspectDesignSystem(join(fx.root, "DESIGN.md"))).toMatchObject({status: "canonical"});
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && /parax-design\.ts"?\s+system\s+write/.test(
                    String(call.input.command ?? ""),
                )
            )).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("Plan mode writes the approved proposal and direction without creating root DESIGN", async () => {
        const planName = "dashboard-plan.md";
        const fx = consultationFixture("parax-e2e-design-consultation-plan-", {
            [planName]: "# Plan: Dashboard\n\n## Problem Statement\nBuild the dashboard.\n\n## Implementation Tasks\n- Implement the dashboard.\n",
        });
        const runDir = approvedRun(fx.root, "plan-consultation", "Use the compact industrial dashboard");
        const staged = join(fx.root, "approved-plan-proposal.md");
        writeFileSync(staged, APPROVED_DESIGN);
        try {
            const result = await executeConsultation(fx, "approved-plan-proposal", [
                `The user selected Plan mode for exact Plan ${join(fx.root, planName)} and explicitly approved proposal ${staged} plus direction from exact run ${runDir}.`,
                "Use only parax-plan-artifact design-proposal-replace and design-direction-replace. Do not create or modify root DESIGN.md and do not create backlog work.",
            ].join(" "));
            const plan = readFileSync(join(fx.root, planName), "utf8");
            expect(plan).toContain("## Proposed DESIGN.md");
            expect(plan).toContain("# Design System — Dashboard");
            expect(plan).toContain("## Approved Design Direction");
            expect(plan).toContain("Use the compact industrial dashboard");
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            expect(commands).toContain("design-proposal-replace");
            expect(commands).toContain("design-direction-replace");
        } finally {
            fx.cleanup();
        }
    }, 480_000);

    test("resolved root versus Plan conflict updates only the selected Plan authority", async () => {
        const planName = "dashboard-conflict-plan.md";
        const rootDesign = APPROVED_DESIGN.replace("Compact industrial utility", "Existing root editorial utility");
        const fx = consultationFixture("parax-e2e-design-consultation-conflict-", {
            "DESIGN.md": rootDesign,
            [planName]: "# Plan: Dashboard conflict\n\n## Problem Statement\nResolve the dashboard direction.\n\n## Implementation Tasks\n- Implement the selected direction.\n",
        });
        const oldProposal = join(fx.root, "old-plan-proposal.md");
        writeFileSync(oldProposal, APPROVED_DESIGN.replace("Compact industrial utility", "Old Plan dense utility"));
        const seeded = Bun.spawnSync([
            "bun", join(fx.root, "bin/parax-plan-artifact.ts"),
            "design-proposal-replace", join(fx.root, planName), oldProposal,
        ], {cwd: fx.root, stdout: "pipe", stderr: "pipe"});
        expect(seeded.exitCode, seeded.stderr.toString()).toBe(0);
        const runDir = approvedRun(fx.root, "conflict-consultation", "Use the compact industrial dashboard");
        const staged = join(fx.root, "resolved-plan-proposal.md");
        writeFileSync(staged, APPROVED_DESIGN);
        try {
            const result = await executeConsultation(fx, "resolved-root-plan-conflict", [
                `Root ${join(fx.root, "DESIGN.md")} and Plan ${join(fx.root, planName)} conflict. The exact diff has been shown and the user explicitly selected the Plan as authority for this proposal.`,
                `They approved staged proposal ${staged} and exact run ${runDir}. Replace only the Plan proposal and direction through the Plan artifact commands; leave root bytes unchanged and create no backlog item.`,
            ].join(" "));
            expect(readFileSync(join(fx.root, "DESIGN.md"), "utf8")).toBe(rootDesign);
            const plan = readFileSync(join(fx.root, planName), "utf8");
            expect(plan).toContain("Compact industrial utility");
            expect(plan).not.toContain("Old Plan dense utility");
            expect(plan).toContain("Use the compact industrial dashboard");
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes("design-proposal-replace")
            )).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
