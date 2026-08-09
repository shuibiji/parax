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

/*
 * ## 跨文件:三处写「跳过的记录长什么样」,字段集必须同一套
 *
 * 从 `test/cross-file-rule-consistency.test.ts` 的判官那里**收回来**的一条判据。
 *
 * 收回的理由:那条规则查的是「三份文件列的字段一不一样」—— **逐字与结构**的事,
 * 正则判得死。交给判官反而不稳:2026-08-09 同一份输入连跑三次,红/绿/红,
 * 两次误判都栽在同一句上（`**A skipped entry has no file_sha**`,那是读端
 * 兼容老记录的分支,不是写入规则），而判官的 `intended` 里**已经逐字警告过**
 * 不要把这两句当矛盾。CLAUDE.md 6.4:静态判据只承诺逐字与结构,语义才交评审——
 * 这条本来就不该在判官那边。
 *
 * 判据取「跳过条目的写入形状里出现了哪些字段名」,三处取交集与差集比。
 * 措辞可以不同,字段名不许不同 —— 少一个,那次写入就静默丢数据(读端只认最近一条)。
 */
const SKIPPED_SOURCES = [
    "scripts/resolvers/gen-review-cross-dedup.ts",
    "skills/review/SKILL.md",
    "skills/ship/sections/pre-merge-review.md",
] as const;

/** 从一份文件里抠出 `"action":"skipped"` 那个 JSON 形状,返回它列的字段名集合。 */
function skippedFields(rel: string): Set<string> {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const at = text.indexOf('"action":"skipped"');
    expect(at, `${rel}: 找不到 "action":"skipped" 的写入形状`).toBeGreaterThan(-1);
    // 往前找到这个 JSON 对象的左花括号,往后找到配对的右花括号
    const open = text.lastIndexOf("{", at);
    const close = text.indexOf("}", at);
    expect(open, `${rel}: 定位不到左花括号`).toBeGreaterThan(-1);
    expect(close, `${rel}: 定位不到右花括号`).toBeGreaterThan(open);
    const obj = text.slice(open, close);
    return new Set([...obj.matchAll(/\\?"(\w+)\\?"\s*:/g)].map((m) => m[1]!));
}

