/**
 * @fileoverview 验证评审和发布两种计划完成度审计及计划验证执行
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {withParaxDb, withProjectRead} from "../lib/db";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {RESOLVERS} from "../scripts/resolvers";
import {genCompletionAudit, genShipPlanVerification, SHIP_GATE} from "../scripts/resolvers/gen-review-completion-audit.ts";
import {genTodosPolicy} from "../scripts/resolvers/gen-todos-policy.ts";

const REVIEW = genCompletionAudit("review");
const SHIP = genCompletionAudit("ship");

/**
 * 在隔离的命令路径中运行计划验证的端口探测
 * @param livePorts 有模拟页面服务的端口，传 null 时不提供 curl
 * @param emptyReplyPort 接受连接后不返回 HTTP 响应的端口
 * @param mode 模拟 curl 的文件权限
 * @returns 退出状态、标准输出和诊断
 */
function probePorts(livePorts: string[] | null, emptyReplyPort = "", mode = 0o755) {
    const dir = mkdtempSync(join(tmpdir(), "parax-port-probe-"));
    const bash = Bun.which("bash")!;
    try {
        if (livePorts !== null) {
            writeFileSync(join(dir, "curl"), [
                `#!${bash}`,
                "url=\"${@: -1}\"",
                "if [ \"${url##*:}\" = \"$EMPTY_REPLY_PORT\" ]; then",
                "  printf 'curl: (52) Empty reply from server\\n' >&2",
                "  printf '000'",
                "  exit 52",
                "fi",
                "case \" $LIVE_PORTS \" in",
                "  *\" ${url##*:} \"*) printf '200' ;;",
                "  *) printf 'curl: (7) Failed to connect\\n' >&2; printf '000'; exit 7 ;;",
                "esac",
                "",
            ].join("\n"), {mode});
        }
        const block = genShipPlanVerification().match(/```bash\n([\s\S]*?)\n```/)![1]!;
        return spawnSync(bash, ["-c", block], {
            encoding: "utf8",
            env: {...process.env, PATH: dir, LC_ALL: "C", LIVE_PORTS: livePorts?.join(" ") ?? "", EMPTY_REPLY_PORT: emptyReplyPort},
        });
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

describe("shared audit rules", () => {
    test("forwards all four completion placeholders", () => {
        const ctx = {skillName: "ship", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/"};
        expect(RESOLVERS.REVIEW_COMPLETION_AUDIT!({...ctx, skillName: "review"})).toBe(REVIEW);
        expect(RESOLVERS.SHIP_COMPLETION_AUDIT!(ctx).replace(/^> ?/gm, "")).toBe(SHIP);
        expect(RESOLVERS.SHIP_COMPLETION_GATE!(ctx)).toBe(SHIP_GATE);
        expect(RESOLVERS.SHIP_PLAN_VERIFICATION!(ctx)).toBe(genShipPlanVerification());
    });

    test.each(["review", "ship"] as const)("%s summary matches every example item", (mode) => {
        const output = genCompletionAudit(mode);
        const statuses = ["DONE", "PARTIAL", "NOT DONE", "CHANGED", "UNVERIFIABLE"];
        const rows = [...output.matchAll(/^\s*\[(DONE|PARTIAL|NOT DONE|CHANGED|UNVERIFIABLE)\]/gm)]
            .map((match) => match[1]);
        expect(rows.length).toBeGreaterThan(0);
        const counts = statuses.map((status) => rows.filter((row) => row === status).length);
        expect(output).toContain(
            `COMPLETION: ${counts[0]}/${rows.length} DONE · ${counts[1]} PARTIAL · ${counts[2]} NOT DONE · ${counts[3]} CHANGED · ${counts[4]} UNVERIFIABLE`,
        );
    });
    test("extracts at most fifty items in plan order", () => {
        for (const output of [REVIEW, SHIP]) {
            expect(output).toContain("**Cap:** Extract at most 50 items, **in the order they appear in the selected Plan** — first 50,");
            expect(output).toContain('append "Showing first 50 of N plan items." to the COMPLETION line');
        }
        expect(SHIP_GATE).toContain("Only report a pass if the entire plan was audited.");
    });

    test.each(["review", "ship"] as const)("%s checks file existence without treating it as content proof", (mode) => {
        const output = genCompletionAudit(mode);
        expect(output).toContain("Reuse current evidence for the named path.");
        expect(output).toContain("Use `[ -f <path> ]` only if existence is still unknown and the repository is accessible.");
        expect(output).toContain("If the item only requires a file to exist, mark it DONE when the file is present and NOT DONE when it is missing.");
        expect(output).toContain("If the sibling repo is unreachable, mark the item UNVERIFIABLE");
    });

    test.each(["review", "ship"] as const)("%s uses current contents or an applicable result to judge the required convention", (mode) => {
        const output = genCompletionAudit(mode);
        expect(output).toContain("a read-only validator that checks the named file and the required convention");
        expect(output).toContain("Run a multi-target validator once and use the result for each item.");
        expect(output).toContain("Use the current file contents or an existing result for that file and convention first. If that evidence is inconclusive");
        expect(output).toContain("If format is the only requirement, mark the item DONE when the file meets the convention, NOT DONE when it violates it, and UNVERIFIABLE when the evidence is inconclusive.");
        expect(output).toContain("If the item has other requirements, use this result only for the format requirement when classifying the whole item.");
    });

    test.each(["review", "ship"] as const)("%s distinguishes a missing deliverable from a partially delivered item", (mode) => {
        const output = genCompletionAudit(mode);
        expect(output).toContain("If removal is the only requirement, mark it DONE when the file is absent and NOT DONE when it is still present.");
        expect(output).toContain("Verify any remaining content or behavior separately.");
        expect(output).toContain("Use each check only for the requirement it covers. Then assign one status to the item as a whole:");
        expect(output).toMatch(/\*\*PARTIAL\*\* — .*README link was added but the required guide is missing/);
        expect(output).toMatch(/\*\*NOT DONE\*\* — .*none of the requested work was delivered/);
    });

    test.each(["review", "ship"] as const)("%s extracts P1 and P2 tasks, defers P3 and Non-goals, and skips a Plan without items", (mode) => {
        const output = genCompletionAudit(mode).replace(/\s+/g, " ");
        expect(output).toContain("Explicitly deferred items (\"Future:\", \"Out of scope:\", \"NOT in scope:\", \"P2:\", \"P3:\", \"P4:\") and Non-goals");
        expect(output).toContain("**Implementation Tasks priorities are not deferral labels.** Extract P1 and P2 tasks — both belong on this branch. Treat P3 tasks as deferred follow-ups.");
        expect(output).toContain("**No items found:** if the selected Plan contains no extractable actionable items, skip with: \"The selected Plan has no actionable items. Skipping the completion audit.\"");
    });

    test("uses the effective worktree evidence available to each audit", () => {
        for (const audit of [REVIEW, SHIP]) {
            expect(audit).toContain("**DIFF-VERIFIABLE** → Use the evidence already available for this worktree. Compare against the branch diff only if the item still requires it.");
        }
        expect(REVIEW).toContain("reuse Step 0's tracked diff and untracked file contents");
        expect(REVIEW).toContain("keep the parent's BLOCKED verdict and its N/A disposition for diff-dependent items");
        expect(SHIP).not.toContain("N/A disposition");
        const recordIndex = SHIP.indexOf("For each item, note the item text");
        const evidenceIndex = SHIP.indexOf("Use the patch and file contents");
        expect(recordIndex).toBeGreaterThan(-1);
        expect(recordIndex).toBeLessThan(evidenceIndex);
        expect(SHIP).toContain("Use the patch and file contents already available for this worktree. If they leave a Plan item unresolved, check the path named in the Plan or, if it names none, locate the relevant implementation or tests, including untracked files.");
        expect(SHIP).toContain("report the error and use any readable worktree evidence that settles the item. Mark only items that still need the missing evidence UNVERIFIABLE.");
    });

    test.each(["review", "ship"] as const)("%s treats an unresolved base as an unknown diff and leaves the next step to its gate", (mode) => {
        const output = genCompletionAudit(mode);
        expect(output).toContain("- `DIFF_BASE` EMPTY (base unresolvable) → the branch diff is UNKNOWN, not empty.");
        expect(output.replace(/\s+/g, " ")).toContain("classify each UNVERIFIABLE (not NOT DONE), and report it for the parent workflow's gate.");
    });
});

describe("review audit", () => {
    test("investigates gaps against the same resolved diff base", () => {
        expect(REVIEW).toContain("Reuse this target's merge-base result, tracked patch, and branch log, including an empty base or a failed read.");
        expect(REVIEW).toContain("If the evidence does not establish a cause, report the cause as unknown.");
        expect(REVIEW).toContain("Use the branch log and code already read");
    });

    test("shows one source in the example checklist", () => {
        const rows = REVIEW.split("COMPLETION AUDIT — source:")[1]!.split("```")[0]!;
        expect(rows).toContain("(plan)");
        expect(rows).not.toContain("(fallback)");
        expect(rows).toContain("src/routes/users.ts still serves over-limit requests");
        expect(SHIP).toContain("src/services/user.ts still fetches every repeated request from storage");
    });

    test("falls back to three intent sources without a Plan", () => {
        const fallback = REVIEW.split("### Extract from fallback sources")[1]!.split("### ")[0]!;
        expect(fallback).toContain("Reuse the commit messages, open TODO records related to this branch, and PR description from Scope Drift");
        expect(fallback).toContain("For any source not yet checked, follow Scope Drift's rules once");
        expect(fallback).toContain("keep missing sources and read errors without retrying them");
        expect(fallback).toContain("Keep each successful result even if another source fails.");
        expect(REVIEW).not.toContain("When the base is unknown, include a recent commit only if the evidence ties its work to this branch.");
        expect(fallback).toContain('"WIP", "tmp", "squash", "merge", "chore", "typo", "fixup"');
        expect(fallback).not.toMatch(/git log|parax-todos\.ts|gh pr view/);
        expect(REVIEW).toContain("Use the existing `PLAN_SNAPSHOT.body` and the selected Plan reference.");
        expect(REVIEW).toContain("**No Plan was selected** → source = FALLBACK");
        expect(REVIEW).toContain("Classify items and investigate gaps the same way for both sources.");
    });

    test("records fields for both sources before classification and reports the checklist before investigating gaps", () => {
        const headings = REVIEW.match(/^### .+$/gm)!;
        expect(headings).toEqual([
            "### Pick the intent source", "### Extract from the plan", "### Extract from fallback sources", "### Record each item",
            "### Verification Mode", "### Cross-Reference Against Diff", "### Output", "### Investigation Depth",
            "### Learnings Logging", "### Integration with Scope Drift Detection", "### Gate",
        ]);
        const fields = REVIEW.split("### Record each item")[1]!.split("### Verification Mode")[0]!;
        expect(fields).toContain("For both sources");
        expect(fields).toContain("The item text");
        expect(fields).toContain("CODE | TEST | MIGRATION | CONFIG | DOCS");
        expect(fields).toContain("Its source: `plan` or `fallback`");
    });

    test("skips the audit when no source has intent", () => {
        expect(REVIEW).toContain("If no usable intent remains, skip the audit and add nothing to the Verdict Gate:\n- If a source read failed, note that the audit was skipped without repeating the error already reported for that source.");
        expect(REVIEW).toContain('Otherwise print "No intent sources — skipping completion audit."');
    });

    test("logs learnings only for plan-sourced gaps", () => {
        expect(REVIEW).toContain("- Item source is `plan` → log a learning");
        expect(REVIEW).toContain("- Item source is `fallback` → do NOT log.");
        const learning = REVIEW.split("### Learnings Logging")[1]!.split("### Integration")[0]!;
        expect(learning.replace(/\s+/g, " ")).toContain("Exit zero confirms that the learning was saved. If logging fails, report the actual error, skip this optional record, and continue independent work with the results already obtained.");
        expect(learning).toContain('"insight":"parax-plan://<slug>/<plan_key>: Planned X but delivered Y","confidence":8,"source":"observed"}');
        expect(learning).toContain("In `insight`, give the selected Plan reference and the verified delivery gap on one line. Keep inferred causes in INVESTIGATION.");
        expect(learning).toContain("Use `files` only for actual repository paths. Omit it when none apply.");
        expect(learning).not.toContain("Use the existing Learning reader");
        expect(learning).not.toContain("STOP dependent steps");
    });

    test("defers through the shared add policy", () => {
        for (const audit of [REVIEW, SHIP_GATE]) {
            expect(audit).toContain(genTodosPolicy("add"));
            const beforeAdd = audit.split(genTodosPolicy("add"))[0]!;
            expect(beforeAdd).toContain("Choosing B is the Add decision for the listed items.");
            expect(beforeAdd).toContain("within the caller's write permissions");
        }
    });

    test("asks only about verified high-impact gaps in the selected Plan", () => {
        const output = REVIEW.replace(/\s+/g, " ");
        expect(output).toContain("Use A / B / C only for a verified HIGH-impact gap between the selected Plan and the work delivered, and only if it still needs a decision.");
        expect(output).toContain("For a fallback item, report the source, gap, and impact in Scope Check and continue without asking for a decision or creating a P1 TODO.");
        expect(output).toContain("A mismatch with an inferred item or the first 50 Plan items alone is not evidence of scope creep.");
        expect(output).not.toContain("surface a confirmation prompt");
        expect(output).toContain("For each UNVERIFIABLE item, name the specific manual check the user must perform; do not confirm UNVERIFIABLE items one by one in review.");
        const scopeCheck = REVIEW.split("Scope Check: [")[1]?.split("```")[0];
        expect(output).toContain("Keep an explicit direct requirement selected by the parent as the governing intent");
        expect(scopeCheck).toContain("Intent: <the governing requirement from Scope Drift>");
        expect(scopeCheck).toContain("Source: [plan | fallback");
        expect(scopeCheck).toContain("Plan: <Plan reference>");
        expect(scopeCheck).toContain("[If PARTIAL or NOT DONE: list each item, its source tag, what is missing and what the investigation found; for a HIGH-impact gap, explain what breaks or degrades]");
        expect(scopeCheck).toContain("[If UNVERIFIABLE: list each item, its source tag and the specific manual check it needs]");
        expect(scopeCheck).toContain("[If scope creep: name each change and cite the evidence that places it outside the known scope]");
        expect(output).toContain("A) Stop and implement the missing items now, B) Continue anyway — record each as a P1 TODO in TODOS.md, C) Note in Scope Check that these items were intentionally dropped.");
        expect(output).toContain("Cite the selected Plan in `Context` and use it when forming the stable source key");
    });
});

describe("ship audit", () => {
    test("leaves questions and TODO writes out of the read-only audit", () => {
        expect(SHIP).not.toMatch(/### Gate Logic|AskUserQuestion|parax-todos\.ts|handle it through the gate below/);
    });

    test("reads only the frozen Plan", () => {
        expect(SHIP).toContain("**Use the frozen plan from the parent workflow.**");
        expect(SHIP).toContain("**Plan UNREADABLE** (permissions, encoding, parse failure) → do NOT emit a count object.");
        expect(SHIP).toContain("Use `PLAN_SNAPSHOT.body`");
        expect(SHIP).toContain('parax-plan.ts" read-published "$PLAN_PATH"');
        expect(SHIP).not.toContain("Read only that file");
        expect(SHIP).not.toContain("Extract from fallback sources");
    });

    test("leaves independent CASE verification to Step 9 without counting it twice", () => {
        expect(SHIP).toContain("independent CASE artifact belonging to this exact Plan");
        expect(SHIP).toContain("Do not read an embedded CASE report");
        expect(SHIP).toContain("the same scenarios again in this completion audit");
    });

    test("defers NOT DONE items as P1 TODOs through the shared add policy and lists them in the PR", () => {
        const output = SHIP_GATE.replace(/\s+/g, " ");
        expect(output).toContain("B) Ship anyway — defer: record each deferred item as a P1 TODO through the shared add policy below, with \"Deferred from plan: {Plan reference}\" in its `Context`, and list each deferred item in the PR body under `## Plan Completion`.");
        expect(SHIP_GATE).toContain(genTodosPolicy("add"));
        expect(output).toContain("Any N → STOP and list the items that were not done.");
        expect(output).toContain("with each Y's evidence and each D as intentionally dropped.");
    });

    test("confirms UNVERIFIABLE items one at a time and lists more than five before choosing how", () => {
        const output = SHIP_GATE.replace(/\s+/g, " ");
        expect(output).toContain("For individual confirmation, ask about each remaining item one at a time and name its specific manual check: Y) Confirmed done");
        expect(output).toContain("more than 5 UNVERIFIABLE items still need manual confirmation, list those items by number first, then ask whether to (1) confirm each individually (default and recommended), (2) stop and reduce scope, or (3) explicitly accept blanket confirmation with a warning");
    });

    test("orders the four gates", () => {
        const positions = [
            "1. **Any NOT DONE items**",
            "2. **Any UNVERIFIABLE items**",
            "3. **At least one PARTIAL item and no NOT DONE or UNVERIFIABLE items:** note what remains incomplete in the PR body and continue.",
            "4. **All DONE or CHANGED:**",
        ].map((label) => SHIP_GATE.indexOf(label));
        expect(SHIP_GATE).toContain("Only the parent workflow applies these gates");
        expect(SHIP_GATE.slice(0, positions[0])).toContain("its `COMPLETION` line unchanged under `## Plan Completion`");
        expect(SHIP_GATE).toContain("Reuse a decision or manual confirmation that still applies to the same item and evidence.");
        expect(SHIP_GATE).not.toContain("N) Not done — treat as NOT DONE and re-enter gate 1");
        expect(SHIP_GATE).not.toContain("never blanket-confirm");
        expect(positions.every((position) => position > -1)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });

    test("verifies only this round's Plan items through read-only QA", () => {
        const output = genShipPlanVerification().replace(/\s+/g, " ");
        expect(output).toContain("the Success Criteria, the **Verify** line of every P1 and P2 task in `## Implementation Tasks`, and checks from verification or testing sections such as `## Verification`. Include expected outcomes even when no action is specified.");
        expect(output).toContain("Elsewhere in the Plan, include an address, page or action only when it is part of a verification step. Leave out explicitly deferred items, Non-goals, and P3 follow-up tasks.");
        expect(output).toContain('Reuse the snapshot for this `PLAN_PATH`; if the Plan is unreadable, report the actual reason and skip Step 8.1 with `verification_result: "skipped"`.');
        expect(output).toContain("No verification items → skip with \"No verification steps found in plan — skipping auto-verification.\"");
        expect(output).toContain("Read `${PARAX_ROOT}/skills/qa-only/SKILL.md`. If it cannot be read, skip with \"Could not load /parax-qa-only — skipping plan verification.\"");
        expect(output).toMatch(/Run only the Plan verification items\.[^.]*without fixing issues or expanding into a whole-site check/);
        expect(output).toContain("Include the actual read error in the skip reason.");
    });

    test.each([["claude", "CLAUDE.md"], ["codex", "AGENTS.md"], ["agy", "AGENTS.md"]] as const)("%s names only its own project instructions", (name, file) => {
        const host = getHostConfig(name);
        const text = applyPathRewrites(renderTemplate("{{SHIP_PLAN_VERIFICATION}}", "ship", host), host);
        expect(text.match(/(?:CLAUDE|AGENTS)\.md/g)).toEqual([file]);
    });

    test("hands a port candidate to QA-only intake before using it for a page", () => {
        const output = genShipPlanVerification();
        expect(output.match(/^#{2,3} .+$/gm)).toEqual([
            "## Step 8.1: Plan Verification",
            "### 1. Collect the verification items",
            "### 2. Find page targets",
            "### 3. Run the checks with qa-only",
            "### 4. Handle the results",
            "### 5. Report in the PR and ledger",
        ]);
        const [, , targets, intake] = output.split(/^### \d+\. .+$/m);
        expect(targets).toMatch(/confirmed target[\s\S]*project instructions[\s\S]*2\. The Plan:[\s\S]*3\. Common local ports/);
        expect(targets).toMatch(/`DEV_SERVER`[^.]*candidate for step 3/);
        expect(targets).toMatch(/`NO_SERVER`[\s\S]*only the checks that needed the probe[\s\S]*actual error/);
        expect(targets).toContain("If no checks remain, go straight to step 5");
        expect(intake).toMatch(/only remaining checks depend on the candidate[\s\S]*qa-only\/SKILL\.md/);
        expect(intake).toMatch(/qa-only intake[\s\S]*platform and base branch from Ship Step 1[\s\S]*standalone base-branch detection/);
        expect(intake).toMatch(/belongs to this project and the check is permitted[\s\S]*ask once[\s\S]*confirmed address[\s\S]*relative paths/);
        expect(intake).toMatch(/unconfirmed or belongs elsewhere[\s\S]*only its dependent checks[\s\S]*independent commands and checks with their own targets/);
    });

    test("the generated port probe distinguishes a connection refusal from a probe failure", () => {
        expect(probePorts([])).toMatchObject({status: 0, stdout: "NO_SERVER\n", stderr: ""});
        expect(probePorts(["8080", "5173"])).toMatchObject({status: 0, stdout: "DEV_SERVER: http://localhost:8080 (200)\n", stderr: ""});
        expect(probePorts(null)).toMatchObject({status: 127, stdout: "", stderr: expect.stringContaining("curl: command not found")});
        expect(probePorts([], "", 0o644)).toMatchObject({status: 126, stdout: "", stderr: expect.stringContaining("/curl: Permission denied")});
        const diagnostic = expect.stringContaining("curl: (52) Empty reply from server");
        expect(probePorts([], "3000")).toMatchObject({status: 52, stdout: "", stderr: diagnostic});
        expect(probePorts(["8080"], "3000")).toMatchObject({status: 0, stdout: "DEV_SERVER: http://localhost:8080 (200)\n", stderr: diagnostic});
    });

    test("asks on a failure and records pass, fail, or skipped", () => {
        const output = genShipPlanVerification().replace(/\s+/g, " ");
        expect(output).toContain("A) Fix the failures before shipping (recommended when functionality is broken) B) Ship anyway and list the known issues in the PR (recommended when the failures are cosmetic)");
        expect(output).toContain("Reuse a decision that still applies to the same failure; otherwise ask:");
        const prSummary = output.split("### 5.")[1];
        expect(prSummary).toMatch(/If verification ran[^.]*N PASS, M FAIL, K SKIPPED/);
        expect(prSummary).toMatch(/each unverified Plan item once in K[\s\S]*QA UNVERIFIED[\s\S]*skipped checks[\s\S]*another check failed/);
        expect(prSummary).toContain("If the whole step was skipped, report why.");
        expect(output).toContain("- any FAIL → `\"fail\"`; - no FAIL, but an applicable item was not verified, or nothing ran → `\"skipped\"`; - every applicable item PASS → `\"pass\"`.");
    });
});

describe("generated merge-base command", () => {
    test.each(["main", "release(qa)", "missing-base"])("reports the base or its failure for %s", (base) => {
        const unresolved = base === "missing-base";
        const repo = mkdtempSync(join(tmpdir(), "parax-completion-base-"));
        try {
            const env = {...process.env, BASE_BRANCH: base, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
                GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"};
            const setup = spawnSync("bash", ["-c", "git init -q -b main && git commit -q --allow-empty -m 'base commit' && git checkout -q -b feature && git commit -q --allow-empty -m 'feature commit'"], {cwd: repo, env, encoding: "utf8"});
            expect(setup.status, setup.stderr).toBe(0);
            if (base === "release(qa)") {
                const branch = spawnSync("git", ["branch", base, "main"], {cwd: repo, env, encoding: "utf8"});
                expect(branch.status, branch.stderr).toBe(0);
            }
            if (!unresolved) {
                const tag = spawnSync("git", ["tag", base, "HEAD"], {cwd: repo, env, encoding: "utf8"});
                expect(tag.status, tag.stderr).toBe(0);
                const remoteTag = spawnSync("git", ["tag", `origin/${base}`, "HEAD"], {cwd: repo, env, encoding: "utf8"});
                expect(remoteTag.status, remoteTag.stderr).toBe(0);
            }
            const baseBlock = REVIEW.split("### Cross-Reference Against Diff")[1]?.match(/```bash\n([\s\S]*?)```/)?.[1];
            expect(baseBlock).toBeDefined();
            const lookup = spawnSync("bash", ["-c", baseBlock!], {cwd: repo, env, encoding: "utf8"});
            expect(lookup.status, lookup.stderr).toBe(0);
            let expectedBase = "";
            if (!unresolved) {
                const revision = spawnSync("git", ["rev-parse", "refs/heads/main"], {cwd: repo, env, encoding: "utf8"});
                expect(revision.status, revision.stderr).toBe(0);
                expectedBase = revision.stdout.trim();
            }
            expect(lookup.stdout.trimEnd()).toBe(`DIFF_BASE:${expectedBase ? ` ${expectedBase}` : ""}`);
            if (unresolved) {
                expect(lookup.stderr).toContain("missing-base");
                expect(lookup.stderr).toContain("git merge-base failed (exit 128)");
            } else {
                expect(lookup.stderr).toBe("");
            }
        } finally {
            rmSync(repo, {recursive: true, force: true});
        }
    });
});


test("preserves learning log arguments and input with a spaced installation path", () => {
    const root = mkdtempSync(join(tmpdir(), "parax-completion-paths-"));
    try {
        const block = [...REVIEW.matchAll(/```bash\n([\s\S]*?)```/g)]
            .find((match) => match[1]!.includes("parax-learning.ts"))![1]!;
        const template = block.match(/<<'JSON'\n([^\n]+)\nJSON\b/);
        expect(template).not.toBeNull();
        const record = JSON.parse(template![1]!);
        record.insight = `Planned a reader's "quick start" but delivered only a draft`;
        record.files = ["plans/Reader's Guide.md"];
        const serialized = JSON.stringify(record);
        const command = block.replace(template![1]!, () => serialized);
        for (const name of ["runtime", "runtime with spaces"]) {
            const runtime = join(root, name);
            mkdirSync(join(runtime, "bin"), {recursive: true});
            writeFileSync(join(runtime, "bin", "parax-learning.ts"), "console.log(JSON.stringify({args:process.argv.slice(2),input:await Bun.stdin.text()}));\n");
            const result = spawnSync("bash", ["-c", command], {
                cwd: root,
                env: {...process.env, HOME: root, TMPDIR: root, PARAX_ROOT: runtime},
                input: "",
                encoding: "utf8",
                timeout: 10000,
            });
            expect(result.status, result.stderr).toBe(0);
            const observed = JSON.parse(result.stdout);
            expect(observed.args).toEqual(["log"]);
            expect(observed.input).toBe(`${serialized}\n`);
        }
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});


test.each(["invalid JSON", "database write failure"] as const)("keeps prior learnings and continues an independent command after %s", (failure) => {
    const home = mkdtempSync(join(tmpdir(), "parax-audit-learning-"));
    try {
        const root = join(import.meta.dir, "..");
        const runtime = join(home, "runtime with spaces");
        symlinkSync(root, runtime, process.platform === "win32" ? "junction" : "dir");
        const env: Record<string, string | undefined> = {...process.env, HOME: home, TMPDIR: home, PARAX_ROOT: runtime, PARAX_PROJECT_SLUG: "fixture"};
        delete env.PARAX_STATE_ROOT;
        const command = [...REVIEW.matchAll(/```bash\n([\s\S]*?)```/g)]
            .find((match) => match[1]!.includes("parax-learning.ts"))![1]!
            .replace("<kebab-summary>", "retained-learning");
        const saved = spawnSync("bash", ["-c", command], {cwd: home, env, encoding: "utf8"});
        expect(saved.status, saved.stderr).toBe(0);
        const state = join(home, ".parax");
        /**
         * 读取当前项目的完整经验记录
         */
        const learnings = () => withProjectRead(state, "fixture", (db, projectId) =>
            db.query("SELECT * FROM parax_learnings WHERE project_id = ?").all(projectId));
        const before = learnings();
        expect(before).toEqual([expect.objectContaining({topic_key: "plan-delivery-gap-retained-learning"})]);
        let failedCommand = command;
        if (failure === "invalid JSON") {
            const input = command.match(/^({.+})$/m)![1]!;
            failedCommand = command.replace(input, input.slice(0, -1));
        } else {
            withParaxDb(state, db => db.run("CREATE UNIQUE INDEX reject_repeat ON parax_learnings(project_id, category, topic_key)"));
        }
        const result = spawnSync("bash", ["-c", `${failedCommand}\nlog_status=$?\nprintf '%s\\n' INDEPENDENT_STEP\nexit "$log_status"`], {cwd: home, env, encoding: "utf8"});
        expect(result.status).toBeGreaterThan(0);
        expect(result.stderr).toContain(failure === "invalid JSON" ? "learning: invalid JSON"
            : "UNIQUE constraint failed: parax_learnings.project_id, parax_learnings.category, parax_learnings.topic_key");
        expect(learnings()).toEqual(before);
        expect(result.stdout).toContain("INDEPENDENT_STEP");
    } finally {
        rmSync(home, {recursive: true, force: true});
    }
});
