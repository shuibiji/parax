/**
 * @fileoverview 反面样例：证明 2026-08-01/02 那批散文守卫真的会咬，而非只让当前仓库过绿。
 *
 * ## 为什么单独立一份
 *
 * 那批守卫（损坏诊断、字段清单、压制判据、内容基准）都是**对散文断言**的。我当时用
 * 一次性脚本验过它们会咬——改坏源文件、重建、看红、改回去。**但那个过程没留下来**：
 * 明天谁把判据改松了，没有任何东西会再检查一遍。
 *
 * 上游 `test/carve-guards-negative.test.ts:1-11` 把这件事说得最清楚：
 *
 * > Proves the guards actually BITE. … Without this, a logic bug in
 * > checkOrdering/checkCompleteness would pass silently and protect nothing —
 * > the exact silent-pass failure class this whole effort exists to kill.
 *
 * ## 形状照 parax 已有那四份，不另造
 *
 * `test/carve-section-ordering-negative.test.ts` 等四份的做法是：**把被检查的东西
 * 做成可注入的**，指向临时造出来的坏样例，跑真实的检查函数。
 *
 * 这批守卫检查的是**散文文本**，所以"可注入的东西"就是文本本身：把真实产物读出来、
 * 定点改坏、喂给同一个判据函数。判据从测试里抽出来共用，两边不会各写一份而漂移。
 *
 * **每组都先跑一遍真实产物当对照组** —— 没有对照组，"报错了"证明不了是这次改动导致的。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/**
 * 一条判据：给它一段文本，返回违规说明；空串表示通过。
 *
 * 这些函数就是各自那份测试里的断言，抽出来变成可以喂任意文本的形状 —— 于是同一个
 * 判据既能查真实产物，也能查故意改坏的副本。
 */
type ProseCheck = (text: string) => string;

/** 断言一条判据：真实产物必须过，每种坏法必须被点名。 */
function assertBites(
    name: string,
    check: ProseCheck,
    real: string,
    breakages: ReadonlyArray<{how: string; text: string}>,
): void {
    // 对照组：没有它，下面的"报错了"证明不了是这次改动导致的。
    expect(check(real), `${name}: 真实产物就没过判据 —— 判据本身写错了`).toBe("");
    for (const b of breakages) {
        expect(b.text, `${name}/${b.how}: 改坏后文本没变 —— 变异没生效,结论作废`).not.toBe(real);
        expect(check(b.text), `${name}/${b.how}: 弄坏了却没被咬住`).not.toBe("");
    }
}

// ─── 跨轮去重的压制判据 ────────────────────────────────────────────────────

