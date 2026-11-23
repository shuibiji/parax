/**
 * @fileoverview 验证完成状态、经验记录和评审页脚三节
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {genCompletionStatus} from "../scripts/resolvers/preamble/gen-completion-status.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genCompletionStatus();
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genCompletionStatus", () => {
    test("reports one of four statuses with evidence that fits the task", () => {
        for (const entry of [
            "**DONE** — completed with evidence",
            "**DONE_WITH_CONCERNS** — completed, but list concerns",
            "**BLOCKED** — cannot proceed; state blocker and what was tried",
            "**NEEDS_CONTEXT** — missing info; state exactly what is needed",
        ]) {
            expect(FLAT).toContain(entry);
        }
        expect(FLAT).toContain("For a read-only review, cite what you inspected.");
        expect(FLAT).toContain("To report that behavior works, cite a relevant execution result, such as");
    });

    test("escalates with a fixed format", () => {
        expect(FLAT).toContain("Escalate after 3 failed attempts. Also escalate if you are unsure about a security-sensitive change or cannot verify part of the requested scope.");
        expect(OUTPUT).toContain("Format: `STATUS`, `REASON`, `ATTEMPTED`, `RECOMMENDATION`.");
    });

    test("always reviews the session and logs each learning that saves five minutes or more", () => {
        expect(FLAT).toContain("review the session for durable learnings and log each one. This step always runs");
        expect(FLAT).toContain("would save 5+ minutes in a future session");
    });

    test("the generated learning command preserves literal text through a spaced runtime path", () => {
        const template = /```bash\n([\s\S]*?)```/.exec(OUTPUT)![1]!;
        const json = /'(\{.+\})'/.exec(template)![1]!.replace("<1-10>", "7");
        const payload = JSON.parse(json) as Record<string, unknown>;
        for (const field of ["key", "insight", "skill"]) {
            expect(payload).toHaveProperty(field);
        }
        payload.key = "completion-status-check";
        payload.insight = `The project's "quoted" $HOME path is literal`;
        payload.skill = "review";
        const quoted = JSON.stringify(payload).replace(/'/g, "'\\''");
        const block = template.replace(/'\{.+\}'/, () => `'${quoted}'`);
        const home = mkdtempSync(join(tmpdir(), "parax-completion-home-"));
        try {
            const runtime = join(home, "runtime with spaces");
            symlinkSync(ROOT, runtime);
            const env: Record<string, string | undefined> = {...process.env, HOME: home, PARAX_ROOT: runtime};
            delete env.PARAX_STATE_ROOT;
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
                confidence: 7,
                source: "observed",
                skill: "review",
            });
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("learning JSON uses literal standard input and shell quoting", () => {
        expect(FLAT).toContain("Serialize the whole learning record as JSON and send it unchanged through standard input.");
        expect(FLAT).toContain("JSON escaping alone is not shell quoting.");
        expect(FLAT).toContain("never paste it raw into the shell command");
    });

    test("reports saved learnings and continues independent work after a logging failure", () => {
        expect(FLAT).toContain("If the command exits with status 0, mention the saved learning in the completion summary. If logging fails, report the actual error, skip this optional record, and continue independent work with the results already obtained.");
        expect(OUTPUT).toContain('| bun "${PARAX_ROOT}/bin/parax-learning.ts" log');
        expect(OUTPUT).toContain("\"type\":\"operational\"");
        expect(OUTPUT).not.toContain("Use the existing Learning reader");
        expect(OUTPUT).not.toContain("STOP dependent steps");
    });

    test("states an empty result when nothing was learned", () => {
        expect(OUTPUT).toContain("\"No durable learnings this session\"");
    });

    test("directs planning reviews and Codex report publication to the existing exit gate", () => {
        for (const name of ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"]) {
            expect(FLAT).toContain("`/parax-" + name + "`");
        }
        expect(FLAT).toContain("must pass the EXIT PLAN MODE GATE before calling ExitPlanMode.");
        expect(FLAT).toContain("`/parax-codex` uses the same gate only after it publishes an authorized report to the selected Plan.");
        expect(FLAT).toContain("Writing the Plan file is the one change to project files allowed in plan mode.");
    });

    test("skips the exit check without a selected Plan and in other skills", () => {
        expect(FLAT).toContain("If this invocation has no selected Plan, skip the exit check.");
        expect(FLAT).toContain("Other skills skip this check.");
    });
});
