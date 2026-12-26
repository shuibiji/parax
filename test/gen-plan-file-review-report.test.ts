/**
 * @fileoverview 验证计划报告字段和修订发布顺序
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {genPlanFileReviewReport} from "../scripts/resolvers/gen-plan-file-review-report.ts";

describe("gen-plan-file-review-report", () => {
    test.each(["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"])("%s consumes the generated report without a second ledger read", (skill) => {
        const output = genPlanFileReviewReport(skill);
        expect(output).toContain("REVIEW_OUTPUT.reportPath");
        expect(output).toContain("Do not read the Ledger again");
        expect(output).toContain("Plan-scoped planning Outside Voice");
        expect(output.replace(/\s+/g, " ")).toContain("keeps the exact independent CASE link in its Findings cell, labeled with its Plan key");
        expect(output).toContain("unique terminal `## PARAX REVIEW REPORT`");
    });
    test.each(["plan-review", "codex"])("%s reads the revision before publishing and reads the Plan before cleanup", (skill) => {
        const output = genPlanFileReviewReport(skill);
        const prepare = output.indexOf('parax-plan.ts" prepare-revision');
        const replace = output.indexOf('parax-plan.ts" replace-review-report');
        const readRevision = output.indexOf('parax-plan.ts" read-revision');
        const publish = output.indexOf('parax-plan.ts" publish-revision');
        const read = output.indexOf('parax-plan.ts" read-published');
        const cleanup = output.indexOf("rm -f");
        expect(prepare).toBeGreaterThan(-1);
        expect(replace).toBeGreaterThan(prepare);
        expect(readRevision).toBeGreaterThan(replace);
        expect(publish).toBeGreaterThan(readRevision);
        expect(read).toBeGreaterThan(publish);
        expect(cleanup).toBeGreaterThan(read);
    });
    test("generic report rows count fresh scoped runs and use the latest results", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("Default a missing agent to Codex.");
        expect(output).toContain("Never infer a missing host.");
        expect(output).toContain("| Outside Voice |");
        expect(output).toContain('- **outside-voice**: `status`, `findings`, `consensus_confirmed`, `consensus_disagree`, `commit` → Findings: "{findings} findings, {consensus_confirmed} confirmed, {consensus_disagree} disagree · {source}"');
        expect(output).toContain("| {Agent} Review | `/parax-codex review` | Independent second opinion, this branch |");
        expect(output).toContain("the selected Plan's `type:\"outside-voice\"` records with `phase:\"plan-review\"` or `phase:\"plan-eng-review\"`");
        expect(output).toContain("For each row, first apply the Plan or branch scope described below and discard records older than seven days. Set Runs to the number of remaining records and take Status and Findings from the latest remaining record of that type. Use those selected results for VERDICT; a row with no remaining records is not run.");
    });
    test("generic reporting omits the CASE link when both the record and reference are absent", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("If `readPlanCase` returns `null` (no CASE record or reference), omit the link.");
    });
    test("generic reporting links a saved CASE even with zero reviews and reports reference or read errors", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain("plus the exact independent CASE link when `readPlanCase` returns a record");
        expect(output).toContain("Include the link even with zero reviews; keep Runs at 0 and Status at not run in that case.");
        expect(output).toContain("Read an existing CASE before including its link. Report a mismatched reference, a missing referenced CASE, or an actual read failure. Leave the Plan unchanged rather than dropping the reference or choosing another CASE.");
        expect(output).toContain("Use the selected `PLAN_SNAPSHOT.body` to check the existing report reference");
        expect(output).toContain("Use the returned `parax-case://<slug>/<plan_key>` reference verbatim");
        expect(output).toContain("the Plan key as the link label.");
    });
    test("generic verdict selects clean ledger records", () => {
        const output = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(output).toContain('list reviews whose latest selected record has `status:"clean"`');
    });
    test("generic report table is enclosed in a Markdown code fence", () => {
        const output = genPlanFileReviewReport("codex");
        expect(output).toMatch(/\n```markdown\n## PARAX REVIEW REPORT\n\n(?:\|[^\n]+\|\n)+```\n/);
    });
    test("generic reporting uses standalone PDR scores and decisions", () => {
        const output = genPlanFileReviewReport("codex");
        const pdr = output.split("- **plan-design-review**:")[1]!.split("- **plan-eng-review**:")[0]!;
        const standalone = pdr.split('  - `via:"autoplan"`:')[0]!;
        for (const field of ["initial_score", "overall_score", "unresolved", "decisions_made", "commit"]) {
            expect(standalone).toContain(`\`${field}\``);
        }
        for (const field of ["visual_status", "design_review_run_id", "approved_mockup_run_ids"]) {
            expect(pdr).not.toContain(field);
        }
        expect(output.replace(/\s+/g, " ")).toContain("If no Plan was selected or the user requested read-only output, skip this section silently.");
        expect(output).toContain("The file to update is the temporary revision at `PLAN_TEMP`.");
        expect(output).toContain("`parax-plan://<slug>/<plan_key>` reference for publication and readback.");
        expect(output).toContain("Use the host's file editor, not a shell heredoc");
        expect(output).toContain("Never delete, append, or reorder these sections with the host's file editor.");
        expect(output).not.toContain("Write tool");
    });
    test("generic reporting shows Plan Review scope counts, or mode and critical gaps without scope changes", () => {
        const output = genPlanFileReviewReport("codex");
        const planReview = output.split("- **plan-review**:")[1]!.split("- **plan-design-review**:")[0]!;
        expect(planReview).toContain('If `scope_proposed` is positive: "{scope_proposed} proposals, {scope_accepted} accepted, {scope_deferred} deferred"');
        expect(planReview).toContain('If `scope_proposed` is zero: "mode: {mode}, {critical_gaps} critical gaps"');
    });
    test("generic reporting preserves the distinct Autoplan design schema", () => {
        const output = genPlanFileReviewReport("codex");
        const pdr = output.split("- **plan-design-review**:")[1]!.split("- **plan-eng-review**:")[0]!;
        const autoplan = pdr.split('  - `via:"autoplan"`:')[1]!;
        expect(autoplan).toContain('"{issues_found} issues, {unresolved} unresolved"');
        expect(autoplan).toContain("Do not invent scores or decision counts for Autoplan records");
        expect(output).toContain("use the matching standalone or Autoplan field set above");
        expect(output).toContain("parax-case://<slug>/<plan_key>");
        expect(output).toContain("with the selected Plan key, complete body and project slug");
        expect(output).toContain("Use the returned `parax-case://<slug>/<plan_key>` reference verbatim");
        expect(output).not.toContain("cases/<plan-stem>/CASE.md");
    });
    test.each(["plan-review", "codex"])("%s recovers only unfinished publication work", (skill) => {
        const output = genPlanFileReviewReport(skill).replace(/\s+/g, " ");
        expect(output).toContain("If publication never started or the writer explicitly rejected the revision without writing to the Plan, report that this attempt did not publish and skip the readback.");
        expect(output).toContain("If the writer succeeded but the final read failed, report both results.");
        expect(output).toContain('read-published "$PLAN_FILE"` and compare the terminal report in its `body` with this run\'s report input.');
        expect(output).toContain("If the expected report is in place, retain that snapshot as `REPORT_PLAN_SNAPSHOT` and finish normal cleanup without another write.");
        expect(output).toContain("If the recovery read fails, report its diagnostic too.");
        expect(output).toContain("Only after confirming that publication did not take place and resolving the cause may you finish the unfinished steps, at most once.");
        expect(output).toContain("If that attempt fails, apply the same outcome rules and make no further write.");
    });

    test.each(["plan-review", "codex"])("%s keeps a verified publication when report cleanup fails", (skill) => {
        const block = [...genPlanFileReviewReport(skill).matchAll(/```bash\n([\s\S]*?)```/g)]
            .map((match) => match[1]!).find((value) => value.includes("publish-revision"))!;
        const child = spawnSync("bash", ["-c", `bun() {
    if [ "$2" = read-published ]; then
        echo snapshot
    fi
}
rm() {
    echo 'fixture cleanup failure' >&2
    return 17
}
${block}`], {
            encoding: "utf8",
            env: {...process.env, PARAX_ROOT: "/fixture", PLAN_FILE: "/plan", PLAN_TEMP: "/stage", REPORT_TEMP: "/body", REPORT_PLAN_TEMP: "/stage", REVIEW_REPORT_TEMP: "/body"},
        });
        expect(child.status, child.stderr).toBe(0);
        expect(child.stdout).toContain("snapshot");
        expect(child.stderr).toContain("fixture cleanup failure");
        expect(child.stderr).toContain("Report published; temporary file cleanup failed: /body");
    });

    test("both versions carry this branch's external review row", () => {
        expect(genPlanFileReviewReport("plan-review").replace(/\s+/g, " ")).toContain("including branch-scoped external review and Plan-scoped planning Outside Voice");
        expect(genPlanFileReviewReport("plan-review")).toContain("optional agent summary and CROSS-MODEL lines");
        expect(genPlanFileReviewReport("codex").replace(/\s+/g, " ")).toContain("and say in the row that it is this branch's result.");
        expect(genPlanFileReviewReport("codex")).toContain("Render the `gate` field (pass | fail | advisory) in the Status column.");
        expect(genPlanFileReviewReport("codex")).toContain("- **{AGENT}:** Summarize the fixes from the latest record selected for the external review row in one line. Omit this line if the row has no selected record.");
    });

    test("both versions keep optional CROSS-MODEL reporting", () => {
        expect(genPlanFileReviewReport("plan-eng-review").replace(/\s+/g, " ")).toContain("optional agent summary and CROSS-MODEL lines");
        expect(genPlanFileReviewReport("codex")).toContain("- **CROSS-MODEL:** (only if both host and external reviews exist and this session shows their findings): overlap analysis");
    });

    test("planning version delegates the final unresolved status to the renderer", () => {
        expect(genPlanFileReviewReport("plan-review").replace(/\s+/g, " ")).toContain("the final unresolved-decisions status using the strict Ledger read and the inputs from this review.");
    });

    test("generic report requires an engineering review only when it is not clean and not skipped globally", () => {
        const generic = genPlanFileReviewReport("codex").replace(/\s+/g, " ");
        expect(generic).toContain("If the latest Eng Review is clean, no configuration lookup is needed.");
        expect(generic).toContain("reuse this run's successful `skip_eng_review` result if available. Only if there is no such result, read it with");
        expect(generic).toContain('get skip_eng_review`. Append "eng review required" unless the successful result is `true`.');
        expect(generic).toContain("If the lookup fails, report its error, keep the verified rows, and leave the Plan unchanged until the verdict can be completed.");
    });
});
