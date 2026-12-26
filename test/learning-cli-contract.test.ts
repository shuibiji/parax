/**
 * @fileoverview 验证 Learning CLI 的标准输入和严格参数合同
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {LEARNING_SUBCOMMANDS} from "../bin/parax-learning.ts";
import {findProject, withParaxDbReadOnly, withProjectWrite} from "../lib/db";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

// 仓库最上层目录与隔离的用户目录
const ROOT = join(import.meta.dir, "..");
let HOME = UNINITIALIZED_DIR;

/**
 * 在隔离目录中运行 Learning CLI 并保留输出
 * @param args 命令参数
 * @param stdin 可选标准输入
 * @param env 环境变量覆盖值
 * @param cwd 执行命令的项目目录
 * @returns 子进程状态与输出
 */
function runResult(args: string[], stdin?: string, env: NodeJS.ProcessEnv = {}, cwd = HOME): {status: number; stdout: string; stderr: string} {
    const processResult = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-learning.ts"), ...args], {
        cwd,
        env: {...process.env, HOME, TMPDIR: HOME, PARAX_PROJECT_SLUG: "cli-contract", PARAX_STATE_ROOT: join(HOME, ".parax"), ...env},
        ...(stdin === undefined ? {} : {stdin: Buffer.from(stdin)}),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: processResult.exitCode,
        stdout: processResult.stdout.toString(),
        stderr: processResult.stderr.toString(),
    };
}

/**
 * 在隔离目录中运行 Learning CLI
 * @param args 命令参数
 * @param stdin 可选标准输入
 * @returns 进程退出码
 */
function run(args: string[], stdin?: string): number {
    return runResult(args, stdin).status;
}

beforeAll(() => {
    HOME = mkdtempSync(join(tmpdir(), "parax-cli-contract-"));
});

afterAll(() => {
    rmSync(HOME, {recursive: true, force: true});
});

describe("log reads object JSON from stdin without positional arguments", () => {
    test("rejects a legacy positional JSON payload", () => {
        expect(run(["log", '{"type":"pitfall","key":"k","insight":"i","confidence":8}']))
            .toBe(1);
    });

    test("rejects legacy slug and JSON positional arguments", () => {
        expect(run(["log", "some-slug", '{"type":"pitfall"}'])).toBe(1);
    });

    test("rejects non-object JSON values", () => {
        for (const invalid of ['"hello"', "[1,2]", "123", "null"]) {
            expect(run(["log"], invalid)).toBe(1);
        }
    });

    test("rejects empty stdin", () => {
        expect(run(["log"], "")).toBe(1);
    });

    test("accepts object JSON from stdin without positional arguments", () => {
        expect(run([
            "log",
        ], '{"type":"pitfall","key":"cli-ok","insight":"contract holds","confidence":8,"source":"observed"}'))
            .toBe(0);
    });
});

