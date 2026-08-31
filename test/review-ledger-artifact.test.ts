/**
 * @fileoverview 验证分支评审台账的规范字节、严格候选读取和并发发布
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {createHash} from "node:crypto";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const REVIEW_LOG = join(ROOT, "bin", "parax-review-log.ts");
const CHECKLIST_STATS = join(ROOT, "bin", "parax-checklist-stats.ts");
const SLUG_BIN = join(ROOT, "bin", "parax-slug.ts");

let sandbox = "";
let repo = "";
let home = "";
let stateRoot = "";
let slug = "";
let planFile = "";

/**
 * 构建子进程环境
 * @returns 子进程环境
 */
function childEnv(): Record<string, string> {
    return {
        ...process.env,
        HOME: home,
        PARAX_STATE_ROOT: stateRoot,
    } as Record<string, string>;
}

/**
 * 运行 Git 命令
 * @param args Git 参数
 */
function git(...args: string[]): void {
    const result = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: childEnv(),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 构建规范代码评审输入
 * @param overrides 字段覆盖值
 * @returns 评审输入
 */
function reviewInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        type: "review",
        status: "clean",
        plan: "none",
        issues_found: 0,
        critical: 0,
        informational: 0,
        quality_score: 10,
        ...overrides,
    };
}

/**
 * 构建固定的 Autoplan 评审语义输入
 * @returns 三个评审阶段及两条声音记录的语义数据
 */
function autoplanInput(): Record<string, unknown> {
    return {
        planReview: {
            status: "clean",
            unresolved: 0,
            issuesFound: 1,
        },
        planReviewVoice: {
            status: "clean",
            source: "unavailable",
            consensusConfirmed: 0,
            consensusDisagree: 0,
        },
        designReview: {
            status: "clean",
            unresolved: 0,
            issuesFound: 1,
            visualStatus: "pass",
            designReviewRunId: "design-run",
            approvedMockupRunIds: ["mockup-run"],
        },
        engineeringReview: {
            status: "clean",
            unresolved: 0,
            issuesFound: 1,
            criticalGaps: 0,
            designReviewRunId: "design-run",
            approvedMockupRunIds: ["mockup-run"],
            riskAccepted: null,
        },
        engineeringReviewVoice: {
            status: "clean",
            source: "unavailable",
            consensusConfirmed: 0,
            consensusDisagree: 0,
        },
    };
}

/**
 * 写入一条评审记录
 * @param record 评审输入
 * @returns 命令结果
 */
function writeReview(record: Record<string, unknown> = reviewInput()) {
    return Bun.spawnSync([process.execPath, REVIEW_LOG, "write"], {
        cwd: repo,
        env: childEnv(),
        stdin: Buffer.from(JSON.stringify(record)),
        stdout: "pipe",
        stderr: "pipe",
    });
}

/**
 * 原子写入 Autoplan 评审语义记录
 * @param input 三个固定评审阶段及两条声音记录的语义输入
 * @returns 命令结果和输入路径
 */
