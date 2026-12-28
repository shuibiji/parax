/**
 * @fileoverview 验证 Learning CLI 的标准输入和严格参数合同
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {LEARNING_SUBCOMMANDS} from "../bin/parax-learning.ts";
import {findProject, withParaxDbReadOnly} from "../lib/db";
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
    const payload = JSON.stringify({type: "pitfall", key: "k", insight: "i", confidence: 8});
    test.each([{args: [payload]}, {args: ["some-slug", payload]}])("rejects positional arguments %j with valid stdin", ({args}) => {
        expect(runResult(["log", ...args], payload)).toEqual({
            status: 1,
            stdout: "",
            stderr: `learning log: unexpected positional argument "${args[0]}" \u2014 slug is auto-derived, JSON must come from stdin (printf '%s' '<json>' | ... log)\n`,
        });
    });

    test("rejects non-object JSON values", () => {
        for (const invalid of ['"hello"', "[1,2]", "123", "null"]) {
            expect(runResult(["log"], invalid)).toEqual({status: 1, stdout: "", stderr: "learning: record must be a JSON object\n"});
        }
    });

    test("rejects empty stdin", () => {
        expect(runResult(["log"], "")).toEqual({status: 1, stdout: "", stderr: "learning log: empty input \u2014 JSON must come from stdin\n"});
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

    test("distinguishes literal option-shaped queries", () => {
        const env = {PARAX_PROJECT_SLUG: "query-options"};
        for (const [key, insight] of [["duration", "Use --timeout for slow requests."], ["quantity", "Use --limit for long lists."]]) {
            const saved = runResult(["log"], JSON.stringify({type: "operational", key, insight, confidence: 8, source: "user-stated"}), env);
            expect(saved.status, saved.stderr).toBe(0);
        }
        for (const [query, expected] of [["--timeout", "duration"], ["--limit", "quantity"]] as const) {
            const result = runResult(["search", "--query", query, "--limit", "20"], undefined, env);
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout).map((record: {key: string}) => record.key)).toEqual([expected]);
        }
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

    test("filters a separate project by type and query", () => {
        const env = {PARAX_PROJECT_SLUG: "search-combinations"};
        for (const [type, key, insight] of [["pitfall", "match", "contract holds"], ["pitfall", "other", "unrelated"], ["tool", "tool", "contract helper"]]) {
            const saved = runResult(["log"], JSON.stringify({type, key, insight, confidence: 8}), env);
            expect(saved.status, saved.stderr).toBe(0);
        }
        const typed = runResult(["search", "--type", "pitfall"], undefined, env);
        expect(typed.status, typed.stderr).toBe(0);
        expect(JSON.parse(typed.stdout).map((row: {key: string}) => row.key).sort()).toEqual(["match", "other"]);
        const filtered = runResult(["search", "--type", "pitfall", "--query", "contract", "--limit", "3"], undefined, env);
        expect(filtered.status, filtered.stderr).toBe(0);
        expect(JSON.parse(filtered.stdout).map((row: {key: string}) => row.key)).toEqual(["match"]);
    });
});

describe("stats summarizes visible records through the production reader", () => {
    test("returns a closed summary and rejects positional arguments", () => {
        expect(run(["stats", "legacy-slug"])).toBe(1);
        const env = {PARAX_PROJECT_SLUG: "stats-contract"};
        const saved = runResult(["log"], JSON.stringify({type: "pattern", key: "stats-row",
            insight: "summary contract", confidence: 7, source: "observed"}), env);
        expect(saved.status, saved.stderr).toBe(0);
        const result = runResult(["stats"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({
            rawCount: 1, visibleCount: 1, averageConfidence: 7,
            byType: {pattern: 1, pitfall: 0, preference: 0, architecture: 0, tool: 0, operational: 0, investigation: 0},
            bySource: {observed: 1, "user-stated": 0, inferred: 0, "cross-model": 0, unknown: 0},
        });
    });
});

describe("visible learning statistics", () => {
    test("counts raw rows separately from visible types sources and confidence", () => {
        const env = {PARAX_PROJECT_SLUG: "stats-visibility"};
        const records = [
            {type: "pattern", confidence: 10, source: "observed"},
            {type: "pattern", confidence: 7, source: "user-stated"},
            {type: "tool", confidence: 6},
            {type: "pitfall", confidence: 8, source: "observed"},
            {type: "preference", confidence: 9, source: "user-stated"},
            {type: "architecture", confidence: 3, source: "inferred"},
            {type: "operational", confidence: 4, source: "cross-model"},
            {type: "investigation", confidence: 1, source: "observed"},
        ];
        for (const record of records) {
            const saved = runResult(["log"], JSON.stringify({...record, key: "same", insight: "sample"}), env);
            expect(saved.status, saved.stderr).toBe(0);
        }
        const result = runResult(["stats"], undefined, env);
        expect(result.status, result.stderr).toBe(0);
        const stats = JSON.parse(result.stdout);
        expect(stats).toEqual({
            rawCount: 8, visibleCount: 7, averageConfidence: 5.4,
            byType: {pattern: 1, pitfall: 1, preference: 1, architecture: 1, tool: 1, operational: 1, investigation: 1},
            bySource: {observed: 2, "user-stated": 2, inferred: 1, "cross-model": 1, unknown: 1},
        });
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
        expect(JSON.parse(result.stdout)).toEqual({
            rawCount: 0, visibleCount: 0, averageConfidence: 0,
            byType: {pattern: 0, pitfall: 0, preference: 0, architecture: 0, tool: 0, operational: 0, investigation: 0},
            bySource: {observed: 0, "user-stated": 0, inferred: 0, "cross-model": 0, unknown: 0},
        });
        const search = runResult(["search"], undefined, env);
        expect(search.status, search.stderr).toBe(0);
        expect(JSON.parse(search.stdout)).toEqual([]);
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
        const env = {...process.env, HOME, TMPDIR: HOME, PARAX_PROJECT_SLUG: undefined, PARAX_STATE_ROOT: join(HOME, "remote-state"),
            GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined};
        const a = join(HOME, "host-a");
        const b = join(HOME, "host-b");
        for (const [cwd, host] of [[a, "host-a"], [b, "host-b"]] as const) {
            expect(Bun.spawnSync(["git", "init", "-q", cwd], {env}).exitCode).toBe(0);
            expect(Bun.spawnSync(["git", "-C", cwd, "remote", "add", "origin", `https://${host}.example/org/app.git`], {env}).exitCode).toBe(0);
        }
        const identity = {type: "pattern", key: "local"};
        const input = {...identity, insight: "Project A only", confidence: 8};
        const saved = runResult(["log"], JSON.stringify(input), env, a);
        expect(saved.status, saved.stderr).toBe(0);
        const search = runResult(["search"], undefined, env, b);
        const removal = runResult(["remove"], JSON.stringify(identity), env, b);
        const denied = {status: 1, stdout: "", stderr: expect.stringContaining("belongs to a different Git remote")};
        expect([search, removal]).toEqual([denied, denied]);
        const original = runResult(["search"], undefined, env, a);
        expect(original.status, original.stderr).toBe(0);
        expect(JSON.parse(original.stdout)).toMatchObject([input]);
    });

    test("log search stats and remove use only the current project in the configured directory", () => {
        const input = {type: "pattern", key: "state-local", insight: "State root contract", confidence: 8, source: "user-stated"};
        const defaultRoot = {PARAX_STATE_ROOT: undefined, PARAX_PROJECT_SLUG: "configured-project"};
        const homeInput = {...input, key: "home-only"};
        const home = runResult(["log"], JSON.stringify(homeInput), defaultRoot);
        expect(home.status, home.stderr).toBe(0);
        const before = runResult(["search"], undefined, defaultRoot);
        expect(before.status, before.stderr).toBe(0);
        expect(JSON.parse(before.stdout)).toMatchObject([homeInput]);
        const state = join(HOME, "configured-state");
        const env = {...defaultRoot, PARAX_STATE_ROOT: state};
        const saved = runResult(["log"], JSON.stringify(input), env);
        expect(saved.status, saved.stderr).toBe(0);
        const peerEnv = {...env, PARAX_PROJECT_SLUG: "peer-project"};
        const peerInput = {...input, insight: "Peer state", confidence: 10};
        const peer = runResult(["log"], JSON.stringify(peerInput), peerEnv);
        expect(peer.status, peer.stderr).toBe(0);
        const peerBefore = runResult(["search"], undefined, peerEnv);
        expect(peerBefore.status, peerBefore.stderr).toBe(0);
        expect(JSON.parse(peerBefore.stdout)).toMatchObject([peerInput]);
        const searched = runResult(["search", "--query", "state", "--limit", "10"], undefined, env);
        expect(searched.status, searched.stderr).toBe(0);
        expect(JSON.parse(searched.stdout)).toEqual([{...input, trusted: true, ts: expect.any(String), _effectiveConfidence: 8}]);
        const stats = runResult(["stats"], undefined, env);
        expect(stats.status, stats.stderr).toBe(0);
        expect(JSON.parse(stats.stdout).rawCount).toBe(1);
        const removed = runResult(["remove"], JSON.stringify({type: "pattern", key: "state-local"}), env);
        expect(removed.status, removed.stderr).toBe(0);
        expect(removed.stdout).toBe("REMOVED: 1\n");
        const empty = runResult(["search"], undefined, env);
        expect(empty.status, empty.stderr).toBe(0);
        expect(JSON.parse(empty.stdout)).toEqual([]);
        for (const [scope, prior] of [[peerEnv, peerBefore], [defaultRoot, before]] as const) {
            const result = runResult(["search"], undefined, scope);
            expect(result.status, result.stderr).toBe(0);
            expect(result.stdout).toBe(prior.stdout);
        }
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
