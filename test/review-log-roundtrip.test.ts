/**
 * @fileoverview 验证评审台账命令的写读往返和发现字段校验
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

// 仓库根目录与隔离主目录
const ROOT = join(import.meta.dir, "..");
let HOME = "";
let PARAX_STATE_ROOT = "";
let TMPDIR = "";

/**
 * 构建台账命令的隔离环境
 * @returns 隔离后的进程环境
 */
function testEnv(): Record<string, string | undefined> {
    return {...globalThis.process.env, HOME, PARAX_STATE_ROOT, TMPDIR};
}

/**
 * 调用评审台账写入命令
 * @param json 标准输入中的 JSON 正文
 * @returns 退出码和标准错误
 */
function write(json: string): {exitCode: number; stderr: string} {
    const process = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write"], {
        cwd: ROOT,
        env: testEnv(),
        stdin: Buffer.from(json),
        stdout: "ignore",
        stderr: "pipe",
    });
    return {exitCode: process.exitCode, stderr: process.stderr.toString()};
}

/**
 * 调用评审台账读取命令
 * @returns 退出码和台账记录
 */
function read(): {exitCode: number; records: Array<Record<string, unknown>>} {
    const process = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "read"], {
        cwd: ROOT,
        env: testEnv(),
        stdout: "pipe",
        stderr: "ignore",
    });
    const output = process.stdout.toString();
    const records = JSON.parse(output.slice(0, output.indexOf("\n---HEAD---")));
    return {exitCode: process.exitCode, records};
}

/**
 * 返回当前仓库的短提交编号
 * @returns 短提交编号
 */
function currentCommit(): string {
    return Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
        cwd: ROOT,
        stdout: "pipe",
        stderr: "ignore",
    }).stdout.toString().trim();
}

/**
 * 构造完整代码评审记录
 * @param overrides 字段覆盖值
 * @returns 评审记录
 */
function reviewRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        type: "review",
        plan: "none",
        status: "clean",
        issues_found: 0,
        critical: 0,
        informational: 0,
        quality_score: 10,
        ...overrides,
    };
}

/**
 * 构造评审记录的固定公共字段
 * @param type 记录类型
 * @param status 状态值
 * @returns 公共字段
 */
function ledgerBase(type: string, status = "clean"): Record<string, unknown> {
    return {
        type,
        status,
    };
}

/**
 * 构造完整规划评审记录
 * @param overrides 字段覆盖值
 * @returns 规划评审记录
 */
function planReviewRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...ledgerBase("plan-review"),
        plan: "tester-main-plan-20260829-010203.md",
        unresolved: 0,
        critical_gaps: 0,
        issues_found: 0,
        mode: "HOLD_SCOPE",
        scope_proposed: 0,
        scope_accepted: 0,
        scope_deferred: 0,
        ...overrides,
    };
}

/**
 * 构造 Plan Review 绑定的 Outside Voice 记录
 * @param overrides 字段覆盖值
 * @returns Outside Voice 记录
 */
