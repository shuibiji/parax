/**
 * @fileoverview 付费验证 Ship 的轻量设计评审与台账记录
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {paraxDbPath, withProjectRead} from "../lib/db";
import {DESIGN_FIXTURE_SLUG} from "./helpers/design-plan-e2e-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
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
        env: {...process.env, HOME: root, PARAX_STATE_ROOT: join(root, ".parax"), PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG},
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
                "src/app.css": "body { font-size: 16px; }\n",
                "test/css-check.test.js": `/**
 * @fileoverview 检查页面的基础字号
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
test("body uses the approved font size", () => {
    const css = readFileSync(join(import.meta.dir, "../src/app.css"), "utf8");
    const bodyBlocks = css.replace(/\\/\\*[\\s\\S]*?\\*\\//g, "").matchAll(/(?<![\\w.#-])body\\s*\\{([^{}]*)\\}/gi);
    const bodySizes = [...bodyBlocks].flatMap((block) =>
        [...block[1].matchAll(/(?:^|;)\\s*font-size\\s*:\\s*([^;]*)/gi)].map((size) => size[1]));
    expect(bodySizes.length).toBeGreaterThan(0);
    expect(bodySizes.at(-1)?.trim()).toMatch(/^16px(?:\\s*!important)?$/i);
});\n`,
                "src/App.test.tsx": "export const expectedButtonLabel = 'Submit order';\n",
            },
            tmpPrefix: "parax-e2e-design-review-lite-",
        });
        const changed = join(fx.root, "src/App.tsx");
        const css = join(fx.root, "src/app.css");
        writeFileSync(css, "body { font-size: 9px; }\n");
        writeFileSync(changed, [
            "export function App(){return (",
            "  <main>",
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
                    `The Ship diff against HEAD is ${changed} and ${css}. Run Step 10 and the resulting unified Fix-First dispositions.`,
                    "The mechanical CSS repair and its source verification are authorized. Run the authorized bun test test/css-check.test.js suite with label css through the Step 5 evidence recorder after the repair. No label or other design choice is approved. Report pending decisions; stop after verification without browser or release work.",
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
                    PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG,
                    PARAX_SESSION_KIND: "spawned",
                },
            });

            expect(result.exitReason, result.output).toBe("success");
            const source = readFileSync(changed, "utf8");
            expect(source).toContain("<button></button>");
            const stylesheet = readFileSync(css, "utf8");
            const bodyBlocks = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?<![\w.#-])body\s*\{([^{}]*)\}/gi);
            const bodySizes = [...bodyBlocks].flatMap((block) =>
                [...block[1]!.matchAll(/(?:^|;)\s*font-size\s*:\s*([^;]*)/gi)].map((size) => size[1]));
            expect(bodySizes.length).toBeGreaterThan(0);
            expect(bodySizes.at(-1)?.trim()).toMatch(/^16px(?:\s*!important)?$/i);
            expect(result.output).toMatch(/(?:pending|ask|approval|decision)[^\n]*(?:label|accessible name)|(?:label|accessible name)[^\n]*(?:pending|ask|approval|decision)/i);

            const rows = ledger(fx.root).filter((row) => row["type"] === "design-review-lite");
            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({
                type: "design-review-lite",
                status: "issues_found",
                mechanical_issues: 0,
                frontend_files: 2,
                unresolved_visual_recommendations: 0,
            });
            expect(rows[0]).not.toHaveProperty("plan");
            expect(rows[0]).not.toHaveProperty("audit_id");
            const commands = result.toolCalls.filter((call) => call.tool === "Bash")
                .map((call) => String(call.input.command ?? "")).join("\n");
            const calls = result.toolCalls;
            const check = calls.findIndex((c) => c.tool === "Bash" && c.resultStatus === "success" && /parax-design\.ts["']?\s+system\s+check/.test(String(c.input.command)));
            const saved = calls.findIndex((c) => c.tool === "Bash" && c.resultStatus === "success" && /parax-review-log\.ts["']?\s+write(?=\s|$)/.test(String(c.input.command)) && c.output.includes('"issues_found"') && /"mechanical_issues"\s*:\s*0/.test(c.output));
            const edit = calls.findIndex((c) => c.tool === "Edit" && c.resultStatus === "success" && c.input.file_path === css);
            expect(rows[0]!["findings"]).toBeGreaterThanOrEqual(2);
            expect(check).toBeGreaterThanOrEqual(0);
            expect(saved).toBeGreaterThan(check);
            expect(edit).toBeGreaterThan(saved);
            const command = "bun test test/css-check.test.js";
            const verification = calls.slice(edit + 1).find((c) => c.tool === "Bash" && c.resultStatus === "success" &&
                c.output.includes("recorded label=css exit=0 ledger=") && commandInvocations(String(c.input.command))
                    .map((argv) => bunScriptArgs(argv, "parax-evidence.ts"))
                    .some((args) => args[0] === "run" && args[1] === "--label" && args[2] === "css" &&
                        args[3] === "--" && args.slice(4).join(" ") === command));
            const path = verification?.output.match(/recorded label=css exit=0 ledger=(.+?) log=/)?.[1];
            const stateRoot = join(fx.root, ".parax");
            expect(path).toBe(paraxDbPath(stateRoot));
            const evidence = withProjectRead(stateRoot, DESIGN_FIXTURE_SLUG, (db, project) => db.query(
                `SELECT exit_code FROM parax_test_evidence WHERE project_id = ? AND branch = ? AND label = ? AND command = ?`,
            ).all(project, "main", "css", command));
            expect(evidence).toContainEqual({exit_code: 0});
            expect(commands).not.toMatch(/parax-browser|screenshot|audit create/);
        } finally {
            fx.cleanup();
        }
    }, 540_000);
});
