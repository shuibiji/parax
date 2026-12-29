/**
 * @fileoverview 核对独立评审与发布前评审写入账本的字段和省略条件
 */
import {expect, test} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {join} from "node:path";

test.each([
    {file: "skills/review/SKILL.md", heading: "## Step 4 — Verdict + log", start: "Set `REVIEW_RECORD`", end: "Use the writer's actual"},
    {file: "skills/ship/sections/pre-merge-review.md", heading: "10. Persist the review result", start: "```bash", end: "Save the review output"},
])("$file supplies the review schema and its conditional evidence", ({file, heading, start, end}) => {
    const section = readFileSync(join(import.meta.dir, "..", file), "utf8").split(heading)[1];
    expect(section).toBeDefined();
    const from = section!.indexOf(start);
    const to = section!.indexOf(end);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThan(from);
    const writer = section!.slice(from, to);
    const ship = file.startsWith("skills/ship/");
    const command = '| bun "${PARAX_ROOT}/bin/parax-review-log.ts" write';
    expect(writer).toContain(ship ? command : `"$REVIEW_RECORD" ${command}`);
    const input = ship ? writer.match(/echo '([^'\n]+)' \| bun/)?.[1] : writer.split("```bash")[0];
    expect(input).toBeDefined();
    expect(input).not.toMatch(/\b(?:ts|commit)\b/);
    expect(input).toMatch(/(?:^|[{,\s`])"?type"?:"review"/);
    for (const field of ["plan", "status", "issues_found", "critical", "informational", "quality_score",
        "checklists", "findings", "cases", "qa_run_id", "qa_result", "qa_current"]) {
        expect(input, field).toMatch(ship ? new RegExp(`"${field}":`) : new RegExp(`\\b${field}\\b`));
    }
    if (ship) {
        const parsed = JSON.parse(input!.replace("<basename|none>", "none").replace("clean|issues_found", "clean")
            .replace(/\bN\b/g, "0").replace("SCORE", "10").replace("CHECKLISTS_JSON", '{"tests":{"dispatched":true,"findings":0,"critical":0,"informational":0}}')
            .replace("FINDINGS_JSON", '[{"action":"fixed","confidence":8}]').replace("CASES_JSON", '[{"id":"case-1","implemented":true,"asserted":true}]')
            .replace("<run-id|not_attached>", "not_attached").replace("PASS|FAIL|UNVERIFIED|NOT_APPLICABLE", "NOT_APPLICABLE").replace("QA_CURRENT", "false"));
        expect(parsed.type).toBe("review");
        expect(parsed.via).toBe("ship");
        expect("ts" in parsed).toBe(false);
        expect("commit" in parsed).toBe(false);
        const home = mkdtempSync(join(tmpdir(), "ship-review-schema-"));
        try {
            const receipt = execFileSync(process.execPath, [join(import.meta.dir, "../bin/parax-review-log.ts"), "write"], {
                input: JSON.stringify(parsed), encoding: "utf8", env: {...process.env, HOME: home, PARAX_STATE_ROOT: home},
            });
            const parsedReceipt = JSON.parse(receipt);
            expect(parsedReceipt.ledgerPath).toBe(join(home, "parax.db"));
            expect(parsedReceipt.records).toContainEqual(expect.objectContaining(parsed));
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    } else {
        expect(input).toContain("`issues_found` = remaining `critical + informational`");
        expect(input).not.toMatch(/\bvia\b/);
        expect(input).toContain('`status:"clean"` for zero remaining or `"issues_found"` otherwise');
        const home = mkdtempSync(join(tmpdir(), "standalone-review-schema-"));
        try {
            const root = join(import.meta.dir, "..");
            const repo = join(home, "repo");
            const env = {...process.env, HOME: home, PARAX_STATE_ROOT: join(home, "state")};
            execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", root, repo], {env});
            const review = {type: "review", status: "clean", issues_found: 0, critical: 0, informational: 0, plan: "none", quality_score: 10};
            const args = [join(root, "bin/parax-review-log.ts"), "write"];
            const good = spawnSync(process.execPath, args, {cwd: repo, env, encoding: "utf8", input: JSON.stringify(review)});
            expect(good.status, good.stderr).toBe(0);
            const parsedReceipt = JSON.parse(good.stdout);
            expect(parsedReceipt.ledgerPath).toBe(join(home, "state", "parax.db"));
            expect(parsedReceipt.records).toContainEqual(expect.objectContaining(review));
            const bad = spawnSync(process.execPath, args, {cwd: repo, env, encoding: "utf8", input: JSON.stringify({...review, status: "blocked"})});
            expect(bad.status).toBe(1);
            expect(bad.stderr).toContain("review status must be one of: clean, issues_found");
        } finally {
            rmSync(home, {recursive: true, force: true});
        }
    }
    const rules = writer.replace(/\s+/g, " ");
    expect(rules).toMatch(ship ? /no checklist was attempted and there is no error.*?omit `checklists`/ : /`checklists` dispatch statistics, omit when no round ran/);
    expect(rules).toMatch(ship ? /`findings` = array[^.]+\. Include it only when there are actual actions/ : /Include `findings` only for actual actions/);
    expect(rules).toMatch(/`cases`.*?Omit the whole field (?:when CASE is absent or ship is standalone|for absence or unavailable evidence)/);
    expect(rules).toMatch(/not_attached\s*\/\s*NOT_APPLICABLE\s*\/\s*false` only (?:when no run was selected|for no selection)/);
    expect(rules).toMatch(ship ? /If a required read fails, omit all three QA fields/ : /is all or none:.*?Omit the group when selected evidence cannot be obtained/);
});