describe("★ 跨文件：跳过条目的字段集，三处必须一样", () => {
    test("每处都抠得到那个写入形状 —— 抠空等于判据静默失效", () => {
        for (const f of SKIPPED_SOURCES) {
            expect(skippedFields(f).size, `${f}: 一个字段都没抠到`).toBeGreaterThan(2);
        }
    });

    test("★ 四个承重字段，三处一个都不许少", () => {
        // 少任何一个,那一端写出来的记录都会让下一轮的抑制失效或误压。
        for (const f of SKIPPED_SOURCES) {
            const got = skippedFields(f);
            for (const need of ["fingerprint", "action", "file", "file_sha", "confidence"]) {
                expect(got.has(need), `${f} 的跳过形状缺字段 ${need}：实际 ${[...got].join(",")}`).toBe(true);
            }
        }
    });

    test("★ 三处字段集完全相同 —— 多一个少一个都是漂移", () => {
        const sets = SKIPPED_SOURCES.map((f) => ({f, s: skippedFields(f)}));
        const base = sets[0]!;
        for (const other of sets.slice(1)) {
            const missing = [...base.s].filter((x) => !other.s.has(x));
            const extra = [...other.s].filter((x) => !base.s.has(x));
            expect(missing, `${other.f} 比 ${base.f} 少了字段`).toEqual([]);
            expect(extra, `${other.f} 比 ${base.f} 多了字段`).toEqual([]);
        }
    });
});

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
        // 判据从"不在变更集里"改成"内容指纹相同" —— 见下面那一组。
        expect(suppressBlock()).toMatch(/equals that skip's stored \\?`file_sha\\?`/);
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

/**
 * 判"这个文件自跳过以来变没变"的**基准**。
 *
 * 原来拿账本里存的 commit 去比。但 `/review` 明确支持审**没提交的改动**
 * （`skills/review/SKILL.md` 的 worktree-only 分支），那时候：
 *
 *   实际看到的 = 工作区里的新内容
 *   记录下来的 = 那个 commit 里的旧内容
 *
 * 两者不是一回事，于是两个方向都判错：
 *
 *   明明没改 → 判成改了 → 又问一遍（烦）
 *   **明明改了 → 判成没改 → 不问了**（真发现被吞 ← 严重）
 *
 * 上游 gstack 同样如此（`review/SKILL.md:1119-1126` 明写它的 diff 含未提交改动，
 * `:1805` 落账同样只存 commit），所以这不是抄漏，两边同源、都没处理。
 *
 * 改法：跳过时记下那个文件**当时的内容指纹**，下一轮重算再比。
 * 项目里没有现成的内容指纹做法（`implement` 判计划新鲜度也用 commit），是新机制。
 */
describe("变没变的基准：比内容，不比提交号", () => {
    test("跳过时要记下那个文件当时的内容指纹", () => {
        // 落到写入形状里才算数:只在别处提一句 hash-object,模型照样会按老样子写。
        expect(out, "写入形状里没有 file_sha —— 模型不会去记它")
            .toMatch(/"action":"skipped"[^}]*"file_sha":/);
        expect(out, "没告诉它这个值怎么算出来").toMatch(/git hash-object/);
    });

    test("取指纹的时机是「跳过那一刻的工作区」，不是某个提交", () => {
        // 拿 commit 里的内容算哈希等于什么都没改 —— 那正是这次要修的病。
        expect(out).toMatch(/at skip time, from the working tree/);
    });

    test("判「变没变」的基准是内容，不是跑 diff", () => {
        expect(out, "基准退回比 commit 了").toMatch(/git hash-object -- "<that skip's file>"/);
        expect(out, "还在用 git diff 算变更集").not.toMatch(/git diff --name-only/);
        // commit 只留作审计,明确不参与判断 —— 否则后人会把它当兜底加回来。
        expect(out).toMatch(/\\?`commit\\?` is audit trail only/);
    });

    test("老记录没有这个字段时报出来，不许当成「没变过」", () => {
        // 这条是整改的安全边:旧账本里的记录都没有 file_sha。若把"缺字段"当成
        // "没变",一条真发现会因为一条老记录被永久压掉。
        expect(out, "缺字段时没写清往哪边倒")
            .toMatch(/unknowable\.\s*Fail OPEN: raise the\s*finding rather than suppress it/);
        // 并且明确禁止退回去比 commit —— 那等于把刚修的洞原样加回来。
        expect(out, "没堵住「缺字段就退回比 commit」这条回头路")
            .toMatch(/Do NOT fall back to the record's \\?`commit\\?`/);
    });

    test("说清了为什么不能只靠 commit", () => {
        // 不写清理由,后人会觉得多存一个字段是冗余而删掉它。
        expect(out).toMatch(/uncommitted|working tree/i);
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

/*
 * 这一步覆盖不到对抗评审的发现 —— 它排在对抗评审之前，而对抗评审的发现
 * 进的是同一条 Fix-First 流水线（skills/review/SKILL.md:1850
 * "FIXABLE ... enters Fix-First pipeline"）。
 *
 * 上游同病：gstack `review/SKILL.md.tmpl` 的顺序是 {{REVIEW_ARMY}}:145 →
 * {{CROSS_REVIEW_DEDUP}}:153 → {{ADVERSARIAL_STEP}}:269，一样的洞。
 * **所以这不是对齐缺口，是两边共有的缺陷。**
 *
 * 修不修是范围问题（要动段序或加第二遍去重）；这里只做一件事：
 * 逼散文如实说出自己的边界，别写得像覆盖全部发现。
 */
describe("作用域要如实交代，不许写得像覆盖全部发现", () => {
    /**
     * 匹配前把空白折成单空格。散文换行位置变了不该让判据变红 —— 那不代表
     * 合同变了。（这一组的第二条本来写成裸字面串，"adversarial" 和 "review"
     * 之间正好折了行，判据当场假红。）
     */
    const flat = out.replace(/\s+/g, " ");

    test("★ 点名只覆盖上面合并的清单发现", () => {
        expect(flat, "没交代作用域 —— 'this round's findings' 读着像全都管，实际管不到对抗评审那类")
            .toContain("Scope: the checklist findings merged above.");
    });

    test("★ 说清为什么管不到：它排在对抗评审之前", () => {
        expect(flat, "没说清漏的是哪一类、为什么漏")
            .toContain("runs before the adversarial review");
    });

    test("★ 漏网的那条要出声，不能当成新发现报", () => {
        // 只说"我管不到"不够。用户上一轮明确说过不管的东西，
        // 换个路子又原样端上来且不作说明，比重复问更糟 —— 显得上一次的决定没被记住。
        expect(flat, "没要求对复现的旧发现出声说明")
            .toContain("the adversarial pass re-raised it");
    });

    test("★ 文档结构真的是这个顺序 —— 顺序变了这段话就是错的", () => {
        // 守卫的守卫：上面三条钉的是"散文这么说"。这条钉"事实真如此"。
        // 哪天有人把对抗评审挪到去重前面（把这个洞修了），这段作用域声明
        // 就变成一句错话，必须当场红，而不是留在产物里误导读者。
        const doc = readFileSync(join(ROOT, "skills/review/SKILL.md"), "utf8");
        const dedup = doc.indexOf("### Cross-review dedup");
        const adversarial = doc.indexOf("\n## Adversarial Review");
        expect(dedup, "产物里找不到跨轮去重段").toBeGreaterThan(-1);
        expect(adversarial, "产物里找不到对抗评审段").toBeGreaterThan(-1);
        expect(
            adversarial,
            "对抗评审已经排到去重之前了 —— 那个洞被修了，" +
            "生成器里那句「runs before the adversarial review」现在是错的，去改它",
        ).toBeGreaterThan(dedup);
    });
});
