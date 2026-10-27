/**
 * @fileoverview 验证散文守卫能够拒绝定点损坏的文本
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param relativePath 仓库相对路径
 * @returns 文件内容
 */
const read = (relativePath: string): string => {
    return readFileSync(join(ROOT, relativePath), "utf8");
};

/**
 * 表示可注入文本的散文判据
 */
type ProseCheck = (text: string) => string;

/**
 * 验证判据接受真实产物并拒绝每个损坏样例
 * @param name 判据名称
 * @param check 散文判据
 * @param real 真实产物
 * @param breakages 损坏样例
 */
function assertBites(
    name: string,
    check: ProseCheck,
    real: string,
    breakages: ReadonlyArray<{how: string; text: string}>,
): void {
    expect(check(real), `${name}: real product fails its own guard`).toBe("");
    for (const breakage of breakages) {
        expect(
            breakage.text,
            `${name}/${breakage.how}: mutation did not change the text`,
        ).not.toBe(real);
        expect(
            check(breakage.text),
            `${name}/${breakage.how}: guard accepted broken text`,
        ).not.toBe("");
    }
}

describe("cross-round suppression guards", () => {
    const real = genReviewCrossDedup();

    /**
     * 检查压制发现所需的四个条件
     * @param text 去重散文
     * @returns 违规说明或空串
     */
    const check: ProseCheck = (text) => {
        const from = text.indexOf("Suppress a finding only when ALL of these hold");
        if (from < 0) {
            return "suppression condition block is missing";
        }
        const to = text.indexOf("Print: ", from);
        if (to < 0) {
            return "suppression condition terminator is missing";
        }
        const block = text.slice(from, to);
        const rules: ReadonlyArray<[string, RegExp]> = [
            ["fingerprint", /fingerprint matches a prior/],
            ["file", /same file/i],
            ["file_sha", /equals that skip's stored `file_sha`/],
            ["plan", /plan\` context matches/],
        ];
        for (const [label, pattern] of rules) {
            if (!pattern.test(block)) {
                return `suppression condition is missing: ${label}`;
            }
        }
        return "";
    };

    test("rejects removal of any suppression condition", () => {
        assertBites("suppression criteria", check, real, [
            {how: "remove fingerprint", text: real.replace(/^.*fingerprint matches a prior.*$/m, "")},
            {how: "remove file", text: real.replace(/^.*same file.*$/m, "")},
            {
                how: "remove file_sha",
                text: real.replace("equals that skip's stored `file_sha`", "is unchanged"),
            },
            {
                how: "remove plan context",
                text: real.replace("`plan` context matches", "`plan` is ignored"),
            },
            {
                how: "remove condition block",
                text: real.replace("Suppress a finding only when ALL of these hold", "Suppress freely"),
            },
        ]);
    });

    /**
     * 检查当前文件不可读时的 fail-open 处理
     * @param text 去重散文
     * @returns 违规说明或空串
     */
    const failOpen: ProseCheck = (text) => {
        const flat = text.replace(/\s+/g, " ");
        if (!flat.includes("what the user saw cannot be compared. Fail OPEN: raise the")) {
            return "unreadable file does not raise the finding";
        }
        if (!flat.includes("The parent's `commit` is audit trail only — step 3 does NOT use it to decide whether the file changed")) {
            return "unreadable file falls back to commit";
        }
        return "";
    };

    test("rejects fail-closed and commit fallback wording", () => {
        assertBites("unreadable-file fallback", failOpen, real, [
            {
                how: "suppress silently",
                text: real.replace("Fail OPEN: raise the", "Fail CLOSED: suppress the"),
            },
            {
                how: "allow commit fallback",
                text: real.replace("step 3 does NOT use it to decide", "step 3 uses it to decide"),
            },
        ]);
    });
});

describe("Ship ledger field-list guard", () => {
    const real = read("skills/ship/sections/pre-merge-review.md");

    /**
     * 检查单条发现记录的去重字段
     * @param text Ship 散文
     * @returns 违规说明或空串
     */
    const check: ProseCheck = (text) => {
        const anchor = "`findings` = array of per-finding records";
        const from = text.indexOf(anchor);
        if (from < 0) {
            return "findings field list is missing";
        }
        const match = /\{[^{}]*"fingerprint"[^{}]*\}/.exec(text.slice(from + anchor.length));
        if (!match) {
            return "findings field list has no JSON example";
        }
        for (const field of ["fingerprint", "file", "file_sha", "action"]) {
            const value = new RegExp(`"${field}"\\s*:\\s*(?:"([^"]*)"|([^,}\\s"]+))`)
                .exec(match[0]);
            if (!value) {
                return `findings field is missing: ${field}`;
            }
            if ((value[1] ?? value[2] ?? "").trim() === "") {
                return `findings field placeholder is empty: ${field}`;
            }
        }
        return "";
    };

    test("rejects missing and empty finding fields", () => {
        assertBites("findings field list", check, real, [
            {how: "remove file", text: real.replaceAll('"file":"path",', "")},
            {
                how: "remove file_sha",
                text: real.replaceAll('"file_sha":"<git hash-object output>",', ""),
            },
            {how: "empty file", text: real.replaceAll('"file":"path"', '"file":""')},
            {
                how: "remove field list",
                text: real.replace("`findings` = array of per-finding records", "`findings` = records"),
            },
        ]);
    });
});

describe("Plan Tune corrupt-log diagnostic guard", () => {
    const real = read("skills/plan-tune/SKILL.md");

    /**
     * 检查日志状态、处置说明和安全路径传递
     * @param text Plan Tune 散文
     * @returns 违规说明或空串
     */
    const check: ProseCheck = (text) => {
        if (!/CORRUPT_LOG/.test(text)) {
            return "CORRUPT_LOG marker is missing";
        }
        if (!/PARTIAL_LOG/.test(text)) {
            return "PARTIAL_LOG marker is missing";
        }
        if (!/If `CORRUPT_LOG`/.test(text)) {
            return "CORRUPT_LOG handling is missing";
        }
        if (!/If `PARTIAL_LOG`/.test(text)) {
            return "PARTIAL_LOG handling is missing";
        }
        if (!/NOT the same as\s*having no questions yet/.test(text)) {
            return "corrupt log is confused with empty history";
        }
        if (/readFileSync\('\$_LOG'/.test(text)) {
            return "log path is interpolated into program text";
        }
        return "";
    };

    test("rejects missing states, handling, and safe path passing", () => {
        assertBites("corrupt-log diagnostic", check, real, [
            {how: "remove corrupt marker", text: real.replace(/CORRUPT_LOG/g, "NO_LOG")},
            {how: "remove partial marker", text: real.replace(/PARTIAL_LOG/g, "")},
            {
                how: "remove handling",
                text: real.replace("If `CORRUPT_LOG`", "Ignore this marker"),
            },
            {
                how: "confuse corrupt and empty logs",
                text: real.replace("NOT the same as", "the same as"),
            },
            {
                how: "interpolate path",
                text: real.replace("readFileSync(process.env._LOG", "readFileSync('$_LOG'"),
            },
        ]);
    });
});

describe("negative-guard harness", () => {
    /**
     * 接受任意文本
     * @returns 空违规说明
     */
    const ok: ProseCheck = () => "";

    /**
     * 拒绝任意文本
     * @returns 固定违规说明
     */
    const always: ProseCheck = () => "broken";

    test("rejects a real product that fails its guard", () => {
        expect(() => assertBites("x", always, "real", [{how: "any", text: "other"}]))
            .toThrow(/real product fails its own guard/);
    });

    test("rejects a mutation that did not change text", () => {
        expect(() => assertBites("x", ok, "same", [{how: "unchanged", text: "same"}]))
            .toThrow(/mutation did not change the text/);
    });

    test("rejects broken text accepted by a guard", () => {
        expect(() => assertBites("x", ok, "real", [{how: "break", text: "broken"}]))
            .toThrow(/guard accepted broken text/);
    });

    test("accepts a valid control and detected mutation", () => {
        /**
         * 仅接受真实对照文本
         * @param text 被测文本
         * @returns 违规说明或空串
         */
        const check: ProseCheck = (text) => text === "real" ? "" : "broken";
        expect(() => assertBites("x", check, "real", [{how: "break", text: "broken"}]))
            .not.toThrow();
    });
});
