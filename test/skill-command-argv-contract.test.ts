/**
 * @fileoverview 验证生产 CLI 解析器的完整参数合同和兼容边界
 */
import {describe, expect, test} from "bun:test";
import {parseConfigArgv} from "../bin/parax-config.ts";
import {parseCodexArgv} from "../bin/parax-codex.ts";
import {parseCodexSessionImportArgv} from "../bin/parax-codex-session-import.ts";
import {parseLearningArgv} from "../bin/parax-learning.ts";
import {parseReviewLogArgv} from "../bin/parax-review-log.ts";
import {parseQuestionPreferenceArgv} from "../bin/parax-question-preference.ts";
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
    test("accepts documented get, set, is-set, list, and defaults shapes", () => {
        ok(parseConfigArgv(["get", "codex_reviews"]));
        ok(parseConfigArgv(["set", "explain_level", "terse"]));
        ok(parseConfigArgv(["is-set", "explain_level"]));
        ok(parseConfigArgv(["list"]));
        ok(parseConfigArgv(["defaults"]));
    });

    test("rejects missing keys, missing values, and unsupported values", () => {
        bad(parseConfigArgv(["get"]));
        bad(parseConfigArgv(["set", "explain_level"]));
        bad(parseConfigArgv(["set", "explain_level", "verbose"]));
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

describe("codex argv", () => {
    test("accepts documented probe, run, effort, and resume placeholder shapes", () => {
        ok(parseCodexArgv(["probe"]));
        expect(parseCodexArgv(["run", "review"])).toEqual({
            ok: true,
            value: {cmd: "run", mode: "review", effort: "medium", ignoredArgs: []},
        });
        ok(parseCodexArgv(["run", "review", "high"]));
        ok(parseCodexArgv(["resume", "<session_id>"], {allowPlaceholders: true}));
    });

    test("rejects missing or invalid resume IDs and unsupported effort", () => {
        bad(parseCodexArgv(["resume"]));
        bad(parseCodexArgv(["resume", "not-a-session"]));
        bad(parseCodexArgv(["run", "review", "turbo"]));
    });

    test("preserves open run modes and ignored trailing arguments", () => {
        expect(parseCodexArgv(["run", "custom-mode", "low", "extra"])).toEqual({
            ok: true,
            value: {cmd: "run", mode: "custom-mode", effort: "low", ignoredArgs: ["extra"]},
        });
    });
});

describe("codex session import argv", () => {
    test("accepts latest, explicit file, since, and help shapes", () => {
        expect(parseCodexSessionImportArgv([])).toEqual({ok: true, value: {mode: "latest"}});
        expect(parseCodexSessionImportArgv(["rollout.jsonl"])).toEqual({
            ok: true,
            value: {mode: "explicit", path: "rollout.jsonl"},
        });
        expect(parseCodexSessionImportArgv(["--since", "2026-08-16T00:00:00Z"])).toEqual({
            ok: true,
            value: {mode: "since", sinceMs: Date.parse("2026-08-16T00:00:00Z")},
        });
        expect(parseCodexSessionImportArgv(["--help"])).toEqual({
            ok: true,
            value: {mode: "help"},
        });
    });

    test("rejects missing since values, invalid dates, unknown flags, and extra arguments", () => {
        bad(parseCodexSessionImportArgv(["--since"]));
        bad(parseCodexSessionImportArgv(["--since", "not-a-timestamp"]));
        bad(parseCodexSessionImportArgv(["--bogus"]));
        bad(parseCodexSessionImportArgv(["rollout.jsonl", "extra"]));
        bad(parseCodexSessionImportArgv(["--help", "extra"]));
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

describe("question-preference argv", () => {
    test("accepts documented commands and argument counts", () => {
        expect(parseQuestionPreferenceArgv(["--check", "question-id", "summary"])).toEqual({
            ok: true,
            value: {cmd: "--check", questionId: "question-id", summary: "summary"},
        });
        ok(parseQuestionPreferenceArgv(["--write", '{"question_id":"q"}']));
        ok(parseQuestionPreferenceArgv(["--stats"]));
        ok(parseQuestionPreferenceArgv(["--read"]));
        ok(parseQuestionPreferenceArgv(["--clear", "question-id"]));
        ok(parseQuestionPreferenceArgv([]));
    });

    test("allows omitted check and clear values but rejects missing write payload", () => {
        ok(parseQuestionPreferenceArgv(["--check"]));
        ok(parseQuestionPreferenceArgv(["--clear"]));
        bad(parseQuestionPreferenceArgv(["--write"]));
    });

    test("rejects trailing arguments and a second subcommand", () => {
        bad(parseQuestionPreferenceArgv(["--stats", "extra"]));
        bad(parseQuestionPreferenceArgv(["--read", "--stats"]));
        bad(parseQuestionPreferenceArgv(["--write", "{}", "extra"]));
        bad(parseQuestionPreferenceArgv(["--check", "question-id", "summary", "extra"]));
        bad(parseQuestionPreferenceArgv(["--clear", "question-id", "extra"]));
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
            "--bump", "patch", "--workspace-root", "null", "--version-path", "pkg/VERSION",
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
