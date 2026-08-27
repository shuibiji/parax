/**
 * @fileoverview 验证散文守卫能够拒绝定点构造的反面样例
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的 UTF-8 文本
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

type ProseCheck = (text: string) => string;

/**
 * 验证判据接受真实产物并拒绝每个反面样例
 * @param name 判据名称
 * @param check 待验证的判据
 * @param real 真实产物正文
 * @param breakages 定点改坏后的反面样例
 */
function assertBites(
    name: string,
    check: ProseCheck,
    real: string,
    breakages: ReadonlyArray<{how: string; text: string}>,
): void {
    expect(check(real), `${name}: the real product fails the guard`).toBe("");
    for (const breakage of breakages) {
        expect(
            breakage.text,
            `${name}/${breakage.how}: the mutation did not change the text`,
        ).not.toBe(real);
        expect(
            check(breakage.text),
            `${name}/${breakage.how}: the guard accepted broken text`,
        ).not.toBe("");
    }
}

describe("cross-run suppression guards reject weakened criteria", () => {
    const real = genReviewCrossDedup();

    /**
     * 检查压制规则是否同时包含四项条件
     * @param text 待检查正文
     * @returns 违规说明或空字符串
     */
    const check: ProseCheck = (text) => {
        const from = text.indexOf("Suppress a finding only when ALL of these hold");
        if (from < 0) {
            return "The suppression criteria block is missing";
        }
        const to = text.indexOf("Print: ", from);
        if (to < 0) {
            return "The suppression criteria block has no closing anchor";
        }
        const block = text.slice(from, to);
        const rules: ReadonlyArray<[string, RegExp]> = [
            ["matching fingerprint", /fingerprint matches a prior/],
            ["same file", /same file/i],
            ["matching file hash", /equals that skip's stored `file_sha`/],
            ["matching plan scope", /plan\` context matches/],
        ];
        for (const [label, pattern] of rules) {
            if (!pattern.test(block)) {
                return `The suppression criteria omit ${label}`;
            }
        }
        return "";
    };

    test("removing any suppression criterion is rejected", () => {
        assertBites("suppression criteria", check, real, [
            {
                how: "remove matching fingerprint",
                text: real.replace(/^.*fingerprint matches a prior.*$/m, ""),
            },
            {
                how: "remove same file",
                text: real.replace(/^.*same file.*$/m, ""),
            },
            {
                how: "remove matching file hash",
                text: real.replace("equals that skip's stored `file_sha`", "is unchanged"),
            },
            {
                how: "remove matching plan scope",
                text: real.replace("`plan` context matches", "`plan` is ignored"),
            },
            {
                how: "remove the entire block",
                text: real.replace(
                    "Suppress a finding only when ALL of these hold",
                    "Suppress freely",
                ),
            },
        ]);
    });

    /**
     * 检查缺少内容指纹时是否保持开放失败
     * @param text 待检查正文
     * @returns 违规说明或空字符串
     */
    const failOpen: ProseCheck = (text) => {
        if (!/unknowable\.\s+Fail OPEN: raise the/.test(text)) {
            return "Missing file hashes do not raise the finding";
        }
        if (!text.includes("Do NOT fall back to the record's `commit`")) {
            return "The commit fallback is not prohibited";
        }
        return "";
    };

    test("weakening the missing-file-hash fallback is rejected", () => {
        assertBites("missing-file-hash fallback", failOpen, real, [
            {
                how: "suppress silently",
                text: real.replace("Fail OPEN: raise the", "Fail CLOSED: suppress the"),
            },
            {
                how: "allow commit fallback",
                text: real.replace("Do NOT fall back", "Feel free to fall back"),
            },
        ]);
    });
});

describe("ship ledger field guards reject incomplete examples", () => {
    const real = read("skills/ship/sections/pre-merge-review.md");

    /**
     * 检查去重记录示例是否包含四个非空字段
     * @param text 待检查正文
     * @returns 违规说明或空字符串
     */
    const check: ProseCheck = (text) => {
        const anchor = "`findings` = array of per-finding records";
        const from = text.indexOf(anchor);
        if (from < 0) {
            return "The findings field list is missing";
        }
        const match = /\{[^{}]*"fingerprint"[^{}]*\}/.exec(text.slice(from + anchor.length));
        if (!match) {
            return "The findings field list has no JSON example";
        }
        for (const field of ["fingerprint", "file", "file_sha", "action"]) {
            const keyValue = new RegExp(
                `"${field}"\\s*:\\s*(?:"([^"]*)"|([^,}\\s"]+))`,
            ).exec(match[0]);
            if (!keyValue) {
                return `The findings example omits ${field}`;
            }
            if ((keyValue[1] ?? keyValue[2] ?? "").trim() === "") {
                return `The findings example leaves ${field} empty`;
            }
        }
        return "";
    };

    test("missing or empty deduplication fields are rejected", () => {
        assertBites("findings field list", check, real, [
            {
                how: "omit file",
                text: real.replaceAll('"file":"path",', ""),
            },
            {
                how: "omit file_sha",
                text: real.replaceAll('"file_sha":"<git hash-object output>",', ""),
            },
            {
                how: "empty file",
                text: real.replaceAll('"file":"path"', '"file":""'),
            },
            {
                how: "remove the list",
                text: real.replace(
                    "`findings` = array of per-finding records",
                    "`findings` = records",
                ),
            },
        ]);
    });
});

describe("plan-tune log diagnostics reject missing states", () => {
    const real = read("skills/plan-tune/SKILL.md");

    /**
     * 检查日志损坏状态及其处置说明
     * @param text 待检查正文
     * @returns 违规说明或空字符串
     */
    const check: ProseCheck = (text) => {
        if (!/CORRUPT_LOG/.test(text)) {
            return "The fully corrupt marker is missing";
        }
        if (!/PARTIAL_LOG/.test(text)) {
            return "The partially corrupt marker is missing";
        }
        if (!/If `CORRUPT_LOG`/.test(text)) {
            return "The CORRUPT_LOG handling rule is missing";
        }
        if (!/If `PARTIAL_LOG`/.test(text)) {
            return "The PARTIAL_LOG handling rule is missing";
        }
        if (!/NOT the same as\s*having no questions yet/.test(text)) {
            return "Corruption is not distinguished from an empty history";
        }
        if (/readFileSync\('\$_LOG'/.test(text)) {
            return "The log path is interpolated into program text";
        }
        return "";
    };

    test("missing diagnostics or unsafe path handling are rejected", () => {
        assertBites("log diagnostics", check, real, [
            {
                how: "remove the fully corrupt marker",
                text: real.replace(/CORRUPT_LOG/g, "NO_LOG"),
            },
            {
                how: "remove the partially corrupt marker",
                text: real.replace(/PARTIAL_LOG/g, ""),
            },
            {
                how: "remove handling guidance",
                text: real.replace("If `CORRUPT_LOG`", "Ignore this marker"),
            },
            {
                how: "equate corruption with empty history",
                text: real.replace("NOT the same as", "the same as"),
            },
            {
                how: "interpolate the path into program text",
                text: real.replace("readFileSync(process.env._LOG", "readFileSync('$_LOG'"),
            },
        ]);
    });
});

describe("the negative-test helper enforces its own controls", () => {
    const ok: ProseCheck = () => "";
    const always: ProseCheck = () => "invalid";

    test("rejects a guard that fails the real product", () => {
        expect(() => assertBites("x", always, "real", [{how: "any", text: "other"}]))
            .toThrow(/the real product fails the guard/);
    });

    test("rejects a mutation that did not change the text", () => {
        expect(() => assertBites("x", ok, "same", [{how: "unchanged", text: "same"}]))
            .toThrow(/the mutation did not change the text/);
    });

    test("rejects a guard that accepts broken text", () => {
        expect(() => assertBites("x", ok, "real", [{how: "breakage", text: "broken"}]))
            .toThrow(/the guard accepted broken text/);
    });

    test("accepts a valid control and detected mutation", () => {
        const check: ProseCheck = (text) => text === "real" ? "" : "invalid";
        expect(() => assertBites("x", check, "real", [{how: "breakage", text: "broken"}]))
            .not.toThrow();
    });
});
