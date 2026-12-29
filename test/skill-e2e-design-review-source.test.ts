/**
 * @fileoverview 验证页面审查的两路源码核对、真实结束和独立记录
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, symlinkSync} from "node:fs";
import {join} from "node:path";

import {codexCredentialHome} from "./helpers/autoplan-dual-voice.ts";
import {assertDesignCheckOverlap, designCheckInput, designCheckResult, designCommandArgs, designJsonValues, runDesignStage, visualToolSpan} from "./helpers/design-e2e-stage.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";
import {evalsEnabled, setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

// 源码输入保留跨文件不一致，浏览器前段不属于本次捕获
const SOURCES = {
    "ui/index.html": '<!doctype html><html lang="en"><title>Queue console</title><link rel="stylesheet" href="base.css"><link rel="stylesheet" href="dialog.css"><main><h1>Deployment queue</h1><button class="action">Inspect queue</button><section class="dialog"><h2>Queue details</h2><button class="close">Close details</button></section></main></html>\n',
    "ui/base.css": ':root{--space:8px;--ink:#16333c;--accent:#005c75}body{font:16px Georgia;color:var(--ink)}.action{min-height:44px;padding:var(--space);background:var(--accent);color:white}.action:focus-visible{outline:3px solid orange}@media(max-width:768px){main{padding:16px}}\n',
    "ui/dialog.css": '.dialog{padding:13px;color:#5358ab}.close{height:22px;padding:0;border:0;font-size:11px}.close:focus{outline:none}@media(max-width:730px){.dialog{padding:5px}}\n',
};

describeE2E("Design Review independent source check", () => {
    test("waits for both real source checks before recording the standalone result", async () => {
        const fx = setupSkillFixture({
            repoRoot: ROOT, skillName: "design-review", runtimePaths: ["bin", "lib", "package.json"],
            fixtures: {...SOURCES, ".gitignore": "node_modules\n.parax/\ntmp/\ndesign-codex-capture/\n"},
            tmpPrefix: "parax-e2e-design-review-source-",
        });
        mkdirSync(join(fx.root, "tmp"));
        symlinkSync(join(ROOT, "node_modules"), join(fx.root, "node_modules"), "dir");
        const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: join(fx.root, "tmp"), PARAX_PROJECT_SLUG: "fixture", PARAX_SESSION_KIND: "spawned",
            CODEX_HOME: codexCredentialHome()};
        try {
            const sourcePaths = Object.keys(SOURCES).map((path) => join(fx.root, path));
            const stage = await runDesignStage({...fx, env}, "review-independent-source",
                `Run only the generated Independent Frontend Source Check, then stop before triage or browser work. The exact input files are ${sourcePaths.join(", ")}. This fixture supplies synthetic prior-phase context: a queue app whose Close details control appears smaller than its primary action. This capture does not prove a browser baseline or earlier phases. No Plan is selected. Follow the production parallel dispatch, full criteria and actual-completion rules. Do not invent a prior result, invoke another Skill, edit source, read authentication files, change provider/model configuration or publish a browser report. After both actual results, present the completed source-check table, write exactly one standalone independent-check record with the production writer and use its returned ledgerPath and records. Stop there.`,
                () => { throw new Error("The automatic source check must not ask a new business question"); }, true,
                {maxTurns: 26, timeoutMs: 600_000, responseIdleTimeoutMs: 300_000});
            const checks = stage.calls.filter((call) => call.tool === "Agent" ||
                call.tool === "Bash" && call.output.includes("PARAX_TEST_CODEX_RECEIPT="));
            assertDesignCheckOverlap(stage.result.events, checks);
            const dispatch = visualToolSpan(stage.result.events, checks[0]!).start;
            const reads = stage.calls.filter(call => call.tool === "Read" && call.resultStatus === "success" &&
                visualToolSpan(stage.result.events, call).end < dispatch);
            expect(missingRequiredReads({toolCalls: reads}, ["audit-and-fix.md"])).toEqual([]);
            for (const check of checks) {
                expect(check.resultStatus, check.output).toBe("success");
                const input = designCheckInput(stage, check);
                for (const path of sourcePaths) {
                    expect(input).toContain(path);
                }
                expect(check.output).toMatch(/dialog\.css:\d+/);
                expect(check.output).toMatch(/22px|22\s*px|focus|outline/i);
            }
            const writes = stage.calls.filter((call) =>
                designCommandArgs(call, "parax-review-log.ts", "write-design-outside-voices").length > 0);
            expect(writes).toHaveLength(1);
            expect(designCommandArgs(writes[0]!, "parax-review-log.ts", "write-design-outside-voices"))
                .toEqual([["write-design-outside-voices"]]);
            const writer = writes[0]!;
            expect(writer.resultStatus, writer.output).toBe("success");
            const start = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
                event.message.content.some((block) => block.type === "tool_use" && block.id === writer.toolUseId));
            for (const check of checks) {
                const completed = designCheckResult(stage.result.events, check);
                expect(completed.resultStatus).toBe("success");
                expect(start).toBeGreaterThan(completed.resultEventIndex);
            }
            const reread = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-review-log.ts"), "read"],
                {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
            expect(reread.exitCode, reread.stderr.toString()).toBe(0);
            const records = JSON.parse(reread.stdout.toString().split("\n---HEAD---\n")[0]!);
            expect(records).toEqual([expect.objectContaining({type: "design-outside-voices", status: "issues_found", source: "codex+subagent"})]);
            expect(designJsonValues(writer.output)).toContainEqual({ledgerPath: join(env.PARAX_STATE_ROOT, "parax.db"), records});
            expect(stage.result.output).toContain("[codex]");
            expect(stage.result.output).toContain("[subagent]");
            for (const [path, content] of Object.entries(SOURCES)) {
                expect(readFileSync(join(fx.root, path), "utf8")).toBe(content);
            }
        } finally {
            fx.cleanup();
        }
    }, 660_000);
});
