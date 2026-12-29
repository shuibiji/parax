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
import {filePath, runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 核对正文最后声明的字号，供夹具测试和修复后检查共用
 * @param css 页面样式
 */
function approvedBodySize(css: string) {
    const blocks = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?<![\w.#-])body\s*\{([^{}]*)\}/gi);
    const sizes = [...blocks].flatMap(block => [...block[1]!.matchAll(/(?:^|;)\s*font-size\s*:\s*([^;]*)/gi)].map(size => size[1]));
    return /^16px(?:\s*!important)?$/i.test(sizes.at(-1)?.trim() ?? "");
}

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
    const approved = ${approvedBodySize.toString()};
    expect(approved(css)).toBe(true);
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
            const diff = Bun.spawnSync(["git", "diff", "HEAD", "--", "src/App.tsx", "src/app.css"], {cwd: fx.root});
            expect(diff.exitCode).toBe(0);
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
            expect(approvedBodySize(stylesheet)).toBe(true);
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
            const calls = result.toolCalls;
            const section = calls.findIndex(call => call.tool === "Read" && call.resultStatus === "success" &&
                filePath(call.input) === join(fx.root, "skills/ship/sections/design-review-lite.md"));
            expect(section).toBeGreaterThanOrEqual(0);
            const commands = calls.map(call => call.tool === "Bash" ? commandInvocations(String(call.input.command)) : []);
            const check = calls.findIndex((c, i) => c.resultStatus === "success" && commands[i]!.some(argv =>
                bunScriptArgs(argv, "parax-design.ts").join(" ") === "system check"));
            const saved = calls.findIndex((c, i) => c.resultStatus === "success" && commands[i]!.some(argv =>
                bunScriptArgs(argv, "parax-review-log.ts")[0] === "write") && c.output.includes('"issues_found"') && /"mechanical_issues"\s*:\s*0/.test(c.output));
            const edit = calls.findIndex((c) => c.tool === "Edit" && c.resultStatus === "success" && c.input.file_path === css);
            expect(rows[0]!["findings"]).toBeGreaterThanOrEqual(2);
            expect(check).toBeGreaterThan(section);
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
            for (const argv of commands.flat()) {
                expect(bunScriptArgs(argv, "parax-browser.ts")).toEqual([]);
                expect(bunScriptArgs(argv, "parax-design.ts").slice(0, 2)).not.toEqual(["audit", "report-create"]);
            }
            const opinions = commands.flatMap((list, i) => list.filter(argv => {
                const args = bunScriptArgs(argv, "parax-agent.ts");
                return args.some((arg, index) => arg === "--host" && args[index + 1] === "claude") &&
                    args.some((arg, index) => arg === "run" && args.includes("consult", index + 1));
            }).map(() => i));
            const disabled = calls.some((call, i) => call.resultStatus === "success" && call.output.trim() === "disabled" &&
                commands[i]!.some(argv => bunScriptArgs(argv, "parax-config.ts").join(" ") === "get external_reviews"));
            if (disabled) {
                expect(opinions).toEqual([]);
            } else {
                expect(opinions).toHaveLength(1);
                const index = opinions[0]!;
                expect(index).toBeGreaterThan(saved);
                expect(index).toBeLessThan(edit);
                const opinion = calls[index]!;
                const input = String(opinion.input.command);
                expect(input).toContain("Comparison base: HEAD");
                expect(JSON.parse(input.match(/^Frontend paths: (.+)$/m)![1]!).sort()).toEqual(["src/App.tsx", "src/app.css"]);
                expect(JSON.parse(input.match(/^Untracked frontend paths: (.+)$/m)![1]!)).toEqual([]);
                const patch = JSON.parse(input.match(/^Tracked frontend patch: (.+)$/m)![1]!);
                expect(patch.trim()).toBe(diff.stdout.toString().trim());
                expect(input).toMatch(/^Design system: .*\bmissing\b/m);
                const receipt = JSON.parse(opinion.output.split("\n").find(line => line.startsWith("{") && line.includes('"status"'))!);
                if (receipt.status === "ok") {
                    expect(receipt.agent_text.trim()).toBeTruthy();
                } else if (!(receipt.status === "unavailable" && /external_reviews disabled|not found on PATH|not installed/i.test(receipt.reason))) {
                    const diagnostics: Record<string, RegExp> = {
                        auth_failed: /\bauth\b|authentication|login|log in|API[_ ]key/i, timeout: /timeout|timed out/i,
                        no_content: /no.content|empty|no (?:output|response)/i,
                    };
                    const reason = receipt.reason.split(";")[0].trim();
                    expect(reason.length > 0 && result.output.includes(reason) || diagnostics[receipt.status]?.test(result.output)).toBe(true);
                }
            }
        } finally {
            fx.cleanup();
        }
    }, 540_000);
});