describe("压制判据的守卫会咬", () => {
    const real = genReviewCrossDedup();

    /** 压制那一段必须同时立四条判据；少一条就是放宽压制，可能吞掉真发现。 */
    const check: ProseCheck = (text) => {
        const from = text.indexOf("Suppress a finding only when ALL of these hold");
        if (from < 0) { return "整段压制条件不见了"; }
        const to = text.indexOf("Print: ", from);
        if (to < 0) { return "压制条件那段没有结束锚"; }
        const block = text.slice(from, to);
        const rules: ReadonlyArray<[string, RegExp]> = [
            ["指纹相同", /fingerprint matches a prior/],
            ["同一个文件", /same file/i],
            ["内容指纹相同", /equals that skip's stored `file_sha`/],
            ["计划范围一致", /plan\` context matches/],
        ];
        for (const [label, re] of rules) {
            if (!re.test(block)) { return `压制判据少了「${label}」`; }
        }
        return "";
    };

    test("四条判据缺任何一条都会被咬住", () => {
        assertBites("压制判据", check, real, [
            {how: "删掉指纹相同", text: real.replace(/^.*fingerprint matches a prior.*$/m, "")},
            {how: "删掉同一个文件", text: real.replace(/^.*same file.*$/m, "")},
            {how: "删掉内容指纹", text: real.replace("equals that skip's stored `file_sha`", "is unchanged")},
            {how: "删掉计划范围", text: real.replace("`plan` context matches", "`plan` is ignored")},
            {how: "整段删掉", text: real.replace("Suppress a finding only when ALL of these hold", "Suppress freely")},
        ]);
    });

    /** 缺内容指纹时必须重新报，且不许退回去比 commit —— 那正是被替换掉的那个错基准。 */
    const failOpen: ProseCheck = (text) => {
        if (!/unknowable\.\s+Fail OPEN: raise the/.test(text)) { return "缺字段时没写清要重新报"; }
        if (!text.includes("Do NOT fall back to the record's `commit`")) { return "没堵住「退回比 commit」这条回头路"; }
        return "";
    };

    test("缺内容指纹时的兜底方向会被咬住", () => {
        assertBites("缺字段兜底", failOpen, real, [
            {how: "改成静默压掉", text: real.replace("Fail OPEN: raise the", "Fail CLOSED: suppress the")},
            {how: "放开退回比 commit", text: real.replace("Do NOT fall back", "Feel free to fall back")},
        ]);
    });
});

// ─── /ship 落账的字段清单 ──────────────────────────────────────────────────

describe("字段清单的守卫会咬", () => {
    const real = read("skills/ship/sections/pre-merge-review.md");

    /** 落账那份清单必须带齐去重要读的四个字段，且占位符不能是空的。 */
    const check: ProseCheck = (text) => {
        const anchor = "`findings` = array of per-finding records";
        const from = text.indexOf(anchor);
        if (from < 0) { return "找不到 findings 的字段清单"; }
        const m = /\{[^{}]*"fingerprint"[^{}]*\}/.exec(text.slice(from + anchor.length));
        if (!m) { return "清单后面没有 JSON 例子"; }
        for (const f of ["fingerprint", "file", "file_sha", "action"]) {
            const kv = new RegExp(`"${f}"\\s*:\\s*(?:"([^"]*)"|([^,}\\s"]+))`).exec(m[0]);
            if (!kv) { return `清单里 ${f} 缺失`; }
            if ((kv[1] ?? kv[2] ?? "").trim() === "") { return `清单里 ${f} 的占位符是空的`; }
        }
        return "";
    };

    test("四个字段缺任何一个、或写成空占位符,都会被咬住", () => {
        assertBites("字段清单", check, real, [
            {how: "漏掉 file", text: real.replaceAll('"file":"path",', "")},
            {how: "漏掉 file_sha", text: real.replaceAll('"file_sha":"<git hash-object output>",', "")},
            {how: "file 写成空串", text: real.replaceAll('"file":"path"', '"file":""')},
            {how: "整份清单删掉", text: real.replace("`findings` = array of per-finding records", "`findings` = records")},
        ]);
    });
});

// ─── plan-tune 的日志损坏诊断 ──────────────────────────────────────────────

describe("日志损坏诊断的守卫会咬", () => {
    const real = read("skills/plan-tune/SKILL.md");

    /**
     * 三种状态必须各有各的说法，且给模型的处置说明要在。
     * 只查围栏里的 bash 不够 —— 围栏外那几行删掉，行为测试全绿而模型不知道标记什么意思。
     */
    const check: ProseCheck = (text) => {
        if (!/CORRUPT_LOG/.test(text)) { return "没有全坏的标记"; }
        if (!/PARTIAL_LOG/.test(text)) { return "没有部分坏的标记"; }
        if (!/If `CORRUPT_LOG`/.test(text)) { return "没告诉模型 CORRUPT_LOG 怎么处置"; }
        if (!/If `PARTIAL_LOG`/.test(text)) { return "没告诉模型 PARTIAL_LOG 怎么处置"; }
        if (!/NOT the same as\s*having no questions yet/.test(text)) { return "没点明它不是「还没有数据」"; }
        if (/readFileSync\('\$_LOG'/.test(text)) { return "路径又拼回程序文本里了（带引号的目录会整段崩）"; }
        return "";
    };

    test("三种状态、处置说明、路径传法,坏任何一样都会被咬住", () => {
        assertBites("损坏诊断", check, real, [
            {how: "删掉全坏标记", text: real.replace(/CORRUPT_LOG/g, "NO_LOG")},
            {how: "删掉部分坏标记", text: real.replace(/PARTIAL_LOG/g, "")},
            {how: "删掉给模型的处置说明", text: real.replace("If `CORRUPT_LOG`", "Ignore this marker")},
            {how: "删掉「不是还没有数据」那句", text: real.replace("NOT the same as", "the same as")},
            {how: "路径拼回程序文本", text: real.replace("readFileSync(process.env._LOG", "readFileSync('$_LOG'")},
        ]);
    });
});

// ─── 元守卫：新增的判据必须进这份反面测试 ──────────────────────────────────

describe("这份反面测试自己也要完整", () => {
    /**
     * 上面两条元守卫原本是查源码里有没有那两句断言 —— **删掉断言、留着注释就照样绿**。
     * 那正是这份文件存在的意义所反对的：判据要真跑一遍，不是查字面。
     * 所以改成拿造出来的场景真调 assertBites，看它该炸的时候炸不炸。
     */
    const ok: ProseCheck = () => "";
    const always: ProseCheck = () => "坏了";

    test("真实产物没过判据时必须炸（对照组这一层在）", () => {
        // 判据写错、把好的也判成坏的 —— 必须当场炸，而不是让后面的坏样例"看起来咬中了"。
        expect(() => assertBites("x", always, "real", [{how: "any", text: "other"}]))
            .toThrow(/真实产物就没过判据/);
    });

    test("改坏后文本没变时必须炸（变异生效这一层在）", () => {
        // 本仓踩过的坑（记忆 mutation-must-assert-applied）：替换没命中，
        // "没红"就成了假结论。
        expect(() => assertBites("x", ok, "same", [{how: "没改动", text: "same"}]))
            .toThrow(/变异没生效/);
    });

    test("弄坏了却没被咬住时必须炸", () => {
        expect(() => assertBites("x", ok, "real", [{how: "坏法", text: "broken"}]))
            .toThrow(/弄坏了却没被咬住/);
    });

    test("一切正常时不炸", () => {
        const check: ProseCheck = (t) => (t === "real" ? "" : "坏了");
        expect(() => assertBites("x", check, "real", [{how: "坏法", text: "broken"}])).not.toThrow();
    });
});
