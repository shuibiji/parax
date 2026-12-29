/**
 * @fileoverview 核对 Autoplan 批量评审输入和独立 Case 记账的职责
 */
import {expect, test} from "bun:test";
import {chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";

const template = readFileSync(join(import.meta.dir, "../skills/autoplan/SKILL.md.tmpl"), "utf8");

test("the review batch example supplies all seven requirement fields without a Case object", () => {
    const batch = template.slice(template.indexOf("### 4.4 Record real phase results"), template.indexOf("### 4.5"));
    const input = JSON.parse(batch.match(/```json\n([\s\S]*?)\n```/)![1]!);
    expect(Object.keys(input)).toEqual(["planReview", "planReviewVoice", "designReview", "engineeringReview", "engineeringReviewVoice"]);
    expect(Object.keys(input.planReview)).toEqual(["unresolved", "critical_gaps", "issues_found", "mode", "scope_proposed", "scope_accepted", "scope_deferred"]);
    expect(Object.keys(input.engineeringReview)).toEqual(["status", "unresolved", "issuesFound", "criticalGaps", "mode"]);
    expect(batch).toContain("`clean` or `issues_found` and `visualStatus` of `pass`, `fail`, `unchecked` or `unavailable`");
    expect(batch).toContain("`unresolved <= issuesFound`");
    expect(batch).toContain("`fail` requires `issues_found`");
    expect(batch).toContain("`SCOPE_EXPANSION`, `SELECTIVE_EXPANSION`, `HOLD_SCOPE` or `SCOPE_REDUCTION`; the last two require all three scope counts to be zero");
    expect(batch).toContain("`FULL_REVIEW` or `SCOPE_REDUCED`");
    expect(batch).toContain("otherwise `issues_open`. `issuesFound` includes fixed issues");
    expect(batch).toContain("status (`clean` or `issues_found`), `issues_found`");
    expect(input.designReview).toBeNull();
    expect(template).toContain('`plan-case-review` main record with `via:"autoplan"`');
    expect(template).toContain('render-report "$PLAN_FILE" --review plan-eng-review');
});

test("checks exit conditions before leaving plan mode and saving pending TODOs", () => {
    const gate = template.indexOf("{{EXIT_PLAN_MODE_GATE}}");
    const next = template.indexOf("## Next Steps");
    expect(next).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(next);
    expect(template.indexOf("After the exit checks pass, leave plan mode using this host's completion rules. Then save only the permitted pending TODOs, using their original inputs.")).toBeGreaterThan(gate);
});

test.each([
    ["AUTOPLAN_REVIEW_INPUT", "autoplan-review", template],
    ["APPROVED_MOCKUPS_INPUT", "approved-mockups", readFileSync(join(import.meta.dir, "../skills/plan-design-review/sections/review-sections.md.tmpl"), "utf8")],
] as const)("reserves a private JSON input for %s", (key, prefix, text) => {
    const script = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].find(match => match[1]!.includes(`${key}=$(`))![1]!;
    const root = mkdtempSync(join(tmpdir(), "review inputs-"));
    const dir = join(root, "tmp");
    const env = {...process.env, HOME: root, TMPDIR: root, PARAX_STATE_ROOT: root};
    try {
        const paths = [];
        for (let i = 0; i < 2; i++) {
            const result = Bun.spawnSync(["bash", "-c", script], {env});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const path = result.stdout.toString().trim().slice(key.length + 1);
            expect(result.stdout.toString()).toBe(`${key}=${path}\n`);
            expect(dirname(path)).toBe(dir);
            expect(basename(path)).toStartWith(`${prefix}.`);
            expect(basename(path).slice(prefix.length + 1)).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.json$/);
            expect(statSync(path).mode & 0o777).toBe(0o600);
            expect(readFileSync(path, "utf8")).toBe("");
            paths.push(path);
            writeFileSync(path, "saved");
        }
        expect(paths[1]).not.toBe(paths[0]);
        expect(readFileSync(paths[0]!, "utf8")).toBe("saved");
        expect(script).toMatch(/^writeFileSync\(path, "", \{flag: "wx", mode: 0o600}\);$/m);
        chmodSync(dir, 0o555);
        const denied = Bun.spawnSync(["bash", "-c", script], {env});
        chmodSync(dir, 0o755);
        expect(denied.exitCode).not.toBe(0);
        expect(denied.stdout.toString()).toBe("");
        expect(denied.stderr.toString()).not.toBe("");
    } finally {
        rmSync(root, {recursive: true, force: true});
    }
});
