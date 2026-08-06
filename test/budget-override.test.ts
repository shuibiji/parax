/**
 * @fileoverview 放行阀 + 审计落账本身的单测。
 *
 * 这个模块的两个失败模式都是**静默的**,所以必须逐条钉:
 * - 放行阀该关的时候没关 → 门形同虚设,而测试照样绿,没人会发现。
 * - 放行了却没落账 → 事后查不出谁放的、为什么,门等于被悄悄拆了。
 *
 * 全程把 HOME 指到临时目录:`auditPath()` 走 `homedir()`,不隔离就会写进
 * 用户真的 `~/.parax`（本仓踩过一次,不可恢复）。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    OVERRIDE_ENV, allowWithAudit, auditPath, logBudgetOverride, overrideReason,
} from "./helpers/budget-override.ts";

let home = "";
let savedHome: string | undefined;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-budget-"));
    savedHome = process.env["HOME"];
    process.env["HOME"] = home;
    /*
     * **隔离没生效就当场停,一个字都不许写。**
     *
     * 2026-08-06 实测踩过:`auditPath()` 当时走 `homedir()`,而 `homedir()` 在进程
     * 启动时就把家目录定死了,同一进程里改 HOME 它不认 —— 于是这些用例把 6 条
     * 测试数据写进了用户真的 `~/.parax/analytics/spend-overrides.jsonl`
     * （已清理）。失败模式是**静默的**:测试只是断言不符,不会说"你写错地方了"。
     *
     * 这道闸让它出声:路径不在临时目录下,直接抛,后面所有写操作都不会发生。
     */
    if (!auditPath().startsWith(home)) {
        throw new Error(
            `HOME 隔离没生效:审计路径落在 ${auditPath()},不在临时目录 ${home} 下。` +
            "再往下跑会写进用户真实的 ~/.parax —— 先修 auditPath() 的家目录解析。",
        );
    }
});
afterEach(() => {
    if (savedHome === undefined) { delete process.env["HOME"]; } else { process.env["HOME"] = savedHome; }
    rmSync(home, {recursive: true, force: true});
});

/** 读审计文件的全部记录。文件不存在返回空数组。 */
function entries(): Array<Record<string, unknown>> {
    const p = auditPath();
    if (!existsSync(p)) { return []; }
    return readFileSync(p, "utf8").trim().split("\n").filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("★ 放行阀：什么时候放，什么时候不放", () => {
    test("★ 没设环境变量 → 不放行", () => {
        expect(overrideReason({})).toBeNull();
        expect(allowWithAudit({scope: "x", reason: ""}, {})).toBe(false);
    });

    test("★ 设成空串 → 不放行", () => {
        expect(overrideReason({[OVERRIDE_ENV]: ""})).toBeNull();
    });

    test("★ 设成纯空白 → 不放行（无理由放行比没有还坏）", () => {
        // 这条是分水岭:只判"变量存在不存在"的实现会在这里放行,
        // 于是审计轨迹里留下一条空理由的记录 —— 查不出任何东西。
        expect(overrideReason({[OVERRIDE_ENV]: "   \t "})).toBeNull();
        expect(allowWithAudit({scope: "x", reason: ""}, {[OVERRIDE_ENV]: "  "})).toBe(false);
    });

    test("★ 给了理由 → 放行，且理由去掉首尾空白", () => {
        expect(overrideReason({[OVERRIDE_ENV]: "  加了三个新技能  "})).toBe("加了三个新技能");
    });

    test("★ 不放行的时候一个字都不许落账", () => {
        allowWithAudit({scope: "parity-corpus", reason: ""}, {});
        expect(entries(), "没放行却写了审计记录 —— 账本会被噪音淹没").toEqual([]);
    });
});

describe("★ 审计落账：放行了必须留得下痕", () => {
    test("★ 放行一次 → 落一条，scope/reason/details 都在", () => {
        const ok = allowWithAudit(
            {scope: "parity-corpus", reason: "", details: {ratio: 1.25, observed: 1.31}},
            {[OVERRIDE_ENV]: "重写了 ship 的散文"},
        );
        expect(ok).toBe(true);
        const rows = entries();
        expect(rows.length).toBe(1);
        expect(rows[0]!["scope"]).toBe("parity-corpus");
        expect(rows[0]!["reason"]).toBe("重写了 ship 的散文");
        expect(rows[0]!["details"]).toEqual({ratio: 1.25, observed: 1.31});
        expect(typeof rows[0]!["timestamp"]).toBe("string");
    });

    test("★ 只追加，不覆盖 —— 第二次放行不许冲掉第一次", () => {
        // 覆盖式写入会让审计轨迹只剩最后一条,而"这个月放行了几次"正是要看的。
        logBudgetOverride({scope: "a", reason: "一"});
        logBudgetOverride({scope: "b", reason: "二"});
        expect(entries().map((r) => r["scope"])).toEqual(["a", "b"]);
    });

    test("★ 目录不存在也要能落账（第一次放行时它就不存在）", () => {
        expect(existsSync(join(home, ".parax", "analytics"))).toBe(false);
        logBudgetOverride({scope: "a", reason: "一"});
        expect(entries().length).toBe(1);
    });

    test("★ 写不进去也不许抛 —— 落账是旁路，不该把放行翻成失败", () => {
        // 把 HOME 指到一个"父目录是文件"的路径,mkdirSync 必然失败。
        const blocked = join(home, "not-a-dir-file");
        require("node:fs").writeFileSync(blocked, "x");
        process.env["HOME"] = join(blocked, "sub");
        expect(() => logBudgetOverride({scope: "a", reason: "一"})).not.toThrow();
        process.env["HOME"] = home;
    });

    test("★ 落的是真 JSONL —— 每行独立可解析", () => {
        logBudgetOverride({scope: "a", reason: "带\n换行的理由"});
        const raw = readFileSync(auditPath(), "utf8");
        expect(raw.trim().split("\n").length, "理由里的换行漏进了文件 —— JSONL 就碎了").toBe(1);
        expect((JSON.parse(raw.trim()) as Record<string, unknown>)["reason"]).toBe("带\n换行的理由");
    });
});
