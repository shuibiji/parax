/**
 * @fileoverview 跨轮去重的压制判据 —— 决定"你说过不用管的，这次还报不报"。
 *
 * 这段散文此前没有专门的测试（全项目只有 `test/host-suppression.test.ts:58` 查过
 * 标题在不在）。它两个方向的代价不对称：
 *
 *  - 该压的没压 → 同一条问题烦你第二次，讨厌但看得见
 *  - **不该压的压了 → 一条真问题被吞掉**，没有任何提示 ← 严重得多
 *
 * ## 这一组盯的是后者
 *
 * 三条压制条件里，"指纹相同"是唯一的身份判据。指纹默认是 `path:line:category`，
 * 带路径，本来不会撞；但**散文明写允许发现自带 `fingerprint` 字段并原样使用**
 * （步骤 4）。两个不同文件里的发现若都自带同一个指纹（`null-check` 这种），
 * 上一轮跳过 `a.ts` 的那条，就会压掉这一轮 `b.ts` 里的真发现 —— 而用户从没对
 * `b.ts` 那条说过"不用管"。
 *
 * 所以判据必须**另外**要求文件相同，不能靠"指纹里通常带路径"。
 *
 * ## 与上游的关系
 *
 * gstack 同一机制（`scripts/resolvers/review.ts:1185-1225`）也只比指纹、不比文件，
 * 所以这条**不是抄漏的**，两边同源。它那边的两个判据是"指纹是否匹配"与"文件是否
 * 不在变更集"，同样没有身份约束。这里是往前走一步，不是对齐。
 *
 * ## 这一组不证明什么
 *
 * 只证明散文里立了这条判据。**不证明代理运行时真的照做** —— 那要真跑代理，
 * 属于另一层。这里守的是"该说的话在不在、有没有被改软"。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewCrossDedup} from "../scripts/resolvers/gen-review-cross-dedup.ts";

const ROOT = join(import.meta.dir, "..");
const out = genReviewCrossDedup();

/** 三条压制条件那一段。判据必须锚在段内 —— 整篇里 fingerprint 出现十几次。 */
function suppressBlock(): string {
    const from = out.indexOf("Suppress a finding only when ALL of these hold");
    expect(from, "找不到压制条件那一段").toBeGreaterThan(-1);
    const to = out.indexOf("Print: ", from);
    expect(to, "压制条件那段没有结束锚").toBeGreaterThan(from);
    return out.slice(from, to);
}

describe("压制判据：宁可多报一次，不许吞掉真发现", () => {
    test("切得到那一段（判据没空转）", () => {
        expect(suppressBlock().length).toBeGreaterThan(200);
    });

    test("要求指纹相同", () => {
        expect(suppressBlock()).toMatch(/fingerprint matches a prior/);
    });

    test("★ 另外要求是同一个文件，不靠指纹里带路径", () => {
        // 指纹默认带路径,但步骤 4 明写自带 fingerprint 时原样使用。
        // 少了这条,a.ts 里跳过的那条会压掉 b.ts 里同名指纹的真发现。
        const block = suppressBlock();
        expect(block, "没有一条要求文件相同 —— 自定义指纹撞了就跨文件误压")
            .toMatch(/same file|file path .*equals|identical file/i);
    });

    test("要求文件自上次跳过以来没变过", () => {
        expect(suppressBlock()).toMatch(/NOT in the changed-file set/);
    });

    test("要求计划范围一致（A 计划跳过的不压 B 计划）", () => {
        expect(suppressBlock()).toMatch(/plan\` context matches/);
    });

    test("拿不准时报出来，不压制", () => {
        // 整段的兜底方向。少了它,后人放宽任何一条判据都没有反向约束。
        expect(out, "没写清拿不准该往哪边倒")
            .toMatch(/When uncertain whether two findings\s*are the same, raise rather than suppress/);
    });
});

describe("只有 skipped 参与压制", () => {
    test("fixed / auto-fixed 必须重查", () => {
        // 修过的东西可能回退,压掉就等于放行一个已经复发的问题。
        expect(out).toMatch(/Ignore \\?`fixed\\?` \/ \\?`auto-fixed\\?` entries/);
        expect(out).toMatch(/those findings can recur and must\s*be re-checked/);
    });

    test("只有 skipped 驱动未来的压制", () => {
        expect(out).toMatch(/Only \\?`skipped\\?` drives future suppression/);
    });
});

describe("两处产物与生成器同源", () => {
    const SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
    ];

    test("两处都带这段，且逐字相同", () => {
        // 一处漂了就会出现"同一条发现,/review 压住、/ship 放出"。
        for (const rel of SITES) {
            expect(readFileSync(join(ROOT, rel), "utf8"), `${rel} 与生成器不一致`)
                .toContain(out);
        }
    });
});
