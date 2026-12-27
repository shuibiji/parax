/**
 * @fileoverview 验证生成 Skill 和类型化 Autoplan 写入器的评审台账契约
 */
import {beforeAll, describe, test, expect} from "bun:test";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");

interface WriteSite {
    file: string;
    type: string;
    keys: Set<string>;
    payload: string;
    command: string;
}

/**
 * 收集生成 Skill 中的台账写入点
 * @returns 台账写入点
 */
function writeSites(): WriteSite[] {
    const sites: WriteSite[] = [];
    for (const rel of [...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT})].sort()) {
        readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((line) => {
            if (!/parax-review-log\.ts"? write(?:\s|$)/.test(line)) {
                return;
            }
            const payload = line.match(/(?:echo|printf '%s')\s+'(\{.*?\})'/)?.[1];
            const type = payload?.match(/"type"\s*:\s*"([^"]+)"/)?.[1];
            if (!payload || !type) {
                return;
            }
            const keys = new Set([...payload.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)].map((m) => m[1]!));
            sites.push({
                file: rel,
                type,
                keys,
                payload,
                command: line.trim(),
            });
        });
    }
    return sites;
}

/**
 * 通过正式计划和台账命令读取各类型化写入器的回执
 */
function boundWriteSites(): WriteSite[] {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "review"});
    try {
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")};
        const plan = publishCasePlan(ROOT, fx.root, env, "Verify the checkout.", "Payment is available.");
        const primary = {unresolved: 0, critical_gaps: 0, issues_found: 1, mode: "HOLD_SCOPE",
            scope_proposed: 0, scope_accepted: 0, scope_deferred: 0};
        const voice = {status: "clean", source: "unavailable", consensusConfirmed: 0, consensusDisagree: 0};
        const inputPath = join(fx.root, "autoplan-input.json");
        writeFileSync(inputPath, JSON.stringify({planReview: primary, planReviewVoice: voice,
            designReview: {status: "clean", unresolved: 0, issuesFound: 1, visualStatus: "pass"},
            engineeringReview: {status: "clean", unresolved: 0, issuesFound: 1, criticalGaps: 0, mode: "FULL_REVIEW"},
            engineeringReviewVoice: voice}));
        const sites: WriteSite[] = [];
        for (const [command, args, input] of [
            ["write-autoplan", [plan, inputPath], null],
            ["write-plan-review", [plan], {planReview: primary, outsideVoice: {source: "codex-only", findings: 0, consensus_confirmed: 0, consensus_disagree: 0}}],
            ["write-plan-design-review", [plan], {planDesignReview: {initial_score: 6, overall_score: 8, unresolved: 0, decisions_made: 1}}],
            ["write-design-outside-voices", [], {designOutsideVoices: {status: "clean", source: "codex-only"}}],
            ["write-design-outside-voices", [plan], {designOutsideVoices: {status: "clean", source: "codex-only"}}],
        ] as const) {
            const result = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-review-log.ts"), command, ...args], {
                cwd: fx.root, env, stdin: input ? Buffer.from(JSON.stringify(input)) : "ignore", stdout: "pipe", stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            const receipt = JSON.parse(result.stdout.toString()) as {ledgerPath: string; records: Array<Record<string, unknown>>};
            for (const {ts, commit, ...record} of receipt.records) {
                expect(ts).toBeString();
                expect(commit).toBeString();
                if (record.plan !== undefined) {
                    expect(record.plan).toBe(basename(plan));
                }
                sites.push({file: `${command} receipt`, command, type: String(record.type), keys: new Set(Object.keys(record)), payload: JSON.stringify(record)});
            }
        }
        return sites;
    } finally {
        fx.cleanup();
    }
}

const sites = writeSites();
beforeAll(() => {
    sites.push(...boundWriteSites());
});

/**
 * 筛选指定类型的台账写入点
 * @param type 台账类型
 * @returns 匹配的写入点
 */
const forType = (type: string): WriteSite[] => sites.filter((site) => site.type === type);

/**
 * 断言台账写入点包含必需字段
 * @param site 台账写入点
 * @param required 必需字段
 */
function expectFields(site: WriteSite, required: string[]): void {
    for (const field of required) {
        expect(site.keys.has(field), `${site.file} is missing ${field}`).toBe(true);
    }
}

