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
const FLAT = OUTPUT.replace(/\s+/g, " ");

describe("genCompletionStatus", () => {
    test("reports one of four statuses with evidence that fits the task", () => {
        for (const entry of [
            "**DONE**: The requested work is complete. Give the evidence.",
            "**DONE_WITH_CONCERNS**: The work is complete. List the remaining concerns.",
            "**BLOCKED**: Say what stopped the work and what you tried.",
            "**NEEDS_CONTEXT**: Say exactly what information is missing.",
        ]) {
            expect(FLAT).toContain(entry);
        }
        expect(FLAT).toContain("For a read-only review, cite what you inspected.");
        expect(FLAT).toContain("To report that behavior works, give the relevant execution result: a test run, command exit status, API response, or QA observation.");
    });

    test("reports unrun checks and finishes work independent of a blocker", () => {
        expect(FLAT).toContain("Say which checks you did not run. If part of the task is blocked, finish the independent work and report what stopped the rest.");
        expect(FLAT).not.toContain("Escalate after 3 failed attempts");
    });

    test("always reviews the session and logs each learning that saves five minutes or more", () => {
        expect(FLAT).toContain("review this session for durable learnings. Do this every time.");
        expect(FLAT).toContain("would save at least five minutes in a future session");
    });

    test.each(["context-save", "context-restore", "learn", "codex"])("%s logs its prefilled skill through a spaced runtime path", (skill) => {
        const template = /```bash\n([\s\S]*?)```/.exec(genCompletionStatus(2, skill))![1]!;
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
                confidence: 8,
                source: "observed",
                skill,
            });
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    });

    test("reports saved learnings and continues after a logging failure", () => {
        expect(FLAT).toContain("Report a learning as saved only if the command exits with code 0.");
        expect(FLAT).toContain("If it fails, report the actual error and continue with independent work.");
    });

    test("states an empty result when nothing was learned", () => {
        expect(OUTPUT).toContain("\"No durable learnings this session\"");
    });

    test("tier two refers to the exit gate without duplicating its conditions", () => {
        expect(OUTPUT).toEndWith("## Plan Status Footer\n\nIf this skill includes an EXIT PLAN MODE GATE, follow its conditions before leaving plan mode.");
        expect(OUTPUT).not.toContain("Other skills skip this check");
    });

    test("tier one gives the short status protocol without a footer or learning command", () => {
        expect(genCompletionStatus(1, "browse")).toBe(`## Completion Status Protocol

Report the actual result using one status: **DONE** for completed work with evidence, **DONE_WITH_CONCERNS** for completed work with remaining concerns, **BLOCKED** for a blocker, or **NEEDS_CONTEXT** for missing information. Say what happened. If you could not finish, say what you tried or what you need.`);
    });
});