describe("search parses flags strictly", () => {
    test("rejects missing numeric values and stray positional arguments", () => {
        expect(run(["search", "--limit", "--unknown"])).toBe(1);
        expect(run(["search", "--query", "--limit", "5"])).toBe(1);
        expect(run(["search", "--limit", "--type", "pitfall"])).toBe(1);
    });

    test("rejects missing flag values", () => {
        expect(run(["search", "--limit"])).toBe(1);
        expect(run(["search", "--type"])).toBe(1);
        expect(run(["search", "--query"])).toBe(1);
    });

    test("requires a positive integer limit", () => {
        for (const invalid of ["abc", "0", "-5", "1.5", "12abc"]) {
            expect(run(["search", "--limit", invalid])).toBe(1);
        }
    });

    test("rejects unknown options", () => {
        for (const flag of ["--bogus", "--cross-project"]) {
            const result = runResult(["search", flag]);
            expect(result.status).toBe(1);
            expect(result.stderr.trim()).toBe(`learning search: unknown option "${flag}"`);
        }
    });

    test("rejects legacy slug positional arguments", () => {
        expect(run(["search", "some-slug"])).toBe(1);
        expect(run(["search", "some-slug", "--limit", "5"])).toBe(1);
    });

    test("rejects an unsupported type", () => {
        expect(run(["search", "--type", "not-a-type"])).toBe(1);
    });

    test.each(["--timeout", "--limit"])("searches the literal option-shaped query %s", (query) => {
        const env = {PARAX_PROJECT_SLUG: `query${query}`};
        const saved = runResult(["log"], JSON.stringify({
            type: "operational",
            key: "command-options",
            insight: "Use --timeout and --limit for command options.",
            confidence: 8,
            source: "user-stated",
        }), env);
        expect(saved.status, saved.stderr).toBe(0);
        const result = runResult(["search", "--query", query, "--limit", "20"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).map((record: {key: string}) => record.key))
            .toEqual(["command-options"]);
    });

    test("writes a complete large search result through a pipe", () => {
        const env = {PARAX_PROJECT_SLUG: "large-search"};
        const insight = "large output ".repeat(65536);
        const saved = runResult(["log"], JSON.stringify({type: "tool", key: "pipe", insight, confidence: 8}), env);
        expect(saved.status, saved.stderr).toBe(0);
        const result = runResult(["search"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject([{key: "pipe", insight}]);
    });

    test("accepts supported flag combinations", () => {
        expect(run(["search"])).toBe(0);
        expect(run(["search", "--limit", "5"])).toBe(0);
        expect(run(["search", "--type", "pitfall"])).toBe(0);
        expect(run(["search", "--type", "pitfall", "--query", "contract", "--limit", "3"]))
            .toBe(0);
    });
});

describe("stats summarizes visible records through the production reader", () => {
    test("returns a closed summary and rejects positional arguments", () => {
        expect(LEARNING_SUBCOMMANDS).toContain("stats");
        expect(run(["stats", "legacy-slug"])).toBe(1);
        const env = {PARAX_PROJECT_SLUG: "stats-contract"};
        const saved = runResult(["log"], JSON.stringify({type: "pattern", key: "stats-row",
            insight: "summary contract", confidence: 7, source: "observed"}), env);
        expect(saved.status, saved.stderr).toBe(0);
        const result = runResult(["stats"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        const stats = JSON.parse(result.stdout) as Record<string, unknown>;
        expect(Object.keys(stats)).toEqual([
            "rawCount",
            "visibleCount",
            "averageConfidence",
            "byType",
            "bySource",
        ]);
        expect(stats.rawCount).toBe(1);
        expect(stats.visibleCount).toBe(1);
        expect(Object.keys(stats.byType as Record<string, number>)).toEqual([
            "pattern",
            "pitfall",
            "preference",
            "architecture",
            "tool",
            "operational",
            "investigation",
        ]);
        expect((stats.byType as Record<string, number>).pattern).toBe(1);
    });
});

describe("visible learning statistics", () => {
    test("counts raw rows separately from visible types sources and confidence", () => {
        const env = {PARAX_PROJECT_SLUG: "stats-visibility"};
        const old = {type: "pattern", key: "same", insight: "old", confidence: 10, source: "observed"};
        expect(runResult(["log"], JSON.stringify(old), env).status).toBe(0);
        expect(runResult(["log"], JSON.stringify({...old, confidence: 7, source: "user-stated"}), env).status).toBe(0);
        expect(runResult(["log"], JSON.stringify({type: "tool", key: "same", insight: "new", confidence: 6}), env).status).toBe(0);
        withProjectWrite(join(HOME, ".parax"), env.PARAX_PROJECT_SLUG, (db, project, user) => {
            db.run(`INSERT INTO parax_learnings (id, created_by, created_at, updated_by, updated_at,
                project_id, category, topic_key, insight, confidence, source)
                SELECT column2, ?1, ?2, ?1, ?2, ?3, column1, column2, 'sample', column3, column4 FROM (VALUES
                    ('tool', 'zero-score', 0, 'inferred'), ('__proto__', 'custom-a', 8, 'constructor'),
                    ('constructor', 'custom-b', 8, '__proto__'), ('a::b', 'c', 6, 'cross-model'), ('a', 'b::c', 3, 'observed'))`,
            [user, "2026-01-01T00:00:00.000Z", project]);
        });
        const result = runResult(["stats"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        const stats = JSON.parse(result.stdout);
        expect(stats).toEqual({rawCount: 8, visibleCount: 7, averageConfidence: 5.4,
            byType: {pattern: 1, pitfall: 0, preference: 0, architecture: 0, tool: 2, operational: 0, investigation: 0,
                ["__proto__"]: 1, constructor: 1, "a::b": 1, a: 1},
            bySource: {observed: 1, "user-stated": 1, inferred: 1, "cross-model": 1, unknown: 1, constructor: 1, ["__proto__"]: 1}});
        for (const distribution of [stats.byType, stats.bySource]) {
            expect(Object.values(distribution).reduce<number>((sum, count) => sum + Number(count), 0)).toBe(stats.visibleCount);
        }
        const search = runResult(["search", "--limit", "100"], undefined, env);
        expect(search.status, search.stderr).toBe(0);
        expect(JSON.parse(search.stdout)).toHaveLength(stats.visibleCount);
    });

    test("ignores an old ledger without importing or editing it", () => {
        const env = {PARAX_PROJECT_SLUG: "stats-empty", PARAX_STATE_ROOT: join(HOME, "cold")};
        const dir = join(env.PARAX_STATE_ROOT, "projects", env.PARAX_PROJECT_SLUG);
        mkdirSync(dir, {recursive: true});
        const file = join(dir, "learnings.jsonl");
        const original = JSON.stringify({type: "tool", key: "legacy", insight: "marker", confidence: 8});
        writeFileSync(file, original);
        const result = runResult(["stats"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        const stats = JSON.parse(result.stdout);
        expect(stats).toMatchObject({rawCount: 0, visibleCount: 0, averageConfidence: 0});
        expect(Object.values(stats.byType).every((count) => count === 0)).toBe(true);
        expect(Object.values(stats.bySource).every((count) => count === 0)).toBe(true);
        expect(JSON.parse(runResult(["search"], undefined, env).stdout)).toEqual([]);
        expect(readFileSync(file, "utf8")).toBe(original);
        expect(existsSync(join(env.PARAX_STATE_ROOT, "parax.db"))).toBe(false);
    });
});

describe("configured Learning state root", () => {
    test("rejects explicit empty and relative state roots before accessing a ledger", () => {
        const input = JSON.stringify({type: "tool", key: "bad-root", insight: "sample", confidence: 8});
        const slug = "invalid-root";
        for (const root of ["relative-state", ""]) {
            const env = {PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: slug};
            for (const cmd of LEARNING_SUBCOMMANDS) {
                const result = runResult([cmd], cmd === "remove" ? '{"type":"tool","key":"bad-root"}' : input, env);
                expect(result.status).toBe(1);
                expect(result.stderr.trim()).toBe("ParaX state root must be absolute");
            }
            expect(existsSync(join(HOME, root || ".parax", "projects", slug))).toBe(false);
            expect(existsSync(join(HOME, root, "parax.db"))).toBe(false);
            expect(withParaxDbReadOnly(join(HOME, ".parax"), db => findProject(db, slug))).toBeNull();
        }
    });

    test("remove returns zero without creating the database on a cold project", () => {
        const root = join(HOME, "cold-remove");
        const result = runResult(["remove"], '{"type":"tool","key":"missing"}', {PARAX_STATE_ROOT: root});
        expect(result).toEqual({status: 0, stdout: "REMOVED: 0\n", stderr: ""});
        expect(existsSync(join(root, "parax.db"))).toBe(false);
        expect(existsSync(join(root, "projects"))).toBe(false);
    });

    test("first learning write blocks search and removal from a different Git remote with the same slug", () => {
        const env = {PARAX_PROJECT_SLUG: undefined, PARAX_STATE_ROOT: join(HOME, "remote-state")};
        const a = join(HOME, "host-a");
        const b = join(HOME, "host-b");
        for (const [cwd, host] of [[a, "host-a"], [b, "host-b"]] as const) {
            expect(Bun.spawnSync(["git", "init", "-q", cwd]).exitCode).toBe(0);
            expect(Bun.spawnSync(["git", "-C", cwd, "remote", "add", "origin", `https://${host}.example/org/app.git`]).exitCode).toBe(0);
        }
        const identity = {type: "pattern", key: "local"};
        const input = {...identity, insight: "Project A only", confidence: 8};
        const saved = runResult(["log"], JSON.stringify(input), env, a);
        expect(saved.status, saved.stderr).toBe(0);
        const search = runResult(["search"], undefined, env, b);
        const removal = runResult(["remove"], JSON.stringify(identity), env, b);
        const denied = {status: 1, stdout: "", stderr: expect.stringContaining("belongs to a different Git remote")};
        expect([search, removal]).toEqual([denied, denied]);
        expect(JSON.parse(runResult(["search"], undefined, env, a).stdout)).toMatchObject([input]);
    });

    test("log search stats and remove use only the current project in the configured directory", () => {
        const input = {type: "pattern", key: "state-local", insight: "State root contract", confidence: 8, source: "user-stated"};
        const legacy = runResult(["log"], JSON.stringify({...input, key: "home-only"}), {PARAX_STATE_ROOT: undefined});
        expect(legacy.status, legacy.stderr).toBe(0);
        const before = runResult(["search"], undefined, {PARAX_STATE_ROOT: undefined}).stdout;
        const state = join(HOME, "configured-state");
        const env = {PARAX_STATE_ROOT: state};
        const saved = runResult(["log"], JSON.stringify(input), env);
        expect(saved.status, saved.stderr).toBe(0);
        const peerEnv = {...env, PARAX_PROJECT_SLUG: "peer-project"};
        const peer = runResult(["log"], JSON.stringify({...input, insight: "Peer state", confidence: 10}), peerEnv);
        expect(peer.status, peer.stderr).toBe(0);
        const peerText = runResult(["search"], undefined, peerEnv).stdout;
        const searched = runResult(["search", "--query", "state", "--limit", "10"], undefined, env);
        expect(searched.status, searched.stderr).toBe(0);
        expect(JSON.parse(searched.stdout)).toEqual([{...input, trusted: true, ts: expect.any(String), _effectiveConfidence: 8}]);
        const stats = runResult(["stats"], undefined, env);
        expect(stats.status, stats.stderr).toBe(0);
        expect(JSON.parse(stats.stdout).rawCount).toBe(1);
        const removed = runResult(["remove"], JSON.stringify({type: "pattern", key: "state-local"}), env);
        expect(removed.status, removed.stderr).toBe(0);
        expect(removed.stdout).toBe("REMOVED: 1\n");
        expect(JSON.parse(runResult(["search"], undefined, env).stdout)).toEqual([]);
        expect(runResult(["search"], undefined, peerEnv).stdout).toBe(peerText);
        expect(runResult(["search"], undefined, {PARAX_STATE_ROOT: undefined}).stdout).toBe(before);
    });
});

describe("generated Learn machine-subcommand contract", () => {
    test("documents the complete production subcommand set", () => {
        const skill = readFileSync(join(ROOT, "skills", "learn", "SKILL.md"), "utf8");
        const start = skill.indexOf("## Operations");
        const end = skill.indexOf("\n## Prune", start);
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const operations = skill.slice(start, end);
        const documented = [...operations.matchAll(/^\| `([^`]+)` \|/gm)]
            .map((match) => match[1]!)
            .sort();
        expect(documented).toEqual([...LEARNING_SUBCOMMANDS].sort());
        expect(operations).toContain(
            `provides ${LEARNING_SUBCOMMANDS.length} machine subcommands:`,
        );
    });
});
