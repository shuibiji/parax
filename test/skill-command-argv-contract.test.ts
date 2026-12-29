/**
 * @fileoverview 验证生产 CLI 解析器的完整参数合同和兼容边界
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseAgentArgv} from "../bin/parax-agent";
import {agySkillsRoot, codexSkillsRoot} from "./helpers/generated-host-products";
import {agentDocumentArgs, checkCommandContracts, discoverSkillDocs, extractInvocations} from "./helpers/skill-command-checks";
import {parseConfigArgv} from "../bin/parax-config.ts";
import {parseLearningArgv} from "../bin/parax-learning.ts";
import {parseReviewLogArgv} from "../bin/parax-review-log.ts";
import {parseVersionBumpArgv} from "../bin/parax-version-bump.ts";
import {parseNextVersionArgv} from "../bin/parax-next-version.ts";

/**
 * 断言参数解析成功
 * @param result 参数解析结果
 */
const ok = <T extends {ok: boolean}>(result: T): void => expect(result.ok).toBe(true);

/**
 * 断言参数解析失败
 * @param result 参数解析结果
 */
const bad = <T extends {ok: boolean}>(result: T): void => expect(result.ok).toBe(false);

/**
 * 从 Markdown 的 Bash 代码块中按顺序提取命令参数
 * @param lines 代码块中的命令行
 */
