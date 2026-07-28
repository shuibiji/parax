/**
 * @fileoverview lib/option-key.ts —— 界面选项文字换成花名册登记键。
 *
 * 这层是纯函数,两个钩子共用。落盘的键错了不会报错,只会让下游按键取值的统计
 * 静默查空,所以每条判据都要单独钉:认文字不认位置、字母靠当次选项还原、
 * 认不出就保留原文不猜。
 */
import {describe, expect, test} from "bun:test";
import {resolveOptionKey} from "../lib/option-key.ts";

const KEYS = ["accept", "revise", "reject"] as const;

describe("按文字取键", () => {
    test("裸标签与键忽略大小写相等", () => {
        expect(resolveOptionKey(KEYS, "Accept", ["Accept", "Revise", "Reject"])).toBe("accept");
        expect(resolveOptionKey(KEYS, "REJECT", ["Accept", "Revise", "Reject"])).toBe("reject");
    });

    test("剥掉推荐尾巴后再比", () => {
        expect(resolveOptionKey(KEYS, "Accept (recommended)", ["Accept (recommended)", "Revise", "Reject"]))
            .toBe("accept");
    });

    test("剥掉字母前缀后再比,四种分隔符都认", () => {
        const shown = ["A) Accept", "B) Revise", "C) Reject"];
        expect(resolveOptionKey(KEYS, "A) Accept", shown)).toBe("accept");
        expect(resolveOptionKey(KEYS, "B. Revise", shown)).toBe("revise");
        expect(resolveOptionKey(KEYS, "C: Reject", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "A、Accept", shown)).toBe("accept");
    });

    test("空格与连字符视作相同", () => {
        const keys = ["switch", "continue-here"];
        expect(resolveOptionKey(keys, "Continue here", ["Switch", "Continue here"])).toBe("continue-here");
    });

    test("界面顺序与键序不一致时,认的仍是文字", () => {
        // 技能可以把推荐项提到首位。按位置取键会把"拒绝"记成"接受"。
        const shown = ["Reject (recommended)", "Revise", "Accept"];
        expect(resolveOptionKey(KEYS, "Reject (recommended)", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "Accept", shown)).toBe("accept");
    });
});

describe("裸字母答案", () => {
    test("按当次界面顺序还原成那一行,再按文字取键", () => {
        const shown = ["Reject (recommended)", "Revise", "Accept"];
        expect(resolveOptionKey(KEYS, "A", shown)).toBe("reject");
        expect(resolveOptionKey(KEYS, "B", shown)).toBe("revise");
        expect(resolveOptionKey(KEYS, "C", shown)).toBe("accept");
    });

    test("界面只展示部分选项且保留原字母时,取的是那一行的键", () => {
        // 技能可以只展示后两项,标签上的字母仍是原来的 B/C。此时用户打的 "B"
        // 指的是界面第一行 Revise;按字母序号直接取键序第二个会得到 revise 之外的项。
        expect(resolveOptionKey(KEYS, "B", ["B) Revise", "C) Reject"])).toBe("revise");
        expect(resolveOptionKey(KEYS, "C", ["B) Revise", "C) Reject"])).toBe("reject");
    });

    test("小写字母同样认", () => {
        expect(resolveOptionKey(KEYS, "b", ["Accept", "Revise", "Reject"])).toBe("revise");
    });

    test("字母超出当次选项数时不猜", () => {
        expect(resolveOptionKey(KEYS, "D", ["Accept", "Revise"])).toBeUndefined();
    });

    test("选项本身就是单个字母时,答案按标签认而不是按序号", () => {
        // 界面标签可以短到只有一个字母。此时"用户回传的整行标签"与"用户打的快捷字母"
        // 长得一样,按序号还原会取到另一行。标签能对上就以标签为准。
        expect(resolveOptionKey(["a", "b"], "A", ["B", "A"])).toBe("a");
        expect(resolveOptionKey(["a", "b"], "B", ["B", "A"])).toBe("b");
    });
});

describe("认不出就不猜", () => {
    test("没有登记键", () => {
        expect(resolveOptionKey(undefined, "Accept", ["Accept"])).toBeUndefined();
        expect(resolveOptionKey([], "Accept", ["Accept"])).toBeUndefined();
    });

    test("标签不对应任何键", () => {
        expect(resolveOptionKey(KEYS, "Something else", ["Something else"])).toBeUndefined();
    });

    test("空标签", () => {
        expect(resolveOptionKey(KEYS, "", ["Accept"])).toBeUndefined();
        expect(resolveOptionKey(KEYS, "   ", ["Accept"])).toBeUndefined();
    });

    test("只有字母前缀、没有正文", () => {
        expect(resolveOptionKey(KEYS, "A)", ["A)", "B)"])).toBeUndefined();
    });

    test("当次界面出现两个归一化后相同的标签时,无法确定是哪一项", () => {
        // 响应只回传标签文字,两行文字相同就分不出用户点的是第几行。
        // 此时任何一个键都是猜的,应保留原文交给人判断。
        const shown = ["Accept", "Accept"];
        expect(resolveOptionKey(KEYS, "Accept", shown)).toBeUndefined();
    });
});
