/**
 * @fileoverview 验证生产 CLI 解析器的完整参数合同和兼容边界
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseAgentArgv} from "../bin/parax-agent";
import {agySkillsRoot, codexSkillsRoot} from "./helpers/generated-host-products";
import {checkCommandContracts, CLOSED_SETS, extractInvocations} from "./helpers/skill-command-checks";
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

describe("config argv", () => {
    test("accepts documented get, set, reset, is-set, list, and defaults shapes", () => {
        ok(parseConfigArgv(["get", "codex_reviews"]));
        ok(parseConfigArgv(["set", "codex_reviews", "disabled"]));
        ok(parseConfigArgv(["is-set", "codex_reviews"]));
        ok(parseConfigArgv(["reset", "codex_reviews"]));
        ok(parseConfigArgv(["list"]));
        ok(parseConfigArgv(["defaults"]));
    });

    test("rejects missing keys, missing values, and unsupported values", () => {
        bad(parseConfigArgv(["get"]));
        bad(parseConfigArgv(["reset"]));
        bad(parseConfigArgv(["set", "codex_reviews"]));
        bad(parseConfigArgv(["set", "codex_reviews", "sometimes"]));
    });

    test("preserves legacy trailing positional argument handling", () => {
        expect(parseConfigArgv(["get", "codex_reviews", "extra"])).toEqual({
            ok: true,
            value: {cmd: "get", key: "codex_reviews", ignoredArgs: ["extra"]},
        });
        expect(parseConfigArgv(["list", "extra"])).toEqual({
            ok: true,
            value: {cmd: "list", ignoredArgs: ["extra"]},
        });
    });
});

describe("agent argv", () => {
    const hostArgs = ["--host", "claude"];

    test("accepts document placeholders and rejects invalid host, target and mode arguments", () => {
        ok(parseAgentArgv([...hostArgs, "consult", "--resume", "$SESSION_ID", "--agent", "$REVIEW_AGENT"], {allowPlaceholders: true}));
        bad(parseAgentArgv(["preflight"]));
        bad(parseAgentArgv([...hostArgs, "review", "--agent", "claude"]));
        expect(parseAgentArgv([...hostArgs, "unknown"])).toMatchObject({
            ok: false, error: "unknown subcommand (probe | detect | run | resume | preflight | review | consult | reset-session)",
        });
        bad(parseAgentArgv([...hostArgs, "preflight", "--resume", "$SESSION_ID"]));
        bad(parseAgentArgv([...hostArgs, "run", "review", "--effort"]));
        bad(parseAgentArgv([...hostArgs, "reset-session", "extra"]));
    });

    const root = join(import.meta.dir, "..");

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
        expect(CLOSED_SETS["parax-agent"]).toContain("preflight");
        const docs = new Bun.Glob("**/*.md");
        for (const [host, cwd] of Object.entries({claude: join(root, "skills"), codex: codexSkillsRoot(), agy: agySkillsRoot()})) {
            const files = [...docs.scanSync({cwd, absolute: true})];
            const calls = extractInvocations(cwd, files).filter(call => call.cmd === "parax-agent");
            expect(calls.length, cwd).toBeGreaterThan(0);
            for (const {args, file, line} of calls) {
                expect(parseAgentArgv(args, {allowPlaceholders: true}), `${file}:${line}`).toMatchObject({ok: true, host});
            }
        }
    });

    test("accepts documented probe, run, effort, and resume placeholder shapes", () => {
        ok(parseAgentArgv([...hostArgs, "probe"]));
        expect(parseAgentArgv([...hostArgs, "run", "review"])).toStrictEqual({
            host: "claude", target: undefined, command: "run", mode: "review", agent: "codex", ok: true,
            value: {cmd: "run", mode: "review", ignoredArgs: []},
        });
        ok(parseAgentArgv([...hostArgs, "run", "review", "high"]));
        ok(parseAgentArgv([...hostArgs, "resume", "<session_id>"], {allowPlaceholders: true}));
    });

    test("rejects missing or invalid resume IDs and malformed effort", () => {
        bad(parseAgentArgv([...hostArgs, "resume"]));
        bad(parseAgentArgv([...hostArgs, "resume", "not-a-session"]));
        bad(parseAgentArgv([...hostArgs, "run", "review", "too high"]));
    });

    test("preserves open run modes and ignored trailing arguments", () => {
        expect(parseAgentArgv([...hostArgs, "run", "custom-mode", "low", "extra"])).toEqual({
            host: "claude", target: undefined, command: "run", mode: "custom-mode", agent: "codex", ok: true,
            value: {cmd: "run", mode: "custom-mode", effort: "low", ignoredArgs: ["extra"]},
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
        bad(parseReviewLogArgv(["read", "--branch", "extra"]));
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
        ok(parseVersionBumpArgv(["write", "--version", "$NEW_VERSION"], {allowPlaceholders: true}));
    });

    test("rejects missing required values and unsupported versions", () => {
        bad(parseVersionBumpArgv(["classify"]));
        bad(parseVersionBumpArgv(["classify", "--base"]));
        bad(parseVersionBumpArgv(["write"]));
        bad(parseVersionBumpArgv(["write", "--version", "1.2.3.4"]));
        bad(parseVersionBumpArgv(["repair", "--version-path", "--bogus"]));
    });

    test("preserves ignored unknown tokens and first duplicate flag value", () => {
        expect(parseVersionBumpArgv(["write", "--version", "1.2.3", "extra", "--bogus"]))
            .toEqual({
                ok: true,
                value: {
                    subcommand: "write",
                    version: "1.2.3",
                    versionPath: undefined,
                    ignoredArgs: ["extra", "--bogus"],
                },
            });
        const duplicate = parseVersionBumpArgv([
            "write", "--version", "1.2.3", "--version", "9.9.9",
        ]);
        expect(duplicate.ok && duplicate.value.subcommand === "write" && duplicate.value.version)
            .toBe("1.2.3");
    });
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
        bad(parseNextVersionArgv(["--bump", "turbo"]));
        bad(parseNextVersionArgv(["--bump"]));
        bad(parseNextVersionArgv(["--bump", "micro"]));
        bad(parseNextVersionArgv([
            "--bump", "patch", "--base", "--current-version", "1.2.3",
        ]));
    });

    test("preserves ignored unknown tokens and automatic invalid exclude handling", () => {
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
                ignoredArgs: ["extra", "--bogus"],
            },
        });
    });
});
