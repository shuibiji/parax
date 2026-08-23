/**
 * @fileoverview 完整 argv 契约直接测生产 parser。
 *
 * 这些 parser 同时被 CLI dispatch 与 skill 文档守卫调用;测试侧不抄 flag 表或参数数目。
 * 正例覆盖文档实际调用,反例覆盖缺值、未知项、位置参数和值域。历史上会忽略的尾随
 * token 也写成断言,避免借测试之名悄悄收紧兼容行为。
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

const ok = <T extends {ok: boolean}>(result: T): void => expect(result.ok).toBe(true);
const bad = <T extends {ok: boolean}>(result: T): void => expect(result.ok).toBe(false);

describe("config argv", () => {
    test("文档形状:get/set/is-set/list/defaults", () => {
        ok(parseConfigArgv(["get", "codex_reviews"]));
        ok(parseConfigArgv(["set", "explain_level", "terse"]));
        ok(parseConfigArgv(["is-set", "explain_level"]));
        ok(parseConfigArgv(["list"]));
        ok(parseConfigArgv(["defaults"]));
    });

    test("缺 key/value 与闭集外值拒绝", () => {
        bad(parseConfigArgv(["get"]));
        bad(parseConfigArgv(["set", "explain_level"]));
        bad(parseConfigArgv(["set", "explain_level", "verbose"]));
    });

    test("尾随位置参数沿用旧 CLI 的忽略行为", () => {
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
    test("文档形状:probe/run 默认 effort/run 显式 effort/resume placeholder", () => {
        ok(parseCodexArgv(["probe"]));
        expect(parseCodexArgv(["run", "review"])).toEqual({
            ok: true,
            value: {cmd: "run", mode: "review", effort: "medium", ignoredArgs: []},
        });
        ok(parseCodexArgv(["run", "review", "high"]));
        ok(parseCodexArgv(["resume", "<session_id>"], {allowPlaceholders: true}));
    });

    test("resume 真运行缺 UUID/坏 UUID 拒,effort 值域外拒", () => {
        bad(parseCodexArgv(["resume"]));
        bad(parseCodexArgv(["resume", "not-a-session"]));
        bad(parseCodexArgv(["run", "review", "turbo"]));
    });

    test("run mode 与尾随参数沿用旧 CLI 的开放/忽略行为", () => {
        expect(parseCodexArgv(["run", "custom-mode", "low", "extra"])).toEqual({
            ok: true,
            value: {cmd: "run", mode: "custom-mode", effort: "low", ignoredArgs: ["extra"]},
        });
    });
});

describe("codex session import argv", () => {
    test("文档形状:无参取最新、显式文件、since 与 help", () => {
        expect(parseCodexSessionImportArgv([])).toEqual({ok: true, value: {mode: "latest"}});
        expect(parseCodexSessionImportArgv(["rollout.jsonl"])).toEqual({
            ok: true,
            value: {mode: "explicit", path: "rollout.jsonl"},
        });
        expect(parseCodexSessionImportArgv(["--since", "2026-08-16T00:00:00Z"])).toEqual({
            ok: true,
            value: {mode: "since", sinceMs: Date.parse("2026-08-16T00:00:00Z")},
        });
        expect(parseCodexSessionImportArgv(["--help"])).toEqual({ok: true, value: {mode: "help"}});
    });

    test("缺 since 值、坏时间、未知 flag 与多余位置参数拒绝", () => {
        bad(parseCodexSessionImportArgv(["--since"]));
        bad(parseCodexSessionImportArgv(["--since", "not-a-timestamp"]));
        bad(parseCodexSessionImportArgv(["--bogus"]));
        bad(parseCodexSessionImportArgv(["rollout.jsonl", "extra"]));
        bad(parseCodexSessionImportArgv(["--help", "extra"]));
    });
});

describe("learning 与 review-log argv", () => {
    test("文档形状:stdin log/remove/write,search flags,无参 read", () => {
        ok(parseLearningArgv(["log"]));
        ok(parseLearningArgv(["remove"]));
        ok(parseLearningArgv(["search", "--limit", "10"]));
        ok(parseLearningArgv(["search", "--type", "pitfall", "--query", "contract"]));
        ok(parseReviewLogArgv(["write"]));
        ok(parseReviewLogArgv(["read"]));
    });

    test("缺 flag 值、未知 flag、位置参数、非法值拒绝", () => {
        bad(parseLearningArgv(["search", "--limit"]));
        bad(parseLearningArgv(["search", "--bogus"]));
        bad(parseLearningArgv(["search", "old-slug"]));
        bad(parseLearningArgv(["search", "--limit", "0"]));
        bad(parseLearningArgv(["search", "--type", "unknown"]));
        bad(parseLearningArgv(["log", "old-slug"]));
        bad(parseLearningArgv(["remove", "old-slug"]));
        bad(parseReviewLogArgv(["write", "old-slug"]));
        bad(parseReviewLogArgv(["read", "extra"]));
    });
});

describe("question-preference argv", () => {
    test("文档形状与各 flag 参数数目", () => {
        expect(parseQuestionPreferenceArgv(["--check", "question-id", "summary"])).toEqual({
            ok: true,
            value: {cmd: "--check", questionId: "question-id", summary: "summary", ignoredArgs: []},
        });
        ok(parseQuestionPreferenceArgv(["--write", '{"question_id":"q"}']));
        ok(parseQuestionPreferenceArgv(["--stats"]));
        ok(parseQuestionPreferenceArgv(["--read"]));
        ok(parseQuestionPreferenceArgv(["--clear", "question-id"]));
        ok(parseQuestionPreferenceArgv([]));
    });

    test("--check 可省 id/summary;--clear 可省 id;--write 缺 payload 拒", () => {
        ok(parseQuestionPreferenceArgv(["--check"]));
        ok(parseQuestionPreferenceArgv(["--clear"]));
        bad(parseQuestionPreferenceArgv(["--write"]));
    });

    test("尾随参数/第二个旗标沿用旧 CLI 的忽略行为(不视作互斥错误)", () => {
        expect(parseQuestionPreferenceArgv(["--stats", "extra"])).toEqual({
            ok: true, value: {cmd: "--stats", ignoredArgs: ["extra"]},
        });
        expect(parseQuestionPreferenceArgv(["--read", "--stats"])).toEqual({
            ok: true, value: {cmd: "--read", ignoredArgs: ["--stats"]},
        });
    });
});

describe("version-bump argv", () => {
    test("文档形状:classify/write/repair 与可选 version-path", () => {
        ok(parseVersionBumpArgv(["classify", "--base", "main"]));
        ok(parseVersionBumpArgv(["write", "--version", "1.2.3"]));
        ok(parseVersionBumpArgv(["repair", "--version-path", "pkg/VERSION"]));
        ok(parseVersionBumpArgv(["write", "--version", "$NEW_VERSION"], {allowPlaceholders: true}));
    });

    test("必填缺失、recognized flag 缺值与版本值域拒绝", () => {
        bad(parseVersionBumpArgv(["classify"]));
        bad(parseVersionBumpArgv(["classify", "--base"]));
        bad(parseVersionBumpArgv(["write"]));
        bad(parseVersionBumpArgv(["write", "--version", "1.2.3.4"]));
        bad(parseVersionBumpArgv(["repair", "--version-path", "--bogus"]));
    });

    test("未知/位置 token 与重复 flag 沿用旧 CLI 行为", () => {
        expect(parseVersionBumpArgv(["write", "--version", "1.2.3", "extra", "--bogus"])).toEqual({
            ok: true,
            value: {subcommand: "write", version: "1.2.3", versionPath: undefined, ignoredArgs: ["extra", "--bogus"]},
        });
        const duplicate = parseVersionBumpArgv(["write", "--version", "1.2.3", "--version", "9.9.9"]);
        expect(duplicate.ok && duplicate.value.subcommand === "write" && duplicate.value.version).toBe("1.2.3");
    });
});

describe("next-version argv", () => {
    test("文档形状与可选 flags", () => {
        ok(parseNextVersionArgv(["--base", "main", "--bump", "patch", "--current-version", "1.2.3"]));
        ok(parseNextVersionArgv(["--bump", "patch", "--workspace-root", "null", "--version-path", "pkg/VERSION", "--exclude-pr", "12"]));
    });

    test("--bump 必填/值域与 recognized flag 缺值拒绝", () => {
        bad(parseNextVersionArgv(["--base", "main"]));
        bad(parseNextVersionArgv(["--bump", "turbo"]));
        bad(parseNextVersionArgv(["--bump"]));
        bad(parseNextVersionArgv(["--bump", "micro"]));
        bad(parseNextVersionArgv(["--bump", "patch", "--base", "--current-version", "1.2.3"]));
    });

    test("未知 token 和非法 exclude-pr 沿用旧 CLI 的忽略/自动探测行为", () => {
        const parsed = parseNextVersionArgv(["--bump", "patch", "extra", "--bogus", "--exclude-pr", "nope"]);
        expect(parsed).toEqual({
            ok: true,
            value: {
                base: "main", bump: "patch", current: "", excludePR: null, help: false,
                ignoredArgs: ["extra", "--bogus"],
            },
        });
    });
});