function writeAutoplan(input: Record<string, unknown>) {
    const path = join(sandbox, "autoplan-review.json");
    writeFileSync(path, `${JSON.stringify(input, null, 2)}\n`);
    const sha256 = createHash("sha256").update(readFileSync(planFile)).digest("hex");
    const result = Bun.spawnSync([
        process.execPath,
        REVIEW_LOG,
        "write-autoplan",
        planFile,
        sha256,
        path,
    ], {
        cwd: repo,
        env: childEnv(),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {result, input: path};
}

/**
 * 读取当前可见评审记录
 * @returns 命令结果
 */
function readReviews() {
    return Bun.spawnSync([process.execPath, REVIEW_LOG, "read"], {
        cwd: repo,
        env: childEnv(),
        stdout: "pipe",
        stderr: "pipe",
    });
}

/**
 * 解析评审读取结果
 * @param output 命令输出
 * @returns 评审记录和当前提交
 */
function parseRead(output: string): {records: Array<Record<string, unknown>>; head: string} {
    const [records = "[]", head = ""] = output.split("\n---HEAD---\n");
    return {records: JSON.parse(records), head: head.trim()};
}

/**
 * 返回当前分支台账路径
 * @returns 台账路径
 */
function ledgerFile(): string {
    return join(stateRoot, "projects", slug, "main-reviews.jsonl");
}

beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-review-ledger-"));
    repo = join(sandbox, "repo");
    home = join(sandbox, "home");
    stateRoot = join(home, ".parax");
    mkdirSync(repo);
    mkdirSync(home);
    git("init", "-q", "-b", "main");
    git("config", "user.name", "review fixture");
    git("config", "user.email", "review@fixture.test");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git("add", "README.md");
    git("commit", "-qm", "seed");
    const result = Bun.spawnSync([process.execPath, SLUG_BIN], {
        cwd: repo,
        env: childEnv(),
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    slug = result.stdout.toString().trim();
    const projectDir = join(stateRoot, "projects", slug);
    mkdirSync(projectDir, {recursive: true});
    planFile = join(projectDir, "tester-main-plan-20260830-010203.md");
    writeFileSync(planFile, "# Plan\n\n## Problem Statement\nBuild it.\n");
});

afterEach(() => {
    rmSync(sandbox, {recursive: true, force: true});
});

describe("Review Ledger artifact", () => {
    test("writes fixed top-level and nested field order with writer-owned common fields", () => {
        const result = writeReview(reviewInput({
            cases: [{asserted: true, id: "S1", implemented: true}],
            findings: [{confidence: 7, action: "fixed", fingerprint: "a.ts:1:x"}],
            checklists: {
                testing: {informational: 1, findings: 1, dispatched: true, critical: 0},
            },
        }));
        expect(result.exitCode, result.stderr.toString()).toBe(0);

        const content = readFileSync(ledgerFile(), "utf8");
        expect(statSync(ledgerFile()).mode & 0o777).toBe(0o600);
        expect(content.endsWith("\n")).toBe(true);
        expect(content.endsWith("\n\n")).toBe(false);
        expect(content).not.toContain("\r");
        const record = JSON.parse(content.trim()) as Record<string, unknown>;
        expect(Object.keys(record)).toEqual([
            "type", "ts", "status", "commit", "plan", "issues_found", "critical",
            "informational", "quality_score", "checklists", "findings", "cases",
        ]);
        expect(Object.keys((record.checklists as Record<string, Record<string, unknown>>).testing!))
            .toEqual(["dispatched", "findings", "critical", "informational"]);
        expect(Object.keys((record.findings as Array<Record<string, unknown>>)[0]!))
            .toEqual(["fingerprint", "action", "confidence"]);
        expect(Object.keys((record.cases as Array<Record<string, unknown>>)[0]!))
            .toEqual(["id", "implemented", "asserted"]);
        expect(record.commit).toBe(parseRead(readReviews().stdout.toString()).head);
        expect(String(record.ts)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    test("atomically replaces the ledger while preserving every append event", () => {
        expect(writeReview().exitCode).toBe(0);
        const file = ledgerFile();
        const firstInode = statSync(file).ino;
        expect(writeReview(reviewInput({quality_score: 9})).exitCode).toBe(0);

        expect(statSync(file).ino).not.toBe(firstInode);
        expect(parseRead(readReviews().stdout.toString()).records).toHaveLength(2);
    });

    test("atomically appends an Autoplan batch and deduplicates its exact retry", () => {
        const input = autoplanInput();

        const first = writeAutoplan(input);
        expect(first.result.exitCode, first.result.stderr.toString()).toBe(0);
        const written = JSON.parse(first.result.stdout.toString());
        expect(Object.keys(written)).toEqual(["ledgerPath", "records"]);
        expect(written.ledgerPath).toBe(ledgerFile());
        expect(written.records.map((record: Record<string, unknown>) => record.type)).toEqual([
            "plan-review",
            "autoplan-voices",
            "plan-design-review",
            "plan-eng-review",
            "autoplan-voices",
        ]);
        expect(existsSync(first.input)).toBe(true);
        const inode = statSync(ledgerFile()).ino;
        const firstRecords = parseRead(readReviews().stdout.toString()).records;
        expect(firstRecords).toHaveLength(5);
        expect(firstRecords.map((record) => record.type)).toEqual([
            "plan-review",
            "autoplan-voices",
            "plan-design-review",
            "plan-eng-review",
            "autoplan-voices",
        ]);
        const planBoundRecords = firstRecords.filter((record) =>
            record.type !== "autoplan-voices"
        );
        const voiceRecords = firstRecords.filter((record) =>
            record.type === "autoplan-voices"
        );
        expect(planBoundRecords.every((record) => record.plan === basename(planFile)))
            .toBe(true);
        expect(voiceRecords.map((record) => ({
            phase: record.phase,
            source: record.source,
            hasPlan: Object.hasOwn(record, "plan"),
        }))).toEqual([
            {phase: "plan-review", source: "unavailable", hasPlan: false},
            {phase: "plan-eng-review", source: "unavailable", hasPlan: false},
        ]);
        expect(firstRecords.every((record) => record.via === "autoplan")).toBe(true);

        const repeated = writeAutoplan(input);
        expect(repeated.result.exitCode, repeated.result.stderr.toString()).toBe(0);
        expect(statSync(ledgerFile()).ino).toBe(inode);
        expect(parseRead(readReviews().stdout.toString()).records).toHaveLength(5);
    });

    test("omits the design row for the fixed no-UI input state", () => {
        const input = autoplanInput();
        input.designReview = null;
        const {result} = writeAutoplan(input);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(parseRead(readReviews().stdout.toString()).records.map((record) => record.type))
            .toEqual([
                "plan-review",
                "autoplan-voices",
                "plan-eng-review",
                "autoplan-voices",
            ]);
    });

    test("rejects a stale final Plan snapshot before writing any review row", () => {
        const inputPath = join(sandbox, "autoplan-review.json");
        writeFileSync(inputPath, `${JSON.stringify(autoplanInput(), null, 2)}\n`);
        const staleSha = createHash("sha256").update(readFileSync(planFile)).digest("hex");
        writeFileSync(planFile, "# Plan\n\n## Problem Statement\nChanged concurrently.\n");
        const result = Bun.spawnSync([
            process.execPath,
            REVIEW_LOG,
            "write-autoplan",
            planFile,
            staleSha,
            inputPath,
        ], {
            cwd: repo,
            env: childEnv(),
            stdout: "pipe",
            stderr: "pipe",
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("stale Plan snapshot");
        expect(existsSync(ledgerFile())).toBe(false);
        expect(existsSync(inputPath)).toBe(true);
    });

    test("rejects the whole batch before writing when one semantic record is invalid", () => {
        const input = autoplanInput();
        (input.engineeringReview as Record<string, unknown>).unresolved = 1;
        const {result, input: inputPath} = writeAutoplan(input);

        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain(
            "plan-eng-review status must be issues_found",
        );
        expect(existsSync(inputPath)).toBe(true);
        expect(existsSync(ledgerFile())).toBe(false);
    });

    test("preserves an existing ledger mode on batch replacement", () => {
        expect(writeReview().exitCode).toBe(0);
        chmodSync(ledgerFile(), 0o640);
        const {result} = writeAutoplan(autoplanInput());
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(statSync(ledgerFile()).mode & 0o777).toBe(0o640);
    });

    test("malformed persisted bytes block reads writes and checklist consumption", () => {
        expect(writeReview().exitCode).toBe(0);
        const file = ledgerFile();
        const valid = readFileSync(file, "utf8");
        const parsed = JSON.parse(valid.trim()) as Record<string, unknown>;
        const mutations = [
            "{not-json\n",
            valid.slice(0, -1),
            `${valid}\n`,
            valid.replaceAll("\n", "\r\n"),
            `${JSON.stringify({status: parsed.status, ...parsed})}\n`,
            `${JSON.stringify({...parsed, unknown: true})}\n`,
        ];

        for (const malformed of mutations) {
            expect(malformed, "Review Ledger mutation did not change the fixture").not.toBe(valid);
            writeFileSync(file, malformed);
            const read = readReviews();
            expect(read.exitCode).toBe(1);
            expect(read.stderr.toString()).toMatch(/review ledger|unknown field/);
            const write = writeReview();
            expect(write.exitCode).toBe(1);
            expect(write.stderr.toString()).toMatch(/review ledger|unknown field/);
            const stats = Bun.spawnSync([process.execPath, CHECKLIST_STATS, slug], {
                cwd: repo,
                env: childEnv(),
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(stats.exitCode).toBe(1);
            expect(readFileSync(file, "utf8")).toBe(malformed);
        }
    });

    test("rejects invalid UTF-8, oversized ledgers, and linked ledger files", () => {
        expect(writeReview().exitCode).toBe(0);
        const file = ledgerFile();
        const valid = readFileSync(file, "utf8");

        writeFileSync(file, Buffer.from([0xc3, 0x28]));
        const invalid = readReviews();
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr.toString()).toContain("must be valid UTF-8");

        writeFileSync(file, Buffer.alloc(32 * 1024 * 1024 + 1, 0x61));
        const oversized = readReviews();
        expect(oversized.exitCode).toBe(1);
        expect(oversized.stderr.toString()).toContain("exceeds 33554432 bytes");

        const source = join(sandbox, "ledger-source.jsonl");
        writeFileSync(source, valid);
        rmSync(file);
        symlinkSync(source, file);
        const linkedRead = readReviews();
        expect(linkedRead.exitCode).toBe(1);
        expect(linkedRead.stderr.toString()).toContain("must be a regular file");
        const linkedWrite = writeReview();
        expect(linkedWrite.exitCode).toBe(1);
        expect(linkedWrite.stderr.toString()).toContain("must be a regular file");
    });

    test("cleans abandoned ledger atomic temps and preserves active writers", () => {
        expect(writeReview().exitCode).toBe(0);
        const atomicId = "123e4567-e89b-42d3-a456-426614174000";
        const abandoned = `${ledgerFile()}.99999999.${atomicId}.tmp`;
        const active = `${ledgerFile()}.${process.pid}.${atomicId}.tmp`;
        writeFileSync(abandoned, "abandoned\n");
        writeFileSync(active, "active\n");

        expect(readReviews().exitCode).toBe(0);
        expect(existsSync(abandoned)).toBe(false);
        expect(readFileSync(active, "utf8")).toBe("active\n");
    });

    test("strictly parses every formal branch candidate before selecting visible rows", () => {
        expect(writeReview().exitCode).toBe(0);
        const project = join(stateRoot, "projects", slug);
        const other = join(project, "feature-reviews.jsonl");
        writeFileSync(other, "not-json\n");

        const before = readFileSync(ledgerFile(), "utf8");
        const read = readReviews();
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain(other);

        const write = writeReview();
        expect(write.exitCode).toBe(1);
        expect(write.stderr.toString()).toContain(other);
        expect(readFileSync(ledgerFile(), "utf8")).toBe(before);
    });

    test("rejects invalid task-looking candidate names and ignores atomic temporary files", () => {
        expect(writeReview().exitCode).toBe(0);
        const project = join(stateRoot, "projects", slug);
        const temp = `${ledgerFile()}.123.11111111-1111-4111-8111-111111111111.tmp`;
        writeFileSync(temp, "interrupted\n");
        expect(readReviews().exitCode).toBe(0);

        const invalid = join(project, "Feature-reviews.jsonl");
        writeFileSync(invalid, readFileSync(ledgerFile(), "utf8"));
        const read = readReviews();
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("invalid review ledger filename");
        const write = writeReview();
        expect(write.exitCode).toBe(1);
        expect(write.stderr.toString()).toContain("invalid review ledger filename");
    });

    test("rejects colliding sanitized branch filenames before reading or writing", () => {
        expect(writeReview().exitCode).toBe(0);
        git("branch", "feature/a");
        git("branch", "feature-a");
        const project = join(stateRoot, "projects", slug);
        const collisionFile = join(project, "feature-a-reviews.jsonl");
        writeFileSync(collisionFile, readFileSync(ledgerFile(), "utf8"));

        const read = readReviews();
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain(
            "review ledger branch key collision: feature-a <- feature-a, feature/a",
        );

        git("switch", "feature/a");
        const before = readFileSync(collisionFile, "utf8");
        const write = writeReview();
        expect(write.exitCode).toBe(1);
        expect(write.stderr.toString()).toContain("review ledger branch key collision");
        expect(readFileSync(collisionFile, "utf8")).toBe(before);
    });

    test("serializes concurrent writers without losing a record", async () => {
        const processes = [8, 9, 10].map((qualityScore) => {
            const child = Bun.spawn([process.execPath, REVIEW_LOG, "write"], {
                cwd: repo,
                env: childEnv(),
                stdin: "pipe",
                stdout: "pipe",
                stderr: "pipe",
            });
            child.stdin.write(JSON.stringify(reviewInput({quality_score: qualityScore})));
            child.stdin.end();
            return child;
        });
        const results = await Promise.all(processes.map(async (child) => ({
            exitCode: await child.exited,
            stderr: await new Response(child.stderr as ReadableStream<Uint8Array>).text(),
        })));
        expect(results.map((result) => result.exitCode), JSON.stringify(results))
            .toEqual([0, 0, 0]);
        const records = parseRead(readReviews().stdout.toString()).records;
        expect(records).toHaveLength(3);
        const timestamps = records.map((record) => String(record.ts));
        expect(new Set(timestamps).size).toBe(3);
        expect(timestamps).toEqual([...timestamps].sort());
    });

    test("rejects a detached HEAD instead of writing an unknown branch ledger", () => {
        git("switch", "--detach");
        const write = writeReview();
        expect(write.exitCode).toBe(1);
        expect(write.stderr.toString()).toContain("cannot resolve current branch");
        expect(existsSync(join(stateRoot, "projects", slug, "unknown-reviews.jsonl")))
            .toBe(false);

        const read = readReviews();
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("cannot resolve current branch");
    });

    test("returns an explicit empty record set when the optional family is absent", () => {
        const result = readReviews();
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = parseRead(result.stdout.toString());
        expect(output.records).toEqual([]);
        expect(output.head).toMatch(/^[a-f0-9]{7,40}$/);
        expect(existsSync(ledgerFile())).toBe(false);
    });
});
