/**
 * @fileoverview 验证完成状态、经验记录和评审页脚三节
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genCompletionStatus} from "../scripts/resolvers/preamble/gen-completion-status.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genCompletionStatus(2, "context-save");
// 两类入口共用的写入结果说明
const WRITE_RESULT = "If you already tried to log a finding this session, use that result instead of logging it again. Report a learning as saved only if the command exits with code 0. If it fails, report the actual error, skip that optional record, and continue with independent work.";

describe("genCompletionStatus", () => {
    test("reports one of four statuses with evidence that fits the task", () => {
        expect(OUTPUT.split("\n\n## Operational Self-Improvement\n\n")[0]).toBe(`## Completion Status Protocol

Report one status:
- **DONE**: The requested work is complete. Give the evidence.
- **DONE_WITH_CONCERNS**: The work is complete. List the remaining concerns.
- **BLOCKED**: Say what stopped the work and what you tried.
- **NEEDS_CONTEXT**: Say exactly what information is missing.

For a read-only review, cite what you inspected. To report that behavior works, give the relevant execution result: a test run, command exit status, API response, or QA observation. Say which checks you did not run. If part of the task is blocked, finish the independent work and report what stopped the rest.`);
    });

    test("always reviews the session and logs each learning that saves five minutes or more", () => {
        expect(OUTPUT).toContain("review this session for durable learnings. Do this every time.");
        expect(OUTPUT).toContain("would save at least five minutes in a future session. Record each such finding once. Skip obvious facts and one-time errors.");
    });

    test.each(["context-save", "context-restore", "learn", "codex"])("%s logs its prefilled skill through a spaced runtime path", (skill) => {
        const output = genCompletionStatus(2, skill);
        expect(output).toContain("For each finding, send one completed JSON record on stdin. Choose the source and confidence that match the evidence.");
        const template = /```bash\n([\s\S]*?)```/.exec(output)![1]!;
        const json = /^\{.+\}$/m.exec(template)![0];
        const payload = JSON.parse(json) as Record<string, unknown>;
        for (const field of ["key", "insight", "skill"]) {
            expect(payload).toHaveProperty(field);
        }
        payload.key = "completion-status-check";
        payload.insight = `The project's "quoted" $HOME path is literal`;
        expect(payload.skill).toBe(skill);
        const block = template.replace(json, () => JSON.stringify(payload));
        const home = mkdtempSync(join(tmpdir(), "parax-completion-home-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
            const env: Record<string, string | undefined> = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
            delete env.PARAX_PROJECT_SLUG;
            const write = Bun.spawnSync(["bash", "-c", block], {cwd: home, env, stdout: "pipe", stderr: "pipe"});
            expect(write.exitCode, write.stderr.toString()).toBe(0);
            const read = Bun.spawnSync(
                [process.execPath, join(ROOT, "bin", "parax-learning.ts"), "search", "--limit", "10"],
                {cwd: home, env, stdout: "pipe", stderr: "pipe"},
            );
            expect(read.exitCode).toBe(0);
            const records = JSON.parse(read.stdout.toString()) as Array<Record<string, unknown>>;
            expect(records.find((record) => record.key === "completion-status-check")).toMatchObject({
                type: "operational",
                insight: payload.insight,
                confidence: 8,
                source: "observed",
                skill,
            });
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("uses the skill's capture example even when its review section is skipped", () => {
        expect(genCompletionStatus(2, "implement")).toContain(`Use this skill's Capture Learnings example to record each finding. If the example is in a review section that this run skips, use just its logging example.\n\n${WRITE_RESULT}`);
    });

    test("reports the write result after the inline example", () => {
        expect(OUTPUT).toContain("\nJSON\n```\n\n" + WRITE_RESULT);
    });

    test("states an empty result when nothing was learned", () => {
        expect(OUTPUT).toContain("\"No durable learnings this session\"");
    });

    test("tier two refers to the exit gate without duplicating its conditions", () => {
        expect(OUTPUT.split(`${WRITE_RESULT}\n\n`)[1]).toBe("## Plan Status Footer\n\nIf this skill includes an EXIT PLAN MODE GATE, follow its conditions before leaving plan mode.");
    });

    test("tier one gives the short status protocol without a footer or learning command", () => {
        expect(genCompletionStatus(1, "browse")).toBe(`## Completion Status Protocol

Report the actual result using one status. For **DONE**, give evidence that the work is complete. For **DONE_WITH_CONCERNS**, say what you completed and list the remaining concerns. For **BLOCKED**, explain what stopped the work and what you tried. For **NEEDS_CONTEXT**, name the information you still need.`);
    });
});
