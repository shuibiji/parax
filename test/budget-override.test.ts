/**
 * @fileoverview 验证尺寸预算放行和审计记录的读写规则
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    OVERRIDE_ENV,
    allowWithAudit,
    auditPath,
    logBudgetOverride,
    overrideReason,
} from "./helpers/budget-override.ts";

let home = "";
let savedHome: string | undefined;
let savedRoot: string | undefined;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-budget-"));
    savedHome = process.env["HOME"];
    savedRoot = process.env.PARAX_STATE_ROOT;
    process.env["HOME"] = home;
    delete process.env["PARAX_STATE_ROOT"];
    // 隔离失败时先停止，避免测试数据写进真实用户目录
    if (!auditPath().startsWith(home)) {
        throw new Error(
            `HOME isolation failed: audit path ${auditPath()} is outside ${home}`,
        );
    }
});

afterEach(() => {
    if (savedHome === undefined) {
        delete process.env["HOME"];
    } else {
        process.env["HOME"] = savedHome;
    }
    if (savedRoot === undefined) {
        delete process.env.PARAX_STATE_ROOT;
    } else {
        process.env.PARAX_STATE_ROOT = savedRoot;
    }
    rmSync(home, {recursive: true, force: true});
});

/**
 * 读取全部审计记录
 * @returns 审计记录
 */
function entries(): Array<Record<string, unknown>> {
    const path = auditPath();
    if (!existsSync(path)) {
        return [];
    }
    return readFileSync(path, "utf8").trim().split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("budget override decision", () => {
    test("rejects an unset environment variable", () => {
        expect(overrideReason({})).toBeNull();
        expect(allowWithAudit({scope: "x", reason: ""}, {})).toBe(false);
    });

    test("rejects an empty environment value", () => {
        expect(overrideReason({[OVERRIDE_ENV]: ""})).toBeNull();
    });

    test("rejects a whitespace-only reason", () => {
        expect(overrideReason({[OVERRIDE_ENV]: "   \t "})).toBeNull();
        expect(allowWithAudit({scope: "x", reason: ""}, {[OVERRIDE_ENV]: "  "}))
            .toBe(false);
    });

    test("accepts and trims a supplied reason", () => {
        expect(overrideReason({[OVERRIDE_ENV]: "  加了三个新技能  "}))
            .toBe("加了三个新技能");
    });

    test("does not write an audit row when override is denied", () => {
        allowWithAudit({scope: "parity-corpus", reason: ""}, {});
        expect(entries(), "Denied override wrote an audit record").toEqual([]);
    });
});

describe("budget override audit", () => {
    test("records scope reason and details for an accepted override", () => {
        const accepted = allowWithAudit(
            {scope: "parity-corpus", reason: "", details: {ratio: 1.25, observed: 1.31}},
            {[OVERRIDE_ENV]: "重写了 ship 的散文"},
        );
        expect(accepted).toBe(true);
        const rows = entries();
        expect(rows.length).toBe(1);
        expect(rows[0]!["scope"]).toBe("parity-corpus");
        expect(rows[0]!["reason"]).toBe("重写了 ship 的散文");
        expect(rows[0]!["details"]).toEqual({ratio: 1.25, observed: 1.31});
        expect(typeof rows[0]!["timestamp"]).toBe("string");
    });

    test("writes to the explicit state root instead of the home directory", () => {
        const root = join(home, "state");
        process.env.PARAX_STATE_ROOT = root;
        logBudgetOverride({scope: "size", reason: "approved"});
        expect(existsSync(join(root, "analytics", "spend-overrides.jsonl"))).toBe(true);
        expect(existsSync(join(home, ".parax"))).toBe(false);
    });

    test("appends without overwriting earlier records", () => {
        logBudgetOverride({scope: "a", reason: "一"});
        logBudgetOverride({scope: "b", reason: "二"});
        expect(entries().map((row) => row["scope"])).toEqual(["a", "b"]);
    });

    test("creates a missing audit directory", () => {
        expect(existsSync(join(home, ".parax", "analytics"))).toBe(false);
        logBudgetOverride({scope: "a", reason: "一"});
        expect(entries().length).toBe(1);
    });

    test("does not throw when audit storage is unwritable", () => {
        const blocked = join(home, "not-a-dir-file");
        require("node:fs").writeFileSync(blocked, "x");
        process.env["HOME"] = join(blocked, "sub");
        expect(() => logBudgetOverride({scope: "a", reason: "一"})).not.toThrow();
        process.env["HOME"] = home;
    });

    test("writes independently parseable JSONL rows", () => {
        logBudgetOverride({scope: "a", reason: "带\n换行的理由"});
        const raw = readFileSync(auditPath(), "utf8");
        expect(raw.trim().split("\n").length, "Reason newline broke the JSONL row")
            .toBe(1);
        expect((JSON.parse(raw.trim()) as Record<string, unknown>)["reason"])
            .toBe("带\n换行的理由");
    });
});
