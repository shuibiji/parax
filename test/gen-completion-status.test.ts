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
    test("reports one of four statuses with execution evidence", () => {
        for (const status of ["**DONE**", "**DONE_WITH_CONCERNS**", "**BLOCKED**", "**NEEDS_CONTEXT**"]) {
            expect(OUTPUT).toContain(status);
        }
        expect(OUTPUT).toContain("Completion requires evidence from actual execution");
    });

    test("escalates with a fixed format", () => {
        expect(FLAT).toContain("Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope you cannot verify.");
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

    test("reports saved learnings only from successful writes or confirmed readback", () => {
        expect(FLAT).toContain("On a non-zero exit, retain the input and original diagnostic and STOP dependent steps. Use the existing Learning reader to check the same type, key, and complete content.");
        expect(OUTPUT).toContain('| bun "${PARAX_ROOT}/bin/parax-learning.ts" log');
        expect(OUTPUT).toContain("\"type\":\"operational\"");
        expect(OUTPUT).toContain("Exit zero confirms that the command saved the learning");
        expect(OUTPUT).toContain("Report saved or not saved only when the actual result is confirmed");
        expect(OUTPUT).toContain("report saving as unconfirmed");
        expect(OUTPUT).toContain("A limited search with no match does not prove absence");
        expect(OUTPUT).toContain("Keep the original error even when readback confirms saving");
        expect(OUTPUT).toContain("Do not automatically repeat the write");
    });

    test("states an empty result when nothing was learned", () => {
        expect(OUTPUT).toContain("\"No durable learnings this session\"");
    });

    test("the footer names the plan-review entry points and what the exit check verifies", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toContain("Skills that run plan reviews (`/parax-plan-review`, `/parax-plan-design-review`, `/parax-plan-eng-review`, `/parax-plan-case-review`, and `/parax-codex review`) include the EXIT PLAN MODE GATE blocking checklist");
        expect(text).toContain("it verifies that the final second-level section of the Plan file is the unique `## PARAX REVIEW REPORT`");
        expect(text).toContain("Writing the Plan file is the one change to project files allowed in plan mode.");
    });

    test("the footer is a no-op for skills that do not run plan reviews", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("Skills that do not run plan reviews have no review report to verify; this footer is a no-op for them.");
    });
});
