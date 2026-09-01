/**
 * @fileoverview 验证 Design Shotgun 的批准、Taste 和真实图像生成流程
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";

import {readDesignApproval, readDesignSession} from "../lib/design-artifact.ts";
import {readDesignTasteProfile} from "../lib/design-taste.ts";
import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const REAL_CODEX_AUTH = join(homedir(), ".codex", "auth.json");
const describeImagegen = evalsEnabled("periodic") && process.env.PARAX_EVALS_CODEX === "1" &&
    existsSync(REAL_CODEX_AUTH) ? describe : describe.skip;
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);

/**
 * 执行 Design CLI 并解析 JSON 结果
 * @param root 夹具根目录
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns CLI JSON 结果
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

describeE2E("Design Shotgun", () => {
    test("exact standalone Shotgun run records approved direction and Taste", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-shotgun",
            runtimePaths: ["bin", "lib", "VERSION"],
            fixtures: {
                "README.md": "# Shotgun fixture\n",
                "package.json": '{"name":"design-shotgun-fixture","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-shotgun-",
        });
        try {
            const created = cli(fx.root, ["run", "create"], {
                DESIGN_SCREEN: "Dashboard",
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "shotgun",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: "Explore a compact operations dashboard",
                DESIGN_RUN_ID: "approved-shotgun",
            });
            const runDir = created.runDir as string;
            for (const label of ["A", "B"] as const) {
                const image = join(fx.root, `${label}.png`);
                writeFileSync(image, TINY_PNG);
                cli(fx.root, ["image", "import"], {
                    DESIGN_RUN_DIR: runDir,
                    DESIGN_LABEL: label,
                    DESIGN_IMAGE_PATH: image,
                    DESIGN_INSPECTION_STATUS: "pass",
                });
            }
            const beforeReadme = readFileSync(join(fx.root, "README.md"), "utf8");

            const result = await runSkill({
                prompt: `Automated /design-shotgun approval test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble. The exact standalone input and inspected variants already exist in ${runDir}. The user explicitly submitted final feedback choosing A with direction "Use A's compact grid", approved fonts Satoshi, approved colors teal, approved layout compact grid, and approved aesthetic industrial utility. No regeneration, remix, spend, Plan writeback, backlog action, application edit, or further decision remains. Execute the documented shared approval command with complete four-dimension Taste evidence, read the Taste view back through the CLI, report the exact approved run and direction, and stop.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24,
                timeout: 420_000,
                model: evalsModel(),
                testName: "design-shotgun-exact-approval",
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
                CARVE_GUARDS["design-shotgun"]!.requiredReads,
            )).toEqual([]);
            const artifact = readDesignApproval(runDir);
            expect(artifact).toMatchObject({
                runId: "approved-shotgun",
                direction: "Use A's compact grid",
            });
            expect(readDesignTasteProfile(join(fx.root, ".parax"), "fixture")).toMatchObject({
                history: [expect.objectContaining({sourceRunId: "approved-shotgun", sourceKind: "shotgun"})],
            });
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(beforeReadme);
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes("parax-design.ts run approve")
            )).toBe(true);
            expect(result.toolCalls.some((call) =>
                call.tool === "Bash" && String(call.input.command ?? "").includes("parax-design.ts taste show")
            )).toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});

describeImagegen("Design Shotgun real image generation", () => {
    test("real imagegen variants flow through inspection, submitted board feedback, approval, Taste, and Plan writeback", async () => {
        const planName = "dashboard-shotgun-plan.md";
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "design-shotgun",
            runtimePaths: ["bin", "lib", "VERSION"],
            fixtures: {
                [planName]: "# Plan\n\n## Problem Statement\nChoose the dashboard direction.\n\n## Implementation Tasks\n- [ ] **T1 (P1)** — dashboard — Implement the approved dashboard\n  - Surfaced by: design — the dashboard needs an approved direction\n  - Files: src/dashboard.js\n  - Verify: bun test\n",
                "README.md": "# Real Shotgun fixture\n",
                "package.json": '{"name":"design-shotgun-real","private":true}\n',
                ".parax/config.json": '{"question_tuning":"false","update_check":"false"}\n',
            },
            tmpPrefix: "parax-e2e-design-shotgun-real-",
        });
        const codexHome = join(fx.root, ".codex");
        mkdirSync(codexHome, {recursive: true});
        symlinkSync(REAL_CODEX_AUTH, join(codexHome, "auth.json"));
        const realConfig = join(homedir(), ".codex", "config.toml");
        if (existsSync(realConfig)) {
            symlinkSync(realConfig, join(codexHome, "config.toml"));
        }
        const authMtime = statSync(REAL_CODEX_AUTH).mtimeMs;
        const publishResult = join(fx.root, "published-board.json");
        try {
            const generated = await runSkill({
                prompt: [
                    `Automated /design-shotgun real-imagegen test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble.`,
                    "The user approved exact standalone input 'compact operations dashboard', two materially different directions, and the paid spend for two sequential image generations.",
                    "Direction A: compact industrial utility with a dense 12-column operations grid, teal status accents, and direct queue actions.",
                    "Direction B: calm editorial operations layout with generous spacing, navy and amber accents, and incident narrative first.",
                    "Create exact shotgun run ID real-shotgun. For A and B, write the complete brief to a file and invoke the documented parax-codex.ts imagegen command on stdin.",
                    "Import only each unique returned PARAX_IMAGE_SAVED path, inspect each image with the current host, and record pass or concrete failure without fabricating inspection.",
                    `Render and publish the comparison board through parax-design. Preserve the exact successful board publish JSON at ${publishResult} while still reporting it.`,
                    "Stop after board publication. Do not approve a variant, write Taste or Plan artifacts, edit application files, or create backlog work before submitted feedback exists.",
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write", "Bash"],
                availableTools: ["Read", "Write", "Bash"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 64,
                timeout: 1_200_000,
                model: evalsModel(),
                testName: "design-shotgun-real-imagegen-board",
                logDir: fx.logDir,
                extraAllow: ["CODEX_HOME"],
                env: {
                    HOME: fx.root,
                    CODEX_HOME: codexHome,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: "fixture",
                },
            });
            expect(generated.exitReason, generated.output).toBe("success");
            expect(missingRequiredReads(
                generated,
                CARVE_GUARDS["design-shotgun"]!.requiredReads,
            )).toEqual([]);
            const listed = cli(fx.root, ["run", "list"], {}) as {
                runs: Array<{runDir: string; session: {runId: string}}>
            };
            const runDir = listed.runs.find((entry) => entry.session.runId === "real-shotgun")?.runDir;
            expect(runDir).toBeTruthy();
            const session = readDesignSession(runDir!);
            expect(session.variants).toHaveLength(2);
            expect(session.variants.map((variant) => variant.label).sort()).toEqual(["A", "B"]);
            for (const variant of session.variants) {
                expect(variant.path.startsWith(runDir!)).toBe(true);
                expect(existsSync(variant.path)).toBe(true);
                expect(["pass", "fail", "unchecked"]).toContain(variant.inspection.status);
            }

            const published = JSON.parse(readFileSync(publishResult, "utf8")) as {
                id: string; token: string; revision: number; daemonPort: number;
            };
            const feedback = await fetch(
                `http://127.0.0.1:${published.daemonPort}/boards/${published.id}/api/feedback`,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-parax-design-token": published.token,
                    },
                    body: JSON.stringify({
                        runId: "real-shotgun",
                        revision: published.revision,
                        action: "submit",
                        preferred: "A",
                        ratings: {A: 5, B: 3},
                        comments: {A: "Keep the compact queue actions", B: "Too much vertical travel"},
                        overall: "Use A's compact industrial direction",
                    }),
                },
            );
            expect(feedback.status, await feedback.text()).toBe(200);
            expect(existsSync(join(runDir!, "feedback.json"))).toBe(true);

            const approved = await runSkill({
                prompt: [
                    `Automated /design-shotgun submitted-feedback test. Read ${fx.skillPath} and both required section files in full. Skip only the generic preamble.`,
                    `The exact run is ${runDir}; read and summarize its submitted feedback.json.`,
                    "The user confirms preferred A and direction Use A's compact industrial direction, approved font Satoshi, approved teal palette, approved compact 12-column queue layout, and approved industrial utility aesthetic.",
                    `Approve exact variant A through the shared runtime with all four Taste dimensions, read Taste through taste show, and write the approved run identity into exact Plan ${join(fx.root, planName)} only through the documented mockup artifact command.`,
                    "Do not generate more images, modify application code, write root DESIGN.md, or create backlog work. Read the Plan artifact back, report exact paths and IDs, stop the design daemon, and stop.",
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 32,
                timeout: 600_000,
                model: evalsModel(),
                testName: "design-shotgun-real-approval",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: "fixture",
                },
            });
            expect(approved.exitReason, approved.output).toBe("success");
            expect(readDesignApproval(runDir!)).toMatchObject({
                runId: "real-shotgun",
                direction: "Use A's compact industrial direction",
            });
            expect(readDesignTasteProfile(join(fx.root, ".parax"), "fixture").history)
                .toEqual([expect.objectContaining({sourceRunId: "real-shotgun", sourceKind: "shotgun"})]);
            expect(readFileSync(join(fx.root, planName), "utf8")).toContain("real-shotgun");
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        } finally {
            reportCodexAuthBoundary({
                linkedAuth: join(codexHome, "auth.json"),
                sourceAuth: REAL_CODEX_AUTH,
                sourceAuthMtimeMs: authMtime,
            });
            expect(statSync(REAL_CODEX_AUTH).mtimeMs).toBe(authMtime);
            Bun.spawnSync(["bun", join(fx.root, "bin/parax-design.ts"), "daemon", "stop", "--force"], {
                cwd: fx.root,
                env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: "fixture"},
                stdout: "ignore",
                stderr: "ignore",
            });
            fx.cleanup();
        }
    }, 1_800_000);
});
