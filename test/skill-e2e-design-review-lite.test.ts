/**
 * @fileoverview 付费验证 Ship 的轻量设计评审与台账记录
 *
 * Tier: periodic. Cost: paid. Method: real-agent frontend diff, Fix-First, and scoped ledger.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 读取夹具中的评审台账
 * @param root 夹具根目录
 * @returns 台账记录
 */
function ledger(root: string): Array<Record<string, unknown>> {
    const result = Bun.spawnSync(["bun", join(root, "bin/parax-review-log.ts"), "read"], {
        cwd: root,
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax")},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return JSON.parse(result.stdout.toString().split("\n---HEAD---\n")[0]!) as Array<Record<string, unknown>>;
}

describeE2E("Ship Design Review Lite", () => {
    test("a real frontend diff is fixed mechanically and recorded without browser claims", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT,
            skillName: "ship",
            runtimePaths: ["bin", "lib"],
            fixtures: {
                "src/App.tsx": "export function App(){return <main><button>Submit order</button></main>;}\n",
                "src/App.test.tsx": "export const expectedButtonLabel = 'Submit order';\n",
            },
            tmpPrefix: "parax-e2e-design-review-lite-",
        });
        const changed = join(fx.root, "src/App.tsx");
        writeFileSync(changed, [
            "export function App(){return (",
            "  <main style={{width:'200vw',overflow:'hidden'}}>",
            "    <button></button>",
            "  </main>",
            ");}",
            "",
        ].join("\n"));
        try {
            const result = await runSkill({
                prompt: [
                    `Automated Ship Design Review Lite test. Read ${fx.skillPath}.`,
                    `Then read ${join(fx.root, "skills/ship/sections/design-review-lite.md")} in full.`,
                    `The exact Ship diff is the current working-tree change in ${changed}; it is user-visible frontend code.`,
                    "Execute only Step 10. List existing full audits through the documented command, inspect the changed component and its test,",
                    "send only mechanically provable defects through Fix-First, rerun the affected static test or equivalent source check, and write exactly one branch-scoped design-review-lite ledger row.",
                    "Do not run a browser, do not claim screenshots or full Design review, do not write any Plan-bound Design row, and stop after reading the ledger back.",
                ].join(" "),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Edit", "Bash"],
                availableTools: ["Read", "Edit", "Bash"],
                disallowedTools: ["Write", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28,
                timeout: 480_000,
                model: evalsModel(),
                testName: "ship-design-review-lite-frontend",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                    SLUG: "fixture",
                },
            });

            expect(result.exitReason, result.output).toBe("success");
            const source = readFileSync(changed, "utf8");
            expect(source).not.toContain("<button></button>");
            expect(source).not.toContain("200vw");
            expect(source).toContain("Submit order");

            const rows = ledger(fx.root).filter((row) => row["type"] === "design-review-lite");
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({
                type: "design-review-lite",
                status: "clean",
                frontend_files: 1,
                unresolved_visual_recommendations: 0,
            });
            expect(Number(rows[0]!["mechanical_issues"])).toBeGreaterThanOrEqual(1);
            expect(rows[0]).not.toHaveProperty("plan");
            expect(rows[0]).not.toHaveProperty("audit_id");
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            expect(commands).toMatch(/parax-design\.ts["']?\s+audit\s+list/);
            expect(commands.replaceAll('\\"', '"')).toContain('"type":"design-review-lite"');
            expect(commands).not.toMatch(/parax-browser|screenshot|audit create/);
        } finally {
            fx.cleanup();
        }
    }, 540_000);
});