function planReviewOutsideVoiceRecord(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        ...ledgerBase("outside-voice", "issues_found"),
        plan: "tester-main-plan-20260829-010203.md",
        phase: "plan-review",
        source: "codex-only",
        findings: 1,
        consensus_confirmed: 0,
        consensus_disagree: 0,
        ...overrides,
    };
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-revlog-test-"));
    PARAX_STATE_ROOT = join(HOME, ".parax");
    TMPDIR = join(HOME, "tmp");
    mkdirSync(TMPDIR);
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("review-log write and read round trip", () => {
    test("reads back a complete record with writer-owned common fields", () => {
        expect(write(JSON.stringify(reviewRecord())).exitCode).toBe(0);
        const {exitCode, records} = read();
        expect(exitCode).toBe(0);
        expect(records.length).toBe(1);
        expect(records[0]).toMatchObject({
            type: "review",
            commit: currentCommit(),
        });
        expect(records[0]?.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    test("a successful single write returns the saved strict record", () => {
        const child = Bun.spawnSync(["bun", "bin/parax-review-log.ts", "write"], {
            cwd: ROOT,
            env: testEnv(),
            stdin: Buffer.from(JSON.stringify(reviewRecord())),
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(child.exitCode, child.stderr.toString()).toBe(0);
        const returned = JSON.parse(child.stdout.toString()) as {records: Array<Record<string, unknown>>};
        expect(returned.records).toHaveLength(1);
        expect(read().records.at(-1)).toEqual(returned.records[0]);
    });

    test("rejects caller-supplied writer-owned common fields", () => {
        for (const field of ["ts", "commit"] as const) {
            const result = write(JSON.stringify(reviewRecord({[field]: "caller-forged"})));
            expect(result.exitCode, `${field} was accepted`).toBe(1);
            expect(result.stderr).toContain(`${field} is writer-owned`);
        }
    });

    test("appends repeated ship audits without identity deduplication", () => {
        const ship = JSON.stringify({
            type: "ship",
            plan: "none",
            status: "shipped",
            version: "0.1.1",
            coverage_pct: 100,
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "pass",
            qa_run_id: "none",
            qa_result: "NOT_APPLICABLE",
            qa_unverified: 0,
            visual_verification: "not_applicable",
            visual_audit_id: "none",
        });
        expect(write(ship).exitCode).toBe(0);
        expect(write(ship).exitCode).toBe(0);
        const records = read().records.filter((record) => record.version === "0.1.1");
        expect(records).toHaveLength(2);
    });

    test("accepts advisory Codex records and rejects contradictory gates", () => {
        const advisory = {
            type: "codex-review",
            status: "issues_found",
            gate: "advisory",
            findings: 2,
            findings_fixed: 0,
        };
        expect(write(JSON.stringify(advisory)).exitCode).toBe(0);

        for (const overrides of [
            {status: "clean", gate: "fail", findings: 1},
            {status: "issues_found", gate: "pass", findings: 1},
            {status: "clean", gate: "advisory", findings: 1},
            {status: "issues_found", gate: "advisory", findings: 0},
            {status: "issues_found", gate: "fail", findings: 0},
            {status: "issues_found", gate: "advisory", findings: 1, findings_fixed: 2},
        ]) {
            const result = write(JSON.stringify({
                type: "codex-review",
                findings_fixed: 0,
                ...overrides,
            }));
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
    });

    test("rejects contradictory planning and branch-review status fields", () => {
        const plan = "tester-main-plan-20260829-010203.md";
        const invalid = [
            planReviewRecord({
                status: "clean",
                unresolved: 1,
                issues_found: 1,
            }),
            planReviewRecord({
                status: "issues_found",
                unresolved: 2,
                issues_found: 1,
            }),
            {
                type: "plan-design-review",
                plan,
                status: "clean",
                initial_score: 4,
                overall_score: 7,
                unresolved: 0,
                decisions_made: 1,
            },
            {
                type: "outside-voice",
                status: "issues_found",
                plan,
                source: "subagent-only",
                phase: "plan-review",
                findings: 1,
                consensus_confirmed: 1,
                consensus_disagree: 0,
            },
            {
                type: "adversarial-review",
                status: "clean",
                source: "subagent-only",
                consensus_confirmed: 0,
                consensus_disagree: 0,
                gate: "fail",
            },
        ];
        for (const record of invalid) {
            const result = write(JSON.stringify(record));
            expect(result.exitCode, JSON.stringify(record)).toBe(1);
        }
    });

    test("rejects invalid Plan Review Outside Voice bindings", () => {
        const missingPlan = planReviewOutsideVoiceRecord();
        delete missingPlan.plan;
        const missingFindings = planReviewOutsideVoiceRecord();
        delete missingFindings.findings;
        const invalid = [
            missingPlan,
            missingFindings,
            planReviewOutsideVoiceRecord({source: "unavailable"}),
            planReviewOutsideVoiceRecord({status: "clean"}),
            {
                ...ledgerBase("outside-voice"),
                plan: "tester-main-plan-20260829-010203.md",
                source: "subagent-only",
                phase: "plan-eng-review",
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {
                ...ledgerBase("outside-voice"),
                source: "subagent-only",
                phase: "plan-case",
                findings: 1,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
        ];
        for (const record of invalid) {
            const result = write(JSON.stringify(record));
            expect(result.exitCode, JSON.stringify(record)).toBe(1);
        }
    });

    test("engineering status follows remaining decisions and gaps in both scope modes", () => {
        for (const mode of ["FULL_REVIEW", "SCOPE_REDUCED"]) {
            for (const [unresolved, critical_gaps] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                const status = unresolved === 0 && critical_gaps === 0 ? "clean" : "issues_open";
                const record = {
                    ...ledgerBase("plan-eng-review", status),
                    plan: "tester-main-plan-20260829-010203.md",
                    unresolved, critical_gaps, issues_found: 2, mode,
                };
                const accepted = write(JSON.stringify(record));
                expect(accepted.exitCode, accepted.stderr).toBe(0);
                expect(read().records.at(-1)).toMatchObject(record);
                const rejected = write(JSON.stringify({...record, status: status === "clean" ? "issues_open" : "clean"}));
                expect(rejected.exitCode, JSON.stringify(record)).toBe(1);
                expect(rejected.stderr).toContain(`plan-eng-review status must be ${status}`);
            }
        }
    });

    test("rejects noncanonical Ship versions", () => {
        const base = {
            type: "ship",
            plan: "none",
            status: "shipped",
            coverage_pct: 100,
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "pass",
            qa_run_id: "none",
            qa_result: "NOT_APPLICABLE",
            qa_unverified: 0,
            visual_verification: "not_applicable",
            visual_audit_id: "none",
        };
        for (const version of ["1.0", "1.0.0.0", "v1.0.0", "latest", ""]) {
            const result = write(JSON.stringify({...base, version}));
            expect(result.exitCode, version).toBe(1);
        }
        expect(write(JSON.stringify({...base, version: "none"})).exitCode).toBe(0);
    });

    test("rejects a planning review without a plan basename", () => {
        const result = write(JSON.stringify({
            ...ledgerBase("plan-review", "issues_found"),
            unresolved: 1,
            issues_found: 1,
        }));
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("requires plan");
        expect(read().records.some((record) => record.type === "plan-review")).toBe(false);
    });

    test("rejects invalid JSON", () => {
        expect(write("not json").exitCode).toBe(1);
    });

    test("rejects empty stdin", () => {
        expect(write("").exitCode).toBe(1);
    });

    test("rejects a legacy positional slug for write", () => {
        const process = Bun.spawnSync(
            ["bun", "bin/parax-review-log.ts", "write", "some-slug"],
            {
                cwd: ROOT,
                env: testEnv(),
                stdin: Buffer.from('{"type":"review"}'),
                stdout: "ignore",
                stderr: "ignore",
            },
        );
        expect(process.exitCode).toBe(1);
    });

    test("rejects a legacy positional slug for read", () => {
        const process = Bun.spawnSync(
            ["bun", "bin/parax-review-log.ts", "read", "some-slug"],
            {
                cwd: ROOT,
                env: testEnv(),
                stdout: "ignore",
                stderr: "ignore",
            },
        );
        expect(process.exitCode).toBe(1);
    });

    test("rejects non-object records without polluting the ledger", () => {
        for (const invalid of ['"hello"', "[1,2]", "123", "null"]) {
            expect(write(invalid).exitCode).toBe(1);
        }
        const {records} = read();
        for (const record of records) {
            expect(typeof record).toBe("object");
            expect(Array.isArray(record)).toBe(false);
            expect(record).not.toBeNull();
        }
    });

    test("rejects non-v4 QA attachment IDs", () => {
        const result = write(JSON.stringify(reviewRecord({
            qa_run_id: "00000000-0000-0000-0000-000000000000",
            qa_result: "PASS",
            qa_current: true,
        })));
        expect(result.exitCode, "Non-v4 QA attachment ID was accepted").toBe(1);
        expect(result.stderr).toContain("qa_run_id");
    });

    test("accepts documented unknown Ship metrics", () => {
        const result = write(JSON.stringify({
            ...ledgerBase("ship", "shipped"),
            plan: "tester-main-plan-20260829-010203.md",
            version: "1.0.0",
            coverage_pct: -1,
            plan_items_total: -1,
            plan_items_done: -1,
            verification_result: "skipped",
            qa_run_id: "11111111-1111-4111-8111-111111111111",
            qa_result: "UNVERIFIED",
            qa_unverified: 1,
            visual_verification: "not_applicable",
            visual_audit_id: "none",
        }));
        expect(result.exitCode, result.stderr).toBe(0);
    });

    test("rejects inconsistent unknown Ship metrics", () => {
        const base = {
            ...ledgerBase("ship", "shipped"),
            plan: "tester-main-plan-20260829-010203.md",
            version: "1.0.0",
            coverage_pct: 100,
            plan_items_total: 1,
            plan_items_done: 1,
            verification_result: "pass",
            qa_run_id: "11111111-1111-4111-8111-111111111111",
            qa_result: "PASS",
            qa_unverified: 0,
            visual_verification: "not_applicable",
            visual_audit_id: "none",
        };
        for (const overrides of [
            {coverage_pct: 99.5},
            {coverage_pct: -2},
            {plan_items_total: -1, plan_items_done: 0, verification_result: "skipped"},
            {plan_items_total: 0, plan_items_done: -1, verification_result: "skipped"},
            {plan_items_total: -1, plan_items_done: -1, verification_result: "pass"},
        ]) {
            const result = write(JSON.stringify({...base, ...overrides}));
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
    });

    test("accepts absent optional Review evidence and rejects empty placeholders", () => {
        const absent = reviewRecord();
        expect(write(JSON.stringify(absent)).exitCode).toBe(0);

        const empty = write(JSON.stringify(reviewRecord({
            checklists: {},
            findings: [],
            cases: [],
        })));
        expect(empty.exitCode, "Empty optional Review evidence was accepted").toBe(1);
    });

    test("rejects malformed Review checklist entries", () => {
        const invalid = [
            {security: {dispatched: "yes", findings: 0}},
            {security: {dispatched: true, findings: -1, critical: 0, informational: 0}},
            {security: {dispatched: false, reason: "unknown"}},
            {security: {dispatched: false, reason: "scope", findings: 0}},
        ];
        for (const checklists of invalid) {
            const result = write(JSON.stringify(reviewRecord({checklists})));
            expect(result.exitCode, JSON.stringify(checklists)).toBe(1);
        }
    });

    test("rejects contradictory Review status, score, and QA fields", () => {
        const invalid = [
            reviewRecord({status: "clean", critical: 1}),
            reviewRecord({status: "issues_found", critical: 0, informational: 0}),
            reviewRecord({status: "issues_found", issues_found: 0, critical: 1}),
            reviewRecord({quality_score: 10.1}),
            reviewRecord({
                qa_run_id: "not_attached",
                qa_result: "PASS",
                qa_current: true,
            }),
            reviewRecord({
                qa_run_id: "none",
                qa_result: "NOT_APPLICABLE",
                qa_current: false,
            }),
            reviewRecord({
                qa_run_id: "11111111-1111-4111-8111-111111111111",
                qa_result: "NOT_APPLICABLE",
                qa_current: false,
            }),
        ];
        for (const record of invalid) {
            const result = write(JSON.stringify(record));
            expect(result.exitCode, JSON.stringify(record)).toBe(1);
        }
    });

    test("rejects contradictory Ship QA and visual fields", () => {
        const base = {
            ...ledgerBase("ship", "shipped"),
            plan: "none",
            version: "1.0.0",
            coverage_pct: 100,
            plan_items_total: 0,
            plan_items_done: 0,
            verification_result: "skipped",
            qa_run_id: "none",
            qa_result: "NOT_APPLICABLE",
            qa_unverified: 0,
            visual_verification: "not_applicable",
            visual_audit_id: "none",
        };
        for (const overrides of [
            {qa_run_id: "not_attached"},
            {qa_result: "PASS"},
            {qa_run_id: "11111111-1111-4111-8111-111111111111"},
            {visual_verification: "pass"},
            {visual_audit_id: "audit-1"},
        ]) {
            const result = write(JSON.stringify({...base, ...overrides}));
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
    });

    test("accepts complete CASE evidence and rejects duplicate scenario IDs", () => {
        const complete = [{id: "S1", implemented: true, asserted: true}];
        expect(write(JSON.stringify(reviewRecord({cases: complete}))).exitCode).toBe(0);

        const duplicate = [
            ...complete,
            {id: "S1", implemented: false, asserted: false},
        ];
        const result = write(JSON.stringify(reviewRecord({cases: duplicate})));
        expect(result.exitCode, "Duplicate CASE scenario ID was accepted").toBe(1);
    });

    test("rejects contradictory full Design review fields", () => {
        const base = {
            ...ledgerBase("design-review"),
            visual_status: "PASS",
            mode: "full",
            audit_id: "audit-1",
            report_path: "/audit/report.md",
            issues_found: 1,
            issues_fixed: 1,
            unresolved: 0,
        };
        for (const overrides of [
            {status: "issues_found"},
            {status: "clean", visual_status: "FAIL"},
            {status: "clean", unresolved: 1},
            {issues_found: 0, issues_fixed: 1},
            {issues_found: 0, unresolved: 1, status: "issues_found"},
        ]) {
            const result = write(JSON.stringify({...base, ...overrides}));
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
    });

    /**
     * 验证全部固定记录类型可通过生产写入器
     */
    test("accepts one complete record for every fixed review type", () => {
        const plan = "tester-main-plan-20260829-010203.md";
        const records = [
            planReviewRecord(),
            {
                ...ledgerBase("plan-design-review"),
                plan,
                initial_score: 4,
                overall_score: 9,
                unresolved: 0,
                decisions_made: 3,
            },
            {
                ...ledgerBase("design-outside-voices"),
                source: "codex+subagent",
                plan,
            },
            {
                ...ledgerBase("plan-eng-review"),
                plan,
                unresolved: 0,
                issues_found: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
            },
            {
                ...ledgerBase("plan-case"),
                plan,
            },
            {
                ...ledgerBase("autoplan-voices"),
                source: "subagent-only",
                phase: "plan-review",
                via: "autoplan",
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {
                ...ledgerBase("outside-voice", "issues_found"),
                plan,
                source: "codex-only",
                phase: "plan-review",
                findings: 2,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {
                ...ledgerBase("outside-voice"),
                plan,
                source: "subagent-only",
                phase: "plan-eng-review",
                findings: 0,
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {
                ...ledgerBase("adversarial-review"),
                source: "subagent-only",
                consensus_confirmed: 0,
                consensus_disagree: 0,
                gate: "pass",
            },
            {
                ...ledgerBase("codex-review"),
                gate: "pass",
                findings: 0,
                findings_fixed: 0,
            },
            {
                ...ledgerBase("design-review"),
                visual_status: "PASS",
                mode: "full",
                audit_id: "audit-1",
                report_path: "/audit/report.md",
                issues_found: 0,
                issues_fixed: 0,
                unresolved: 0,
            },
            {
                ...ledgerBase("design-review-lite"),
                frontend_files: 1,
                findings: 0,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            reviewRecord({plan}),
            {
                ...ledgerBase("qa"),
                owner: "qa",
                run_id: "11111111-1111-4111-8111-111111111111",
                qa_result: "PASS",
                unverified: 0,
                current: true,
            },
            {
                ...ledgerBase("ship", "shipped"),
                plan: "none",
                version: "1.0.0",
                coverage_pct: 100,
                plan_items_total: 0,
                plan_items_done: 0,
                verification_result: "pass",
                qa_run_id: "none",
                qa_result: "NOT_APPLICABLE",
                qa_unverified: 0,
                visual_verification: "not_applicable",
                visual_audit_id: "none",
            },
        ];

        for (const record of records) {
            const result = write(JSON.stringify(record));
            expect(result.exitCode, `${record.type}: ${result.stderr}`).toBe(0);
        }

        const expectedFields = [
            [
                "type", "ts", "status", "commit", "plan", "unresolved",
                "critical_gaps", "issues_found", "mode", "scope_proposed",
                "scope_accepted", "scope_deferred",
            ],
            [
                "type", "ts", "status", "plan", "initial_score", "overall_score",
                "unresolved", "decisions_made", "commit",
            ],
            ["type", "ts", "status", "source", "plan", "commit"],
            [
                "type", "ts", "status", "commit", "plan", "unresolved", "issues_found",
                "critical_gaps", "mode",
            ],
            [
                "type", "ts", "status", "commit", "plan",
            ],
            [
                "type", "ts", "status", "commit", "source", "phase", "via",
                "consensus_confirmed", "consensus_disagree",
            ],
            [
                "type", "ts", "status", "commit", "plan", "phase", "source", "findings",
                "consensus_confirmed", "consensus_disagree",
            ],
            [
                "type", "ts", "status", "commit", "plan", "phase", "source", "findings",
                "consensus_confirmed", "consensus_disagree",
            ],
            [
                "type", "ts", "status", "commit", "source", "consensus_confirmed",
                "consensus_disagree", "gate",
            ],
            ["type", "ts", "status", "commit", "gate", "findings", "findings_fixed"],
            [
                "type", "ts", "status", "commit", "visual_status", "mode", "audit_id",
                "report_path", "issues_found", "issues_fixed", "unresolved",
            ],
            [
                "type", "ts", "status", "commit", "frontend_files", "findings", "mechanical_issues",
                "unresolved_visual_recommendations",
            ],
            [
                "type", "ts", "status", "commit", "plan", "issues_found", "critical",
                "informational", "quality_score",
            ],
            [
                "type", "ts", "status", "commit", "owner", "run_id", "qa_result",
                "unverified", "current",
            ],
            [
                "type", "ts", "status", "commit", "plan", "version", "coverage_pct",
                "plan_items_total", "plan_items_done", "verification_result", "qa_run_id",
                "qa_result", "qa_unverified", "visual_verification", "visual_audit_id",
            ],
        ];
        const persisted = read().records.slice(-records.length);
        expect(persisted.map((record) => Object.keys(record))).toEqual(expectedFields);
        for (const [index, record] of records.entries()) {
            expect(persisted[index]).toMatchObject(record);
        }
    });

    /**
     * 验证公共字段和类型专属字段不能缺失或伪造
     */
    test("rejects records outside the fixed per-type schemas", () => {
        const plan = "tester-main-plan-20260829-010203.md";
        const invalid = [
            {...reviewRecord(), type: "unknown-review"},
            {...reviewRecord(), status: "maybe"},
            {...reviewRecord(), instructions: "unknown field"},
            {...ledgerBase("plan-review"), plan, issues_found: 0},
            {
                ...ledgerBase("plan-design-review"),
                plan,
                initial_score: 4,
                overall_score: 11,
                unresolved: 0,
                decisions_made: 1,
            },
            {
                ...ledgerBase("plan-eng-review"),
                plan,
                unresolved: 0,
                issues_found: 0,
                critical_gaps: 0,
                mode: "FULL_REVIEW",
                design_review_run_id: "none",
                approved_mockup_run_ids: "none",
            },
            {...ledgerBase("plan-case", "issues_found"), plan},
            {
                ...ledgerBase("outside-voice"),
                source: "subagent-only",
                phase: "unknown",
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {
                ...ledgerBase("adversarial-review"),
                source: "subagent-only",
                consensus_confirmed: 0,
                consensus_disagree: 0,
                gate: "unknown",
            },
            {
                ...ledgerBase("autoplan-voices"),
                source: "subagent-only",
                phase: "plan-review",
                via: "manual",
                consensus_confirmed: 0,
                consensus_disagree: 0,
            },
            {...ledgerBase("codex-review"), gate: "pass", findings: -1, findings_fixed: 0},
            {
                ...ledgerBase("design-review"),
                visual_status: "PASS",
                mode: "full",
                audit_id: "",
                report_path: "/audit/report.md",
                issues_found: 0,
                issues_fixed: 0,
                unresolved: 0,
            },
            {
                ...ledgerBase("design-review-lite"),
                frontend_files: -1,
                findings: 0,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            {
                ...ledgerBase("design-review-lite"),
                frontend_files: 1,
                findings: 1,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 1,
            },
            {
                ...ledgerBase("design-review-lite", "issues_found"),
                frontend_files: 1,
                findings: "1",
                mechanical_issues: 0,
                unresolved_visual_recommendations: 1,
            },
            {
                ...ledgerBase("design-review-lite"),
                frontend_files: 1,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            {
                ...ledgerBase("design-review-lite", "issues_found"),
                frontend_files: 1,
                findings: -1,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            {
                ...ledgerBase("design-review-lite", "issues_found"),
                frontend_files: 1,
                findings: 1.5,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            {
                ...ledgerBase("design-review-lite", "issues_found"),
                frontend_files: 1,
                findings: 0,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 0,
            },
            {
                ...ledgerBase("design-review-lite"),
                frontend_files: 1,
                findings: 0,
                mechanical_issues: 0,
                unresolved_visual_recommendations: 1,
            },
            {
                ...ledgerBase("design-review-lite", "issues_found"),
                frontend_files: 1,
                findings: 1,
                mechanical_issues: 1,
                unresolved_visual_recommendations: 1,
            },
            reviewRecord({checklists: []}),
            {
                ...ledgerBase("ship", "shipped"),
                plan: "none",
                version: "1.0.0",
                coverage_pct: 101,
                plan_items_total: 0,
                plan_items_done: 0,
                verification_result: "pass",
                qa_run_id: "none",
                qa_result: "NOT_APPLICABLE",
                qa_unverified: 0,
                visual_verification: "not_applicable",
                visual_audit_id: "none",
            },
        ];

        for (const record of invalid) {
            const result = write(JSON.stringify(record));
            expect(result.exitCode, `${record.type} was accepted`).toBe(1);
        }
    });
});

describe("finding shapes consumed by cross-review deduplication", () => {
    /**
     * 构造带指定发现字段的评审记录
     * @param findings 发现字段
     * @returns 序列化后的评审记录
     */
    const record = (findings: unknown): string => JSON.stringify(reviewRecord({findings}));

    test("accepts a complete skipped finding", () => {
        expect(write(record([{
            fingerprint: "a.ts:1:null",
            action: "skipped",
            file: "a.ts",
            file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
            confidence: 7,
        }])).exitCode).toBe(0);
    });

    test("rejects a skipped finding without file_sha", () => {
        const result = write(record([{
            fingerprint: "a.ts:1:null",
            action: "skipped",
            file: "a.ts",
            confidence: 7,
        }]));
        expect(result.exitCode, "Skipped finding without file_sha was accepted").not.toBe(0);
        expect(result.stderr).toContain("file_sha");
    });

    test("rejects a skipped finding without file", () => {
        const result = write(record([{
            fingerprint: "a.ts:1:null",
            action: "skipped",
            file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
            confidence: 7,
        }]));
        expect(result.exitCode, "Skipped finding without file was accepted").not.toBe(0);
        expect(result.stderr).toContain("file");
    });

    test("rejects a skipped finding without fingerprint", () => {
        expect(write(record([{
            action: "skipped",
            file: "a.ts",
            file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
            confidence: 7,
        }])).exitCode).not.toBe(0);
    });

    test("rejects empty and whitespace-only file values", () => {
        for (const invalid of ["", "   ", "\t"]) {
            expect(
                write(record([{
                    fingerprint: "a.ts:1:x",
                    action: "skipped",
                    file: invalid,
                    file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
                    confidence: 7,
                }])).exitCode,
                `file=${JSON.stringify(invalid)} was accepted as non-empty`,
            ).not.toBe(0);
        }
    });

    test("rejects non-string file values", () => {
        for (const invalid of [null, 0, 42, {}, []]) {
            expect(
                write(record([{
                    fingerprint: "a.ts:1:x",
                    action: "skipped",
                    file: invalid,
                    file_sha: "ce013625030ba8dba906f756967f9e9ca394464a",
                    confidence: 7,
                }])).exitCode,
                `file=${JSON.stringify(invalid)} was accepted as a string`,
            ).not.toBe(0);
        }
    });

    test("accepts fixed and auto-fixed findings without file", () => {
        for (const action of ["fixed", "auto-fixed"]) {
            expect(
                write(record([{
                    fingerprint: "a.ts:1:x",
                    action,
                    confidence: 7,
                }])).exitCode,
                `${action} finding was incorrectly rejected`,
            ).toBe(0);
        }
    });

    test("accepts missing findings and rejects an empty findings array", () => {
        const missing = reviewRecord();
        delete missing.findings;
        expect(write(JSON.stringify(missing)).exitCode).toBe(0);
        expect(write(record([])).exitCode).toBe(1);
    });

    test("rejects non-array findings", () => {
        expect(write(record({fingerprint: "x"})).exitCode).not.toBe(0);
        expect(write(record("nope")).exitCode).not.toBe(0);
    });

    test("accepts numeric findings from codex-review records", () => {
        expect(write(JSON.stringify({
            type: "codex-review",
            status: "clean",
            gate: "pass",
            findings: 3,
            findings_fixed: 0,
        })).exitCode).toBe(0);
    });
});
