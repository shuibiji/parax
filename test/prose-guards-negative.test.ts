/**
 * @fileoverview 验证散文守卫能够拒绝定点损坏的文本
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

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

describe("Ship ledger field-list guard", () => {
    const real = read("skills/ship/sections/pre-merge-review.md");

    /**
     * 检查单条发现记录的处理结果字段
     * @param text Ship 散文
     * @returns 违规说明或空串
     */
    const check: ProseCheck = (text) => {
        const anchor = "`findings` = array of per-finding records";
        const from = text.indexOf(anchor);
        if (from < 0) {
            return "findings field list is missing";
        }
        const match = /\{[^{}]*"action"[^{}]*\}/.exec(text.slice(from + anchor.length));
        if (!match) {
            return "findings field list has no JSON example";
        }
        for (const field of ["file", "action"]) {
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
                how: "remove action",
                text: real.replaceAll('"action":"auto-fixed|fixed|skipped",', ""),
            },
            {how: "empty file", text: real.replaceAll('"file":"path"', '"file":""')},
            {
                how: "remove field list",
                text: real.replace("`findings` = array of per-finding records", "`findings` = records"),
            },
        ]);
    });
});

describe("Plan Tune question-log statistics guard", () => {
    const body = read("skills/plan-tune/SKILL.md");
    const real = body.slice(body.indexOf("## Review question log"), body.indexOf("## Set a preference"));

    /**
     * 检查问答日志的读取命令、状态和失败处置
     * @param text 查看日志的步骤
     */
    const check: ProseCheck = (text) => {
        for (const rule of [
            'bun "${PARAX_ROOT}/bin/parax-question-log.ts" --stats',
            "set -o pipefail",
            "' || exit $?",
            '`status:"absent"` means the file is missing',
            '`status:"ready"` means it was read, skipping invalid lines',
            "failed command is an error, not absence or a usable partial result",
            "no usable records, not proof that the file is absent",
        ]) {
            if (!text.includes(rule)) {
                return `Missing question-log rule: ${rule}`;
            }
        }
        return "";
    };

    test("rejects missing states, failure handling, and unsafe command paths", () => {
        assertBites("question-log statistics", check, real, [
            {how: "remove missing state", text: real.replace('status:"absent"', 'status:"ready"')},
            {how: "remove ready state", text: real.replace('status:"ready"', 'status:"absent"')},
            {how: "ignore read failure", text: real.replace("an error, not absence", "absence")},
            {how: "confuse empty and absent", text: real.replace("not proof that", "proof that")},
            {how: "unquote CLI path", text: real.replace('"${PARAX_ROOT}/bin/parax-question-log.ts"', "${PARAX_ROOT}/bin/parax-question-log.ts")},
            {how: "ignore CLI exit", text: real.replace("set -o pipefail", "set +o pipefail")},
            {how: "continue failed pipeline", text: real.replace("|| exit $?", "|| true")},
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