describe("generated Review Ledger records", () => {
    test("discovers literal producers and typed writer records", () => {
        expect(sites.length).toBeGreaterThanOrEqual(14);
        expect(new Set(sites.map((s) => s.type))).toEqual(new Set([
            "plan-review",
            "plan-design-review",
            "plan-eng-review",
            "plan-case-review",
            "autoplan-voices",
            "outside-voice",
            "adversarial-review",
            "design-outside-voices",
            "design-review-lite",
            "review",
            "ship",
        ]));
    });

    test("writer-owned common fields stay out of every producer payload", () => {
        for (const site of sites) {
            expectFields(site, ["type", "status"]);
            for (const field of ["ts", "commit"]) {
                expect(site.keys.has(field), `${site.file} supplies writer-owned ${field}`)
                    .toBe(false);
            }
        }
    });

    test("standalone and Autoplan review records retain scope and binding", () => {
        const planReview = forType("plan-review");
        const autoplan = planReview.filter((site) => site.payload.includes('"via":"autoplan"'));
        const standalone = planReview.filter((site) => !site.keys.has("via"));
        expect(planReview.length).toBeGreaterThanOrEqual(2);
        for (const site of planReview) {
            expectFields(site, ["plan", "issues_found", "unresolved"]);
        }
        expect(autoplan.length, "plan-review lacks the Autoplan source").toBeGreaterThan(0);
        for (const site of autoplan) {
            expectFields(site, ["critical_gaps", "mode", "scope_proposed", "scope_accepted", "scope_deferred"]);
        }
        expect(standalone.length, "plan-review lacks a standalone record").toBeGreaterThan(0);
        for (const site of standalone) {
            expectFields(site, [
                "critical_gaps", "mode", "scope_proposed", "scope_accepted", "scope_deferred",
            ]);
        }

        const engineering = forType("plan-eng-review");
        expect(engineering.length).toBeGreaterThanOrEqual(2);
        for (const site of engineering) {
            expectFields(site, [
                "plan", "issues_found", "unresolved", "critical_gaps", "mode",
            ]);
            expect(site.keys.has("design_review_run_id")).toBe(false);
            expect(site.keys.has("approved_mockup_run_ids")).toBe(false);
        }
        expect(engineering.some((site) => site.payload.includes('"via":"autoplan"')),
            "plan-eng-review lacks the Autoplan source").toBe(true);
        expect(engineering.some((site) => !site.keys.has("via")),
            "plan-eng-review lacks a standalone record").toBe(true);
    });

    test("plan-design-review records are plan-bound without design run IDs", () => {
        const matching = forType("plan-design-review");
        expect(matching.length).toBeGreaterThanOrEqual(2);
        for (const site of matching) {
            expectFields(site, site.keys.has("via")
                ? ["plan", "issues_found", "unresolved", "visual_status"]
                : ["plan", "initial_score", "overall_score", "unresolved", "decisions_made"]);
            expect(site.keys.has("design_review_run_id")).toBe(false);
            expect(site.keys.has("approved_mockup_run_ids")).toBe(false);
        }
        expect(matching.some((site) => site.payload.includes('"via":"autoplan"'))).toBe(true);
        expect(matching.some((site) => !site.keys.has("via"))).toBe(true);
    });

    test("full and lite Design reviews keep separate ownership and evidence fields", () => {
        const full = forType("design-review");
        expect(full).toHaveLength(0);
        const fullReport = readFileSync(join(ROOT, "skills/design-review/sections/report-and-followup.md"), "utf8");
        expect(fullReport).toContain("audit report-finalize");
        expect(fullReport).toContain("`reportPath`, full report, PR Summary and `indexPath`");
        const voices = forType("design-outside-voices");
        expect(voices).toHaveLength(2);
        expect(voices.filter((site) => site.keys.has("plan"))).toHaveLength(1);
        for (const site of voices) {
            expectFields(site, ["status", "source"]);
        }

        const lite = forType("design-review-lite");
        expect(lite).toHaveLength(1);
        expectFields(lite[0]!, [
            "frontend_files", "findings", "mechanical_issues", "unresolved_visual_recommendations",
        ]);
        expect(lite[0]!.keys.has("plan")).toBe(false);
        expect(lite[0]!.keys.has("audit_id")).toBe(false);
        expect(lite[0]!.keys.has("report_path")).toBe(false);
    });

    test("QA records preserve run authority and the optional Plan placeholder", () => {
        for (const [owner, section, absence] of [
            ["qa", "report-and-todos", "omit the whole pair otherwise"],
            ["qa-only", "execute-and-report", "Omit `plan` entirely for standalone"],
        ] as const) {
            const text = readFileSync(join(ROOT, `skills/${owner}/sections/${section}.md`), "utf8");
            expect(text).toContain(`"owner":"${owner}"`);
            expect(text).toContain('"type":"qa"');
            for (const field of ["plan", "status", "run_id", "qa_result", "unverified", "current"]) {
                expect(text).toContain(`"${field}"`);
            }
            expect(text).toContain(absence);
            expect(text).toContain('parax-review-log.ts" write');
        }
    });

    test("planning Outside Voice records carry a Plan while branch audits do not", () => {
        const adversarial = forType("adversarial-review");
        expect(adversarial.length).toBeGreaterThan(0);
        for (const site of adversarial) {
            expectFields(site, ["source"]);
            expect(site.keys.has("plan"), `${site.file} branch records must not include plan`)
                .toBe(false);
        }

        const outside = forType("outside-voice");
        expect(outside.length).toBeGreaterThanOrEqual(3);
        for (const site of outside) {
            expectFields(site, ["source", "phase", "consensus_confirmed", "consensus_disagree"]);
            const planningReview = ["plan-review", "plan-eng-review", "plan-case-review"]
                .some((phase) => site.payload.includes(`"phase":"${phase}"`));
            if (planningReview) {
                expectFields(site, ["plan", "findings"]);
            } else {
                expect(site.keys.has("plan"), `${site.file} branch records must not include plan`)
                    .toBe(false);
                expect(site.keys.has("findings"), `${site.file} branch records must not include findings`)
                    .toBe(false);
            }
        }
        expect(outside.filter((site) => site.payload.includes('"phase":"plan-review"')))
            .toHaveLength(1);
    });

    test("generated engineering outside voice writes a Plan-bound record", () => {
        const matching = forType("outside-voice")
            .filter((site) => site.command.startsWith("echo ") && site.payload.includes('"phase":"plan-eng-review"'));
        expect(matching.map((site) => site.file).sort()).toEqual([
            "skills/plan-eng-review/sections/review-sections.md",
        ]);

        const root = mkdtempSync(join(tmpdir(), "parax-review-ledger-"));
        const home = join(root, "home");
        const repo = join(root, "repo");
        mkdirSync(home);
        mkdirSync(repo);
        const env = {
            ...process.env,
            HOME: home,
            PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax"),
        };
        /**
         * 在隔离仓库执行命令
         * @param argv 命令参数
         * @returns 子进程结果
         */
        const run = (argv: string[]) => Bun.spawnSync(argv, {
            cwd: repo,
            env,
            stdout: "pipe",
            stderr: "pipe",
        });
        /**
         * 解码子进程输出
         * @param bytes 输出字节
         * @returns 文本内容
         */
        const output = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

        try {
            for (const args of [
                ["init", "-b", "main"],
                ["config", "user.name", "parax test"],
                ["config", "user.email", "test@parax.invalid"],
            ]) {
                const result = run(["git", ...args]);
                expect(result.exitCode, output(result.stderr)).toBe(0);
            }
            writeFileSync(join(repo, "README.md"), "fixture\n");
            for (const args of [
                ["add", "README.md"],
                ["commit", "-m", "fixture"],
            ]) {
                const result = run(["git", ...args]);
                expect(result.exitCode, output(result.stderr)).toBe(0);
            }
            const headResult = run(["git", "rev-parse", "--short", "HEAD"]);
            expect(headResult.exitCode, output(headResult.stderr)).toBe(0);
            const head = output(headResult.stdout).trim();

            const plan = publishCasePlan(ROOT, repo, env, "Verify checkout.", "Payment is available.");
            for (const site of matching) {
                const command = site.command
                    .replace('"status":"clean|issues_found"', '"status":"clean"')
                    .replace(
                        '"source":"<agent>-only|subagent-only"',
                        '"source":"subagent-only"',
                    )
                    .replace('"agent":"<agent>"', '"agent":"agy"')
                    .replace('"plan":"<basename>"', `"plan":"${basename(plan)}"`)
                    .replace('"findings":N', '"findings":0');
                expect(command, `${site.file} retained placeholder values`).not.toBe(site.command);
                expect(command).not.toContain("clean|issues_found");
                expect(command).not.toContain("<agent>-only|subagent-only");
                expect(command).not.toContain("<basename>");
                expect(command).not.toContain('"findings":N');
                expect(command).not.toMatch(/consensus_(?:confirmed|disagree)":N/);

                const result = run(["bash", "-c", command]);
                expect(result.exitCode, `${site.file}\n${output(result.stderr)}`).toBe(0);
            }

            const readResult = run([
                "bun",
                join(ROOT, "bin/parax-review-log.ts"),
                "read",
            ]);
            expect(readResult.exitCode, output(readResult.stderr)).toBe(0);
            const [recordsText] = output(readResult.stdout).split("\n---HEAD---\n", 1);
            const records = JSON.parse(recordsText ?? "") as Array<Record<string, unknown>>;
            expect(records.map((record) => record["phase"])).toEqual([
                "plan-eng-review",
            ]);
            for (const record of records) {
                expect(record["type"]).toBe("outside-voice");
                expect(record["status"]).toBe("clean");
                expect(record["source"]).toBe("subagent-only");
                expect(record["host"]).toBe("claude");
                expect(record["agent"]).toBe("agy");
                expect(record["plan"]).toBe(basename(plan));
                expect(record["findings"]).toBe(0);
                expect(record["consensus_confirmed"]).toBe(0);
                expect(record["consensus_disagree"]).toBe(0);
                expect(record["commit"]).toBe(head);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("Autoplan retains both phase voice records", () => {
        const matching = forType("autoplan-voices");
        expect(matching.map((site) =>
            site.payload.match(/"phase":"([^"]+)"/)?.[1]
        ).sort()).toEqual([
            "plan-eng-review",
            "plan-review",
        ]);
        for (const site of matching) {
            expectFields(site, ["source", "phase", "via", "consensus_confirmed", "consensus_disagree"]);
        }
    });

    test("Review and Ship both provide review metrics and finding dispositions", () => {
        const reviews = forType("review");
        expect(reviews).toHaveLength(1);
        const review = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8");
        expect(review).toContain('"$REVIEW_RECORD" | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write');
        const input = review.split(/^## Step 4\b/m)[1]!.split("```bash")[0]!;
        for (const field of ["plan", "status", "issues_found", "critical", "informational", "quality_score", "findings", "checklists"]) {
            expect(input).toContain(field);
        }
        for (const site of reviews) {
            expectFields(site, ["plan", "issues_found", "critical", "informational", "quality_score", "findings", "checklists"]);
        }
        const shipReview = reviews.find((s) => s.file.includes("ship/sections/"));
        expect(shipReview).toBeDefined();
        expect(shipReview!.payload).toContain('"via":"ship"');
    });

    test("Ship provides release metrics", () => {
        const matching = forType("ship");
        expect(matching.length).toBe(1);
        expectFields(matching[0]!, [
            "plan", "version", "coverage_pct", "plan_items_total", "plan_items_done", "verification_result",
        ]);
    });

    test("every Review Ledger consumer distinguishes absence from malformed data", () => {
        const consumers = [
            "scripts/resolvers/gen-review-dashboard.ts",
            "scripts/resolvers/gen-exit-plan-mode-gate.ts",
            "skills/plan-case-review/SKILL.md.tmpl",
            "skills/plan-eng-review/sections/review-sections.md",
            "skills/codex/SKILL.md",
        ];
        for (const rel of consumers) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            expect(text, `${rel} does not stop on malformed Review Ledger data`)
                .toMatch(/malformed/);
            expect(text, `${rel} does not define the optional-absence state`)
                .toMatch(/empty array|absent|no prior review/);
        }
        for (const skill of ["implement", "review"]) {
            const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(text).toContain('parax-review-log.ts" read');
            expect(text).toContain("---HEAD---");
            const guidance = text.split('parax-review-log.ts" read')[1]!.split(/\n(?:#{2,}|3\. \*\*)/)[0]!;
            if (skill === "review") {
                expect(guidance).toMatch(/missing optional records:\s*skip/i);
                expect(guidance).toMatch(/read error[^.]*original diagnostic[^.]*continue[^.]*independent/i);
            } else {
                expect(guidance).toMatch(/no applicable record[^.]*empty Ledger[^.]*explain the specific limit/i);
                expect(guidance).toMatch(/on failure[^.]*original error[^.]*stop work dependent on engineering evidence[^.]*never use partial stdout/i);
            }
        }
    });

    test("Review and Ship distinguish skipped findings from other dispositions", () => {
        const review = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8");
        const finding = review.split(/^## Step 4\b/m)[1]!.split("```bash")[0]!;
        for (const key of ["`findings`", "`action`", "`confidence`", "`auto-fixed`", "`fixed`", "`skipped`", "`file`"]) {
            expect(finding).toContain(key);
        }
        expect(finding).toMatch(/actual `file` for skipped\b/);
        const ship = forType("review").find((site) => site.file.includes("ship/sections/"))!;
        expect(ship.payload).toContain('"findings":FINDINGS_JSON');
        const instructions = readFileSync(join(ROOT, ship.file), "utf8");
        expect(instructions).toMatch(/skipped entry[^.\n]*requires `file`/);
        const example = instructions.match(/`findings` = array of per-finding records.*?(\{[^{}]*"action"[^{}]*\})/s);
        expect(example?.[1]).toBe('{"action":"auto-fixed|fixed|skipped","file":"path","confidence":N}');
    });

    test("Codex writes the branch-scoped review inputs through the strict writer", () => {
        const text = readFileSync(join(ROOT, "skills/codex/SKILL.md"), "utf8");
        const input = text.match(/parax-review-log\.ts" write <<'PARAX_CODEX_RECORD'\n([^\n]+)\nPARAX_CODEX_RECORD/);
        expect(input).not.toBeNull();
        expect(input![1]!.match(/\b(?:type|status|gate|findings|findings_fixed|plan|mode|ts|commit)\b/g)?.sort())
            .toEqual(["findings", "findings_fixed", "gate", "status", "type"]);
    });
});