function markdownArgs(...lines: string[]): string[][] {
    const dir = mkdtempSync(join(tmpdir(), "skill-argv-"));
    try {
        const doc = join(dir, "SKILL.md");
        writeFileSync(doc, ["```bash", ...lines, "```"].join("\n"));
        return extractInvocations(dir, [doc]).map(call => call.args);
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

describe("Markdown command arguments", () => {
    test("rejects a quoted reasoning effort containing spaces as one argument", () => {
        const [args] = markdownArgs('bun ${PARAX_ROOT}/bin/parax-agent.ts --host claude run review "too high"');
        expect(parseAgentArgv(args!)).toMatchObject({
            ok: false, error: 'invalid reasoning effort "too high"',
        });
    });

    test("parses each inline command independently of apostrophes and surrounding prose", () => {
        const dir = mkdtempSync(join(tmpdir(), "skill-inline-"));
        try {
            const doc = join(dir, "SKILL.md");
            writeFileSync(doc, "It's `bun bin/parax-config.ts get external_reviews` or " +
                '"`bun bin/parax-config.ts list`", not bun bin/parax-config.ts reset.');
            expect(extractInvocations(dir, [doc]).map((call) => call.args)).toEqual([["get", "external_reviews"], ["list"]]);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("validates literal search values beside runtime placeholders", () => {
        const calls = markdownArgs(
            'bun "${PARAX_ROOT}/bin/parax-learning.ts" search --type "<type>" --limit "<limit>" --query "$QUERY"',
            'bun "${PARAX_ROOT}/bin/parax-learning.ts" search --type "<type>" --limit 0',
            'bun "${PARAX_ROOT}/bin/parax-learning.ts" search --type unknown --limit "<limit>"',
        );
        // 只给占位符填入合法值，相邻实参原样交给解析器
        const values = new Map([["<type>", "pitfall"], ["<limit>", "5"]]);
        expect(calls.map(args => parseLearningArgv(args.map(arg => values.get(arg) ?? arg)))).toEqual([
            {ok: true, value: {cmd: "search", type: "pitfall", limit: 5, query: "$QUERY"}},
            {ok: false, error: expect.stringContaining('illegal --limit "0"')},
            {ok: false, error: expect.stringContaining('illegal --type "unknown"')},
        ]);
    });

    test("preserves command substitution and quoted queries across Bash continuations", () => {
        const [config, ...searches] = markdownArgs(
            "VALUE=$(bun bin/parax-config.ts get external_reviews)",
            "bun bin/parax-learning.ts search --query 'two words'",
            "bun bin/parax-learning.ts search --query \\",
            "  'next line'",
            'bun bin/parax-learning.ts search --query "--timeout" --limit 20',
        );
        expect(parseConfigArgv(config!)).toEqual({
            ok: true, value: {cmd: "get", key: "external_reviews"},
        });
        expect(searches.map(parseLearningArgv)).toEqual([
            {ok: true, value: {cmd: "search", query: "two words", limit: 10}},
            {ok: true, value: {cmd: "search", query: "next line", limit: 10}},
            {ok: true, value: {cmd: "search", query: "--timeout", limit: 20}},
        ]);
    });
});

describe("config argv", () => {
    test("accepts documented get, set, reset, is-set, list, and defaults shapes", () => {
        ok(parseConfigArgv(["get", "external_reviews"]));
        ok(parseConfigArgv(["set", "external_reviews", "disabled"]));
        ok(parseConfigArgv(["is-set", "external_reviews"]));
        ok(parseConfigArgv(["reset", "external_reviews"]));
        ok(parseConfigArgv(["list"]));
        ok(parseConfigArgv(["defaults"]));
    });

    test("accepts concrete config arguments and rejects unexpanded shell arguments", () => {
        ok(parseConfigArgv(["show", "--agent", "codex"]));
        ok(parseConfigArgv(["review", "claude", "codex"]));
        ok(parseConfigArgv(["refresh", "agy"]));
        ok(parseConfigArgv(["concurrency", "2"]));
        for (const cmd of ["get", "show", "review", "refresh", "concurrency"]) {
            bad(parseConfigArgv([cmd, "$@"]));
        }
    });

    test("rejects missing keys, missing values, and unsupported values", () => {
        bad(parseConfigArgv(["get"]));
        bad(parseConfigArgv(["reset"]));
        bad(parseConfigArgv(["set", "external_reviews"]));
        bad(parseConfigArgv(["set", "external_reviews", "sometimes"]));
    });

    test("ignores trailing config arguments", () => {
        expect(parseConfigArgv(["get", "external_reviews", "extra"])).toEqual({
            ok: true,
            value: {cmd: "get", key: "external_reviews"},
        });
        expect(parseConfigArgv(["list", "extra"])).toEqual({
            ok: true,
            value: {cmd: "list"},
        });
    });
});

describe("agent argv", () => {
    const hostArgs = ["--host", "claude"];
    const sessionId = "11111111-1111-4111-8111-111111111111";

    test("accepts concrete consult arguments and rejects unexpanded session and agent names", () => {
        ok(parseAgentArgv([...hostArgs, "consult", "--resume", sessionId, "--agent", "codex"]));
        bad(parseAgentArgv([...hostArgs, "consult", "--resume", "$SESSION_ID", "--agent", "codex"]));
        bad(parseAgentArgv([...hostArgs, "consult", "--resume", sessionId, "--agent", "$REVIEW_AGENT"]));
        ok(parseAgentArgv(agentDocumentArgs([...hostArgs, "consult", "--resume", "$SESSION_ID", "--agent", "$REVIEW_AGENT"])));
    });

    test("rejects invalid host, target and mode arguments", () => {
        bad(parseAgentArgv(["preflight"]));
        bad(parseAgentArgv([...hostArgs, "review", "--agent", "claude"]));
        expect(parseAgentArgv([...hostArgs, "unknown"])).toMatchObject({
            ok: false, error: "unknown subcommand (probe | detect | run | resume | preflight | review | consult | reset-session)",
        });
        bad(parseAgentArgv([...hostArgs, "preflight", "--resume", sessionId]));
        bad(parseAgentArgv([...hostArgs, "run", "review", "--effort"]));
        bad(parseAgentArgv([...hostArgs, "reset-session", "extra"]));
    });

    const root = join(import.meta.dir, "..");

    test("matches every complete argv against its production parser", () => {
        const docs = discoverSkillDocs(root);
        expect(docs.length).toBeGreaterThan(0);
        expect(checkCommandContracts(root, docs)).toEqual([]);
    });

    test("rejects invalid agent commands after a multiline prompt in a pipeline", () => {
        const dir = mkdtempSync(join(tmpdir(), "agent-argv-"));
        try {
            const doc = join(dir, "SKILL.md");
            writeFileSync(doc, [
                "```bash",
                'printf "%s" "Review',
                `the repository's source." | CODEX_TIMEOUT_MS=300000 bun "bin/parax-agent.ts" --host claude run review --bad`,
                "```",
            ].join("\n"));
            expect(checkCommandContracts(root, [doc])).toEqual([expect.stringContaining('unknown option "--bad"')]);
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
    });

    test("validates agent invocations across all three generated hosts", () => {
        const docs = new Bun.Glob("**/*.md");
        for (const [host, cwd] of Object.entries({claude: join(root, "skills"), codex: codexSkillsRoot(), agy: agySkillsRoot()})) {
            const files = [...docs.scanSync({cwd, absolute: true})];
            const calls = extractInvocations(cwd, files).filter(call => call.cmd === "parax-agent");
            expect(calls.length, cwd).toBeGreaterThan(0);
            for (const {args, file, line} of calls) {
                expect(parseAgentArgv(agentDocumentArgs(args)), `${file}:${line}`).toMatchObject({ok: true, host});
            }
        }
    });

    test("accepts documented probe, run, effort, and resume arguments", () => {
        ok(parseAgentArgv([...hostArgs, "probe"]));
        expect(parseAgentArgv([...hostArgs, "run", "review"])).toStrictEqual({
            host: "claude", target: undefined, command: "run", mode: "review", agent: "codex", ok: true,
            value: {cmd: "run", mode: "review"},
        });
        ok(parseAgentArgv([...hostArgs, "run", "review", "high"]));
        ok(parseAgentArgv([...hostArgs, "resume", sessionId]));
        ok(parseAgentArgv(agentDocumentArgs([...hostArgs, "resume", "<session_id>"])));
    });

    test("rejects missing or invalid resume IDs and malformed effort", () => {
        bad(parseAgentArgv([...hostArgs, "resume"]));
        bad(parseAgentArgv([...hostArgs, "resume", "<session_id>"]));
        bad(parseAgentArgv([...hostArgs, "resume", "not-a-session"]));
        bad(parseAgentArgv([...hostArgs, "run", "review", "too high"]));
    });

    test("preserves open run modes and ignored trailing arguments", () => {
        expect(parseAgentArgv([...hostArgs, "run", "custom-mode", "low", "extra"])).toEqual({
            host: "claude", target: undefined, command: "run", mode: "custom-mode", agent: "codex", ok: true,
            value: {cmd: "run", mode: "custom-mode", effort: "low"},
        });
    });
});

describe("learning and review-log argv", () => {
    test("accepts documented stdin commands, search flags, and read shape", () => {
        ok(parseLearningArgv(["log"]));
        ok(parseLearningArgv(["remove"]));
        ok(parseLearningArgv(["search", "--limit", "10"]));
        ok(parseLearningArgv(["search", "--type", "pitfall", "--query", "contract"]));
        ok(parseReviewLogArgv(["write"]));
        ok(parseReviewLogArgv(["read"]));
        ok(parseReviewLogArgv(["read", "--branch"]));
        ok(parseReviewLogArgv(["render-report", "plan.md", "--review", "plan-eng-review", "--cross-model", "Both flagged the cache gap."]));
        ok(parseReviewLogArgv(["render-report", "plan.md", "--review", "plan-case-review", "--cross-model", "", "--unresolved", "Pick the cache owner"]));
    });

    test("rejects missing values, unknown flags, positional arguments, and invalid values", () => {
        bad(parseLearningArgv(["search", "--limit"]));
        bad(parseLearningArgv(["search", "--bogus"]));
        bad(parseLearningArgv(["search", "old-slug"]));
        bad(parseLearningArgv(["search", "--limit", "0"]));
        bad(parseLearningArgv(["search", "--type", "unknown"]));
        bad(parseLearningArgv(["log", "old-slug"]));
        bad(parseLearningArgv(["remove", "old-slug"]));
        bad(parseReviewLogArgv(["write", "old-slug"]));
        bad(parseReviewLogArgv(["read", "extra"]));
        expect(parseReviewLogArgv(["read", "--branch", "extra"])).toEqual({ok: false, error: "read accepts only [--branch]"});
        expect(parseReviewLogArgv(["write-design-outside-voices", ""])).toEqual({
            ok: false, error: "write-design-outside-voices accepts [<plan-ref>]",
        });
        bad(parseReviewLogArgv(["render-report", "plan.md"]));
        bad(parseReviewLogArgv(["render-report", "plan.md", "--cross-model"]));
        bad(parseReviewLogArgv(["render-report", "plan.md", "--bogus", "value"]));
        bad(parseReviewLogArgv(["render-report", "plan.md", "--review", "ship", "--cross-model", ""]));
        bad(parseReviewLogArgv(["render-report", "plan.md", "--review", "plan-review", "--cross-model", "", "--unresolved"]));
    });
});

describe("version-bump argv", () => {
    test("accepts documented classify, write, repair, and version-path shapes", () => {
        ok(parseVersionBumpArgv(["classify", "--base", "main"]));
        ok(parseVersionBumpArgv(["write", "--version", "1.2.3"]));
        ok(parseVersionBumpArgv(["repair", "--version-path", "pkg/VERSION"]));
    });

    test("rejects missing required values and unsupported versions", () => {
        bad(parseVersionBumpArgv(["classify"]));
        bad(parseVersionBumpArgv(["classify", "--base"]));
        bad(parseVersionBumpArgv(["write"]));
        bad(parseVersionBumpArgv(["write", "--version", "$NEW_VERSION"]));
        bad(parseVersionBumpArgv(["write", "--version", "1.2.3.4"]));
        bad(parseVersionBumpArgv(["repair", "--version-path", "--bogus"]));
    });

    test("ignores unknown tokens and keeps the first duplicate flag value", () => {
        expect(parseVersionBumpArgv(["write", "--version", "1.2.3", "extra", "--bogus"]))
            .toEqual({
                ok: true,
                value: {
                    subcommand: "write",
                    version: "1.2.3",
                    versionPath: undefined,
                },
            });
        const duplicate = parseVersionBumpArgv([
            "write", "--version", "1.2.3", "--version", "9.9.9",
        ]);
        expect(duplicate.ok && duplicate.value.subcommand === "write" && duplicate.value.version)
            .toBe("1.2.3");
    });
});

test("base-branch honors --fallback-base when Git is unavailable", () => {
    const empty = mkdtempSync(join(tmpdir(), "base-branch-path-"));
    try {
        const cli = join(import.meta.dir, "../bin/parax-base-branch.ts");
        const result = Bun.spawnSync([process.execPath, cli, "--fallback-base", "trunk"], {
            cwd: empty, env: {HOME: empty, PATH: empty},
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("PLATFORM: unknown\nBASE_BRANCH: trunk\n");
    } finally {
        rmSync(empty, {recursive: true, force: true});
    }
});

describe("next-version argv", () => {
    test("accepts documented required and optional flags", () => {
        ok(parseNextVersionArgv([
            "--base", "main", "--bump", "patch", "--current-version", "1.2.3",
        ]));
        ok(parseNextVersionArgv([
            "--bump", "patch", "--version-path", "pkg/VERSION",
            "--exclude-pr", "12",
        ]));
    });

    test("requires a supported bump and complete recognized flags", () => {
        bad(parseNextVersionArgv(["--base", "main"]));
        bad(parseNextVersionArgv(["--bump", "$BUMP_LEVEL"]));
        bad(parseNextVersionArgv(["--bump", "turbo"]));
        bad(parseNextVersionArgv(["--bump"]));
        bad(parseNextVersionArgv(["--bump", "micro"]));
        bad(parseNextVersionArgv([
            "--bump", "patch", "--base", "--current-version", "1.2.3",
        ]));
    });

    test("ignores unknown tokens and falls back to automatic exclusion for invalid IDs", () => {
        const parsed = parseNextVersionArgv([
            "--bump", "patch", "extra", "--bogus", "--exclude-pr", "nope",
        ]);
        expect(parsed).toEqual({
            ok: true,
            value: {
                base: "main",
                bump: "patch",
                current: "",
                excludePR: null,
                help: false,
            },
        });
    });
});
