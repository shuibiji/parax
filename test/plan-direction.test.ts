/**
 * @fileoverview 验证 Plan Direction 的固定结构、更新、读取和归档合同
 */

import {findProject, withParaxDbReadOnly} from "../lib/db";
import {projectRows} from "./helpers/artifact-handoff.ts";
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
    project: string;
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
            BASE_BRANCH: undefined,
            GIT_DIR: undefined,
            GIT_WORK_TREE: undefined,
            GIT_INDEX_FILE: undefined,
            HOME: fixture.home,
            PARAX_PROJECT_SLUG: undefined,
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
        project: join(state, "projects", "acme-widget"),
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
 * 核对冷读没有建库
 * @param value 隔离仓库夹具
 */
function expectNoDatabase(value: Fixture): void {
    expect(existsSync(join(value.state, "parax.db"))).toBe(false);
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
 * 从方向命令的回执中读取记录 ID
 * @param output 标准输出
 * @param key 固定字段
 * @returns 记录 ID 或 none
 */
function outputId(output: string, key: string): string {
    const prefix = `${key}=`;
    const line = output.split("\n").find((item) => item.startsWith(prefix));
    if (!line) {
        throw new Error(`missing ${key}`);
    }
    return line.slice(prefix.length);
}

/**
 * 读取方向的库内状态
 * @param fx 方向夹具
 * @param id 方向主键
 */
function direction(fx: Fixture, id: string) {
    return projectRows(fx.project, "SELECT * FROM parax_plan_directions WHERE id = ?", id)[0]!;
}

/**
 * 写入同项目另一日期或分支的方向
 * @param fx 方向夹具
 * @param id 方向主键
 * @param featureSlug 功能代号
 * @param content 完整方向正文
 */
function seedDirection(fx: Fixture, id: string, featureSlug: string, content: string) {
    const name = content.match(/^# Plan Direction: (.+)$/m)![1]!;
    const date = content.match(/on (\d{4}-\d{2}-\d{2})/)![1]!;
    const branch = content.match(/Branch: (\S+)/)![1]!;
    projectRows(fx.project, `INSERT INTO parax_plan_directions
        (id, created_by, created_at, updated_by, updated_at, project_id, feature_name, feature_slug,
         mode, branch, direction_date, content)
        SELECT ?, created_by, created_at, updated_by, updated_at, project_id, ?, ?, mode, ?, ?, ?
        FROM parax_plan_directions LIMIT 1`, id, name, featureSlug, branch, date, content);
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
        const path = outputId(first.stdout.toString(), "PLAN_DIRECTION");
        expect(withParaxDbReadOnly(value.state, db => findProject(db, "acme-widget")?.git_remote)).toBe("example.com/acme/widget");
        const row = direction(value, path);
        const today = String(row.direction_date);
        expect(row).toMatchObject({status: "active", feature_slug: "cache-reliability"});
        expect(statSync(join(value.state, "parax.db")).mode & 0o777).toBe(0o600);
        const initial = String(row.content);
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
        expect(initial).toContain("| 3 | Replace the cache backend | L | SKIPPED | Not needed for the selected direction |");
        expect(initial).not.toContain("\n- Replace the cache backend");

        const repeated = run(value, ["bun", CLI, "write", input(value)]);
        expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
        expect(outputId(repeated.stdout.toString(), "PLAN_DIRECTION")).toBe(path);
        expect(direction(value, path)).toEqual(row);

        const changed = run(value, ["bun", CLI, "write", input(value, {
            vision: {
                tenXCheck: "Recover without operator intervention.",
                platonicIdeal: "Every cache path has deterministic recovery.",
            },
        })]);
        expect(changed.exitCode, changed.stderr.toString()).toBe(0);
        expect(outputId(changed.stdout.toString(), "PLAN_DIRECTION")).toBe(path);
        expect(String(direction(value, path).content)).toContain("Recover without operator intervention.");
    });

    test("rejects a relative state root before writing in the repository", () => {
        const value = fixture();
        const result = run({...value, state: "relative"}, ["bun", CLI, "write", input(value)]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("ParaX state root must be absolute");
        expect(existsSync(join(value.repo, "relative"))).toBe(false);
    });

    test("returns none for empty history in a local repository without an origin", () => {
        const value = fixture();
        git(value, "remote", "remove", "origin");
        const latest = run(value, ["env", "PARAX_PROJECT_SLUG=acme-widget", "bun", CLI, "latest"]);
        expect(latest.exitCode, latest.stderr.toString()).toBe(0);
        expect(latest.stdout.toString().trim()).toBe("PLAN_DIRECTION=none");
        expectNoDatabase(value);
    });

    test("round-trips a literal None proposal and concern", () => {
        const value = fixture();
        const result = run(value, ["bun", CLI, "write", input(value, {
            scopeDecisions: [{proposal: "None", effort: "S", decision: "ACCEPTED", reasoning: "Keep label"}],
            reviewerConcerns: ["None"],
        })]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const read = run(value, ["bun", CLI, "read", outputId(result.stdout.toString(), "PLAN_DIRECTION")]);
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(read.stdout.toString()).toContain("## Accepted Scope (added to this plan)\n- None\n");
        expect(read.stdout.toString()).toContain("## Reviewer Concerns\n- None\n");
    });

    test("round-trips CRLF input, heading text in the title and escaped table cells", () => {
        const value = fixture();
        const path = input(value, {featureName: "Export ## Scope Decisions", scopeDecisions: [
            {proposal: "A | B", effort: "M", decision: "DEFERRED", reasoning: "C\\D | E"},
        ]});
        writeFileSync(path, readFileSync(path, "utf8").replaceAll("\n", "\r\n"));
        const result = run(value, ["bun", CLI, "write", path]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const saved = outputId(result.stdout.toString(), "PLAN_DIRECTION");
        const body = String(direction(value, saved).content);
        const stored = run(value, ["bun", CLI, "read", saved]);
        expect(stored.exitCode, stored.stderr.toString()).toBe(0);
        expect(stored.stdout.toString()).toBe(body);
        expect(body).toContain("| 1 | A \\| B | M | DEFERRED | C\\\\D \\| E |");
        expect(body).toContain("## Deferred to TODOS.md\n- A | B: C\\D | E");
        const outside = join(value.tmp, basename(saved));
        const eligible = body.replace("Branch: main |", "Branch: retired |");
        writeFileSync(outside, eligible);
        const read = run(value, ["bun", CLI, "read", outside]);
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("Unknown Plan Direction");
        const archive = run(value, ["bun", CLI, "archive", outside]);
        expect(archive.exitCode).toBe(1);
        expect(archive.stderr.toString()).toContain("Unknown Plan Direction");
        expect(readFileSync(outside, "utf8")).toBe(eligible);
    });

    test("uses the local project and HEAD for a detached local checkout", () => {
        const value = fixture();
        git(value, "remote", "remove", "origin");
        git(value, "checkout", "--detach");
        const slug = run(value, ["bun", join(ROOT, "bin/parax-slug.ts")]);
        expect(slug.exitCode, slug.stderr.toString()).toBe(0);
        const result = run(value, ["bun", CLI, "write", input(value)]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const path = outputId(result.stdout.toString(), "PLAN_DIRECTION");
        const read = run(value, ["bun", CLI, "read", path]);
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(read.stdout.toString()).toContain(`Branch: HEAD | Mode: EXPANSION\nRepo: local/${slug.stdout.toString().trim()}\n`);
        const latest = run(value, ["bun", CLI, "latest"]);
        expect(latest.exitCode, latest.stderr.toString()).toBe(0);
        expect(latest.stdout.toString()).toBe(`PLAN_DIRECTION=${path}\n`);
        git(value, "checkout", "main");
        const main = run(value, ["bun", CLI, "latest"]);
        expect(main.exitCode, main.stderr.toString()).toBe(0);
        expect(main.stdout.toString()).toBe("PLAN_DIRECTION=none\n");
        const candidates = run(value, ["bun", CLI, "archive-candidates"]);
        expect(candidates.exitCode, candidates.stderr.toString()).toBe(0);
        expect(candidates.stdout.toString().trim()).toBe("[]");
    });

    test("does not create the database during an empty archive scan", () => {
        const value = fixture();
        const scan = run(value, ["bun", CLI, "archive-candidates"]);
        expect(scan.exitCode, scan.stderr.toString()).toBe(0);
        expect(scan.stdout.toString().trim()).toBe("[]");
        expectNoDatabase(value);
        expect(existsSync(join(value.state, "slug-cache"))).toBe(false);
    });

    test("rejects an unknown archive target without creating the database", () => {
        const value = fixture();
        const result = run(value, ["bun", CLI, "archive", "missing"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("Unknown Plan Direction: missing");
        expectNoDatabase(value);
    });

    test("filters records by branch before validating the latest direction", () => {
        const value = fixture();
        const saved = run(value, ["bun", CLI, "write", input(value)]);
        expect(saved.exitCode, saved.stderr.toString()).toBe(0);
        const path = outputId(saved.stdout.toString(), "PLAN_DIRECTION");
        const header = String(direction(value, path).content).split("\n\n")[0]!.replace("Branch: main", "Branch: other");
        seedDirection(value, "other", "other-feature", `${header}\n\nbroken`);
        expect(run(value, ["bun", CLI, "latest"]).stdout.toString()).toBe(`PLAN_DIRECTION=${path}\n`);
        expect(run(value, ["bun", CLI, "read", "other"]).exitCode).toBe(1);
        projectRows(value.project, "UPDATE parax_plan_directions SET content = 'broken' WHERE id = ?", path);
        expect(run(value, ["bun", CLI, "latest"]).exitCode).toBe(1);
    });

    test("protects the selected release base in both archive commands", () => {
        const value = fixture();
        git(value, "checkout", "-qb", "release/1.2");
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        git(value, "checkout", "-qb", "feature");
        const cli = ["env", "BASE_BRANCH=release/1.2", "bun", CLI];
        const scan = run(value, [...cli, "archive-candidates"]);
        expect(scan.exitCode, scan.stderr.toString()).toBe(0);
        expect(scan.stdout.toString().trim()).toBe("[]");
        const archive = run(value, [...cli, "archive", path]);
        expect(archive.exitCode).toBe(1);
        expect(archive.stderr.toString()).toContain("not an archive candidate");
        expect(direction(value, path).status).toBe("active");
    });

    test("keeps the base branch active on a feature checkout at the 30-day boundary", () => {
        const value = fixture();
        const tz = "America/Los_Angeles";
        const written = run(value, ["env", `TZ=${tz}`, "bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const today = String(direction(value, path).direction_date);
        projectRows(value.project, `WITH dates(day) AS (VALUES (date(?, '-30 days')), (date(?, '-31 days')))
            INSERT INTO parax_plan_directions
                (id, created_by, created_at, updated_by, updated_at, project_id, feature_name,
                 feature_slug, mode, branch, direction_date, content)
            SELECT day, created_by, created_at, updated_by, updated_at, project_id, feature_name,
                feature_slug, mode, branch, day, replace(content, 'on ' || direction_date, 'on ' || day)
            FROM parax_plan_directions, dates WHERE id = ?`, today, today, path);
        git(value, "checkout", "-qb", "feature");
        const scan = run(value, ["env", `TZ=${tz}`, "bun", CLI, "archive-candidates"]);
        expect(scan.exitCode, scan.stderr.toString()).toBe(0);
        const expired = new Date(Date.parse(today) - 31 * 86_400_000).toISOString().slice(0, 10);
        expect(JSON.parse(scan.stdout.toString())).toEqual([
            {path: expired, reasons: ["older_than_30_days"]},
        ]);
    });

    test("omits Platonic Ideal for selective expansion and reads the current branch direction", () => {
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
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const content = String(direction(value, path).content);
        expect(content).toContain("Mode: SELECTIVE EXPANSION");
        expect(content).not.toContain("### Platonic Ideal");
        expect(content).not.toContain("## Reviewer Concerns");

        const latest = run(value, ["bun", CLI, "latest"]);
        expect(latest.exitCode, latest.stderr.toString()).toBe(0);
        expect(outputId(latest.stdout.toString(), "PLAN_DIRECTION")).toBe(path);
        const read = run(value, ["bun", CLI, "read", path]);
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(read.stdout.toString()).toBe(content);
    });

    test("keeps heading examples inside fenced vision text on write and read", () => {
        const value = fixture();
        const vision = {
            tenXCheck: "```markdown\n# Example\n### Platonic Ideal\n\n## Scope Decisions\n```",
            platonicIdeal: "~~~\n### Platonic Ideal\n~~~",
        };
        const written = run(value, ["bun", CLI, "write", input(value, {vision})]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const read = run(value, ["bun", CLI, "read", outputId(written.stdout.toString(), "PLAN_DIRECTION")]);
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(read.stdout.toString()).toContain(`### 10x Check\n${vision.tenXCheck}\n\n### Platonic Ideal\n${vision.platonicIdeal}`);
    });

    test("rejects unclosed vision fences before they hide the next section", () => {
        const value = fixture();
        const unclosed = "~~~text\nexample";
        for (const vision of [
            {tenXCheck: unclosed, platonicIdeal: "Reliable"},
            {tenXCheck: "Reliable", platonicIdeal: unclosed},
            {tenXCheck: `## Scope Decisions\n${unclosed}`, platonicIdeal: "Reliable"},
        ]) {
            const write = run(value, ["bun", CLI, "write", input(value, {vision})]);
            expect(write.exitCode).toBe(1);
            const field = vision.tenXCheck === "Reliable" ? "platonicIdeal" : "tenXCheck";
            expect(write.stderr.toString()).toContain(`vision.${field} must be non-empty Markdown without headings`);
            expectNoDatabase(value);
        }
        const written = run(value, ["bun", CLI, "write", input(value)]);
        const id = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        projectRows(value.project, "UPDATE parax_plan_directions SET content = ? WHERE id = ?",
            String(direction(value, id).content).replace("Every cache path has deterministic recovery.", unclosed), id);
        const read = run(value, ["bun", CLI, "read", id]);
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("Plan Direction vision headings do not match mode");
    });

    test("rejects Setext headings in vision input and stored directions", () => {
        const value = fixture();
        const tenXCheck = "Recovery\n---\nRetry once.";
        const rejected = run(value, ["bun", CLI, "write", input(value, {vision: {tenXCheck, platonicIdeal: "Reliable"}})]);
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr.toString()).toContain("vision.tenXCheck must be non-empty Markdown without headings");
        expectNoDatabase(value);
        const written = run(value, ["bun", CLI, "write", input(value)]);
        const id = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        projectRows(value.project, "UPDATE parax_plan_directions SET content = ? WHERE id = ?",
            String(direction(value, id).content).replace("Every cache path has deterministic recovery.", tenXCheck), id);
        const read = run(value, ["bun", CLI, "read", id]);
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("Plan Direction vision headings do not match mode");
    });

    test("rejects invalid semantic input before creating an artifact", () => {
        const value = fixture();
        const invalid: [Record<string, unknown>, string][] = [
            [{mode: "HOLD_SCOPE"}, "mode must be SCOPE_EXPANSION or SELECTIVE_EXPANSION"],
            [{featureSlug: "Unsafe Slug"}, "featureSlug must use lowercase kebab-case"],
            [{vision: {tenXCheck: "Valid", platonicIdeal: null}}, "vision.platonicIdeal must be a string"],
            [{scopeDecisions: [{
                proposal: "Invalid effort",
                effort: "XL",
                decision: "ACCEPTED",
                reasoning: "Invalid",
            }]}, "scopeDecisions[0].effort must be S, M, or L"],
            [{unknown: true}, "Plan Direction input fields must be exactly:"],
        ];
        for (const [overrides, reason] of invalid) {
            const result = run(value, ["bun", CLI, "write", input(value, overrides)]);
            expect(result.exitCode, JSON.stringify(overrides)).toBe(1);
            expect(result.stderr.toString()).toContain(reason);
        }
        expectNoDatabase(value);
    });

    test("rejects a direction whose derived lists no longer match its decisions", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        projectRows(value.project, "UPDATE parax_plan_directions SET content = ?",
            String(direction(value, path).content).replace(
                "## Accepted Scope (added to this plan)\n- Add automatic recovery",
                "## Accepted Scope (added to this plan)\n- Different proposal",
            ),
        );

        const read = run(value, ["bun", CLI, "read", path]);
        expect(read.exitCode).toBe(1);
        expect(read.stderr.toString()).toContain("scope lists do not match decisions");
        const latest = run(value, ["bun", CLI, "latest"]);
        expect(latest.exitCode).toBe(1);
        expect(latest.stderr.toString()).toContain("scope lists do not match decisions");
    });

    test("rejects archiving a direction overwritten by the current branch before the write lock", () => {
        const value = fixture();
        git(value, "checkout", "-qb", "feature-merged");
        const write = [CLI, "write", input(value)];
        const written = run(value, ["bun", ...write]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const id = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        git(value, "checkout", "main");
        const probe = join(value.tmp, "rewrite-direction.ts");
        // 在归档申请项目写锁前，让当前分支覆写同日同名的方向
        writeFileSync(probe, `import {Database} from "bun:sqlite";
import {execFileSync} from "node:child_process";
const run = Database.prototype.run;
Database.prototype.run = function(sql, ...args) {
    if (sql === "BEGIN IMMEDIATE" && this.filename.endsWith("parax.db")) {
        Database.prototype.run = run;
        execFileSync(process.execPath, ${JSON.stringify(write)});
    }
    return run.call(this, sql, ...args);
};`);
        const result = run(value, ["bun", "--preload", probe, CLI, "archive", id]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("Plan Direction is not an archive candidate");
        expect(direction(value, id)).toMatchObject({branch: "main", status: "active", archived_at: null});
    });

    test("lists candidates without moving them and archives only an approved candidate", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const current = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const currentContent = String(direction(value, current).content);
        const oldDate = "2020-01-01";
        const old = crypto.randomUUID();
        const oldContent = currentContent.replace(/Generated by \/plan-review on \d{4}-\d{2}-\d{2}/, `Generated by /plan-review on ${oldDate}`);
        seedDirection(value, old, "cache-reliability", oldContent);

        const candidates = run(value, ["bun", CLI, "archive-candidates"]);
        expect(candidates.exitCode, candidates.stderr.toString()).toBe(0);
        const parsed = JSON.parse(candidates.stdout.toString()) as Array<{
            path: string;
            reasons: string[];
        }>;
        expect(parsed).toContainEqual({path: old, reasons: ["older_than_30_days"]});
        expect(direction(value, old).status).toBe("active");
        expect(direction(value, old).archived_at).toBeNull();

        const archived = run(value, ["bun", CLI, "archive", old]);
        expect(archived.exitCode, archived.stderr.toString()).toBe(0);
        const archivedId = outputId(
            archived.stdout.toString(),
            "PLAN_DIRECTION_ARCHIVED",
        );
        expect(archivedId).toBe(old);
        expect(direction(value, old).status).toBe("archived");
        expect(String(direction(value, archivedId).content)).toContain(`on ${oldDate}`);

        const repeated = run(value, ["bun", CLI, "archive", old]);
        expect(repeated.exitCode).toBe(1);
        expect(repeated.stderr.toString()).toContain("archive target must be an active Plan Direction");
        const restored = run(value, ["bun", CLI, "read", archivedId]);
        expect(restored.exitCode, restored.stderr.toString()).toBe(0);
        expect(restored.stdout.toString()).toBe(oldContent);
        const rejected = run(value, ["bun", CLI, "archive", current]);
        expect(rejected.exitCode).toBe(1);
        expect(direction(value, current).status).toBe("active");
    });

    test("archives two successive directions for the same daily feature", () => {
        const value = fixture();
        git(value, "branch", "feature-merged");
        const ids: string[] = [];
        for (const featureName of ["First", "Second"]) {
            git(value, "checkout", "feature-merged");
            const written = run(value, ["bun", CLI, "write", input(value, {featureName})]);
            expect(written.exitCode, written.stderr.toString()).toBe(0);
            const id = outputId(written.stdout.toString(), "PLAN_DIRECTION");
            ids.push(id);
            git(value, "checkout", "main");
            const archived = run(value, ["bun", CLI, "archive", id]);
            expect(archived.exitCode, archived.stderr.toString()).toBe(0);
            expect(outputId(archived.stdout.toString(), "PLAN_DIRECTION_ARCHIVED")).toBe(id);
        }
        expect(ids[1]).not.toBe(ids[0]);
        const rows = projectRows(value.project, "SELECT * FROM parax_plan_directions ORDER BY rowid");
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({id: ids[0], status: "archived", feature_name: "First", archived_at: expect.any(String)});
        expect(rows[1]).toMatchObject({id: ids[1], status: "archived", feature_name: "Second", archived_at: expect.any(String),
            direction_date: rows[0]!.direction_date, feature_slug: rows[0]!.feature_slug});
    });

    test("a later day creates a new direction and retains the earlier record", () => {
        const value = fixture();
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const today = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const todayDate = String(direction(value, today).direction_date);
        const earlierDate = new Date(Date.parse(`${todayDate}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10);
        const earlierContent = String(direction(value, today).content).replace(`on ${todayDate}`, `on ${earlierDate}`);
        projectRows(value.project, "UPDATE parax_plan_directions SET direction_date = ?, content = ? WHERE id = ?", earlierDate, earlierContent, today);
        const rewritten = run(value, ["bun", CLI, "write", input(value, {reviewerConcerns: ["Recovery owner confirmed"]})]);
        expect(rewritten.exitCode, rewritten.stderr.toString()).toBe(0);
        const latest = outputId(rewritten.stdout.toString(), "PLAN_DIRECTION");
        expect(latest).not.toBe(today);
        expect(String(direction(value, latest).content)).toContain(`Generated by /plan-review on ${todayDate}`);
        expect(String(direction(value, latest).content)).toContain("Recovery owner confirmed");
        expect(String(direction(value, today).content)).toBe(earlierContent);
    });

    test("treats a branch merged into the current branch as an archive candidate", () => {
        const value = fixture();
        git(value, "branch", "feature-merged");
        const written = run(value, ["bun", CLI, "write", input(value)]);
        expect(written.exitCode, written.stderr.toString()).toBe(0);
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const merged = crypto.randomUUID();
        seedDirection(value, merged, "merged-feature",
            String(direction(value, path).content)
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
        const path = outputId(written.stdout.toString(), "PLAN_DIRECTION");
        const detached = crypto.randomUUID();
        seedDirection(value, detached, "retired",
            String(direction(value, path).content)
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
