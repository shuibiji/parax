/**
 * @fileoverview 验证 Plan Direction 的固定结构、更新、读取和归档合同
 */

import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-plan-direction.ts");
const roots: string[] = [];

type Fixture = {
    repo: string;
    home: string;
    state: string;
    tmp: string;
    directionDir: string;
};

/**
 * 在隔离目录运行子进程
 * @param fixture 测试环境
 * @param command 命令参数
 * @returns 子进程结果
 */
function run(fixture: Fixture, command: string[]) {
    return Bun.spawnSync(command, {
        cwd: fixture.repo,
        env: {
            ...process.env,
            HOME: fixture.home,
            PARAX_STATE_ROOT: fixture.state,
            TMPDIR: fixture.tmp,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
}

/**
 * 执行必须成功的 Git 命令
 * @param fixture 测试环境
 * @param args Git 参数
 */
function git(fixture: Fixture, ...args: string[]): void {
    const result = run(fixture, ["git", ...args]);
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 创建带 origin 的隔离 Git 仓库
 * @returns 测试环境
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-plan-direction-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const state = join(root, "state");
    const tmp = join(root, "tmp");
    for (const path of [repo, home, state, tmp]) {
        mkdirSync(path, {recursive: true});
    }
    const value = {
        repo,
        home,
        state,
        tmp,
        directionDir: join(state, "projects", "acme-widget", "plan-directions"),
    };
    git(value, "init", "-q", "-b", "main");
    git(value, "config", "user.name", "plan direction fixture");
    git(value, "config", "user.email", "direction@fixture.test");
    git(value, "remote", "add", "origin", "https://example.com/acme/widget.git");
    writeFileSync(join(repo, "README.md"), "fixture\n");
    git(value, "add", "README.md");
    git(value, "commit", "-qm", "seed");
    return value;
}

/**
 * 写入 Plan Direction 语义输入
 * @param fixture 测试环境
 * @param overrides 顶层字段覆盖值
 * @returns 输入文件路径
 */
function input(
    fixture: Fixture,
    overrides: Record<string, unknown> = {},
): string {
    const path = join(fixture.tmp, `input-${crypto.randomUUID()}.json`);
    writeFileSync(path, `${JSON.stringify({
        featureName: "Cache Reliability",
        featureSlug: "cache-reliability",
        mode: "SCOPE_EXPANSION",
        vision: {
            tenXCheck: "Make cache recovery automatic and observable.",
            platonicIdeal: "Every cache path has deterministic recovery.",
        },
        scopeDecisions: [
            {
                proposal: "Add automatic recovery",
                effort: "M",
                reasoning: "Required for the complete workflow",
                decision: "ACCEPTED",
            },
            {
                proposal: "Add operator dashboard",
                effort: "S",
                decision: "DEFERRED",
                reasoning: "Useful after the recovery path ships",
            },
            {
                proposal: "Replace the cache backend",
                effort: "L",
                decision: "SKIPPED",
                reasoning: "Not needed for the selected direction",
            },
        ],
        reviewerConcerns: ["Recovery ownership remains unclear"],
        ...overrides,
    }, null, 2)}\n`);
    return path;
}

/**
 * 读取命令输出中的路径值
 * @param output 标准输出
 * @param key 固定字段
 * @returns 绝对路径或 none
 */
function outputPath(output: string, key: string): string {
    const prefix = `${key}=`;
    const line = output.split("\n").find((item) => item.startsWith(prefix));
    if (!line) {
        throw new Error(`missing ${key}`);
    }
    return line.slice(prefix.length);
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("Plan Direction artifact", () => {
    test("renders fixed expansion structure and atomically replaces the same daily feature", () => {
        const value = fixture();
        const first = run(value, ["bun", CLI, "write", input(value)]);
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        const path = outputPath(first.stdout.toString(), "PLAN_DIRECTION");
        const generated = /^(\d{4}-\d{2}-\d{2})-cache-reliability\.md$/.exec(basename(path));
        expect(generated).not.toBeNull();
        const today = generated![1]!;
        expect(path).toBe(join(value.directionDir, `${today}-cache-reliability.md`));
        expect(statSync(path).mode & 0o777).toBe(0o600);
        const initial = readFileSync(path, "utf8");
        expect(initial).toContain("---\nstatus: ACTIVE\n---\n");
        expect(initial).toContain(`# Plan Direction: Cache Reliability\nGenerated by /plan-review on ${today}`);
        expect(initial).toContain("Branch: main | Mode: EXPANSION");
        expect(initial).toContain("Repo: acme/widget");
        expect(initial).toContain("### 10x Check\nMake cache recovery automatic and observable.");
        expect(initial).toContain("### Platonic Ideal\nEvery cache path has deterministic recovery.");
        expect(initial).toContain("| 1 | Add automatic recovery | M | ACCEPTED | Required for the complete workflow |");
        expect(initial).toContain("## Accepted Scope (added to this plan)\n- Add automatic recovery");
        expect(initial).toContain("## Deferred to TODOS.md\n- Add operator dashboard: Useful after the recovery path ships\n");
        expect(initial).toContain("## Reviewer Concerns\n- Recovery ownership remains unclear");
        expect(initial).not.toContain("\n- Replace the cache backend\n");

        const repeated = run(value, ["bun", CLI, "write", input(value)]);
        expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
        expect(readFileSync(path, "utf8")).toBe(initial);

        const changed = run(value, ["bun", CLI, "write", input(value, {
            vision: {
                tenXCheck: "Recover without operator intervention.",
                platonicIdeal: "Every cache path has deterministic recovery.",
            },
        })]);
        expect(changed.exitCode, changed.stderr.toString()).toBe(0);
        expect(outputPath(changed.stdout.toString(), "PLAN_DIRECTION")).toBe(path);
        expect(readFileSync(path, "utf8")).toContain("Recover without operator intervention.");
    });

    test("returns none for empty history in a local repository without an origin", () => {
        const value = fixture();
        git(value, "remote", "remove", "origin");
        const latest = run(value, ["env", "PARAX_PROJECT_SLUG=acme-widget", "bun", CLI, "latest"]);
        expect(latest.exitCode, latest.stderr.toString()).toBe(0);
        expect(latest.stdout.toString().trim()).toBe("PLAN_DIRECTION=none");
        expect(existsSync(value.directionDir)).toBe(false);
    });

    test("omits Platonic Ideal for selective expansion and reads the latest matching branch", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value, {
            featureName: "Targeted Reliability",
            featureSlug: "targeted-reliability",
            mode: "SELECTIVE_EXPANSION",
            vision: {
                tenXCheck: "Add only the recovery path that pays for itself.",
                platonicIdeal: null,
            },
            reviewerConcerns: [],
        })]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        const content = readFileSync(path, "utf8");
        expect(content).toContain("Mode: SELECTIVE EXPANSION");
        expect(content).not.toContain("### Platonic Ideal");
        expect(content).not.toContain("## Reviewer Concerns");

        const latest = run(value, ["bun", CLI, "latest"]);
        expect(latest.exitCode, latest.stderr.toString()).toBe(0);
        expect(outputPath(latest.stdout.toString(), "PLAN_DIRECTION")).toBe(path);
        const read = run(value, ["bun", CLI, "read", path]);
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(read.stdout.toString()).toBe(content);
    });

    test("rejects invalid semantic input before creating an artifact", () => {
        const value = fixture();
        const invalid = [
            {mode: "HOLD_SCOPE"},
            {featureSlug: "Unsafe Slug"},
            {vision: {tenXCheck: "Valid", platonicIdeal: null}},
            {scopeDecisions: [{
                proposal: "Invalid effort",
                effort: "XL",
                decision: "ACCEPTED",
                reasoning: "Invalid",
            }]},
            {unknown: true},
        ];
        for (const overrides of invalid) {
            const result = run(value, ["bun", CLI, "write", input(value, overrides)]);
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
        }
        expect(existsSync(value.directionDir)).toBe(false);
    });

    test("rejects a direction whose derived lists no longer match its decisions", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        writeFileSync(
            path,
            readFileSync(path, "utf8").replace(
                "## Accepted Scope (added to this plan)\n- Add automatic recovery",
                "## Accepted Scope (added to this plan)\n- Different proposal",
            ),
        );

        const read = run(value, ["bun", CLI, "read", path]);
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("scope lists do not match decisions");
        const latest = run(value, ["bun", CLI, "latest"]);
        expect(latest.exitCode).toBe(1);
    });

    test("lists candidates without moving them and archives only an approved candidate", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const current = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        const currentContent = readFileSync(current, "utf8");
        const oldDate = "2020-01-01";
        const old = join(value.directionDir, `${oldDate}-cache-reliability.md`);
        writeFileSync(
            old,
            currentContent.replace(
                /Generated by \/plan-review on \d{4}-\d{2}-\d{2}/,
                `Generated by /plan-review on ${oldDate}`,
            ),
        );

        const candidates = run(value, ["bun", CLI, "archive-candidates"]);
        expect(candidates.exitCode, candidates.stderr.toString()).toBe(0);
        const parsed = JSON.parse(candidates.stdout.toString()) as Array<{
            path: string;
            reasons: string[];
        }>;
        expect(parsed).toContainEqual({path: old, reasons: ["older_than_30_days"]});
        expect(existsSync(old)).toBe(true);
        expect(existsSync(join(value.directionDir, "archive", basename(old)))).toBe(false);

        const archived = run(value, ["bun", CLI, "archive", old]);
        expect(archived.exitCode, archived.stderr.toString()).toBe(0);
        const archivedPath = outputPath(
            archived.stdout.toString(),
            "PLAN_DIRECTION_ARCHIVED",
        );
        expect(archivedPath).toBe(join(value.directionDir, "archive", basename(old)));
        expect(existsSync(old)).toBe(false);
        expect(readFileSync(archivedPath, "utf8")).toContain(`on ${oldDate}`);

        const archivedBefore = readFileSync(archivedPath, "utf8");
        const restored = run(value, ["bun", CLI, "read", archivedPath]);
        expect(restored.exitCode, restored.stderr.toString()).toBe(0);
        expect(restored.stdout.toString()).toBe(archivedBefore);
        writeFileSync(old, archivedBefore);
        const collision = run(value, ["bun", CLI, "archive", old]);
        expect(collision.exitCode).toBe(1);
        expect(readFileSync(archivedPath, "utf8")).toBe(archivedBefore);
        expect(existsSync(old)).toBe(true);

        const rejected = run(value, ["bun", CLI, "archive", current]);
        expect(rejected.exitCode).toBe(1);
        expect(existsSync(current)).toBe(true);
    });

    test("a later day's write creates a new file and keeps the earlier day's file", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const today = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        const todayDate = basename(today).slice(0, 10);
        const earlierDate = new Date(Date.parse(`${todayDate}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
        const earlier = join(value.directionDir, `${earlierDate}-cache-reliability.md`);
        const earlierContent = readFileSync(today, "utf8").replace(`on ${todayDate}`, `on ${earlierDate}`);
        writeFileSync(earlier, earlierContent);
        rmSync(today);
        const rewritten = run(value, ["bun", CLI, "write", input(value, {reviewerConcerns: ["Recovery owner confirmed"]})]);
        expect(rewritten.exitCode, rewritten.stderr.toString()).toBe(0);
        expect(outputPath(rewritten.stdout.toString(), "PLAN_DIRECTION")).toBe(today);
        expect(readFileSync(today, "utf8")).toContain(`Generated by /plan-review on ${todayDate}`);
        expect(readFileSync(today, "utf8")).toContain("Recovery owner confirmed");
        expect(readFileSync(earlier, "utf8")).toBe(earlierContent);
    });

    test("treats a branch merged into the current branch as an archive candidate", () => {
        const value = fixture();
        git(value, "branch", "feature-merged");
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        const generatedDate = basename(path).slice(0, 10);
        const merged = join(value.directionDir, `${generatedDate}-merged-feature.md`);
        writeFileSync(
            merged,
            readFileSync(path, "utf8")
                .replace("# Plan Direction: Cache Reliability", "# Plan Direction: Merged Feature")
                .replace("Branch: main | Mode:", "Branch: feature-merged | Mode:"),
        );
        const candidates = run(value, ["bun", CLI, "archive-candidates"]);
        expect(candidates.exitCode, candidates.stderr.toString()).toBe(0);
        expect(JSON.parse(candidates.stdout.toString())).toContainEqual({
            path: merged,
            reasons: ["branch_merged"],
        });
    });

    test("treats a missing branch as an archive candidate", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputPath(written.stdout.toString(), "PLAN_DIRECTION");
        const generatedDate = basename(path).slice(0, 10);
        const detached = join(value.directionDir, `${generatedDate}-retired.md`);
        writeFileSync(
            detached,
            readFileSync(path, "utf8")
                .replace("# Plan Direction: Cache Reliability", "# Plan Direction: Retired")
                .replace("Branch: main | Mode:", "Branch: retired | Mode:"),
        );
        const candidates = run(value, ["bun", CLI, "archive-candidates"]);
        expect(candidates.exitCode, candidates.stderr.toString()).toBe(0);
        expect(JSON.parse(candidates.stdout.toString())).toContainEqual({
            path: detached,
            reasons: ["branch_deleted"],
        });
    });
});
