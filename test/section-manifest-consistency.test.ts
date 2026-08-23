/**
 * @fileoverview 分段登记表 ↔ 盘上文件的一致性。
 *
 * 分段技能（`plan` / `plan-review` / `plan-eng-review` / `ship`）把散文重的步骤拆进
 * `sections/<id>.md`，`sections/manifest.json` 记着有哪些。三种对不上，后果各不相同：
 *
 * | 情况 | 后果 |
 * |---|---|
 * | `X.md` 在，但 `X.md.tmpl` 没了 | 下次重建它就消失，而现在看起来一切正常 |
 * | `X.md` 缺 AUTO-GENERATED 头 | 有人手改了产物，下次重建被覆盖 |
 * | `X.md.tmpl` 在，登记表里没登记 | **那一步永远不会被读** —— 索引表和指针都由登记表驱动 |
 *
 * ## 从上游搬来的三点做法
 *
 * 出自 `gstack test/section-manifest-consistency.test.ts:1-108`（通读）：
 *  1. **动态发现**：扫顶层目录，凡带 `sections/manifest.json` 的就算分段技能 ——
 *     新拆一个自动纳入，不用改这份测试
 *  2. **绊线**：明确断言已知的分段技能在发现结果里，否则登记表被删时动态发现会空转
 *  3. **每个技能的数据在它自己的 describe 里读**，不在模块顶层。上游注释记着这条来自
 *     Codex 外部意见：拆分进行中（登记表先加、`.md` 还没生成）时，只让那一个技能的
 *     断言红，不会整个模块崩，而且套件不会静默退化成只测一个技能
 *
 * ## 一处有意比上游严
 *
 * 上游对"模板没登记"只 WARN，那条断言写的是
 * `expect(unlisted.length).toBeLessThanOrEqual(unlisted.length)` —— **恒真**，只打
 * console.warn（它自己注释成 "always passes; WARN only"，计划 v2.1 才转 FAIL）。
 * parax directly fails: all five carved skills currently align (0 unlisted and 0 orphan sections).
 * 恒真断言留在代码里是陷阱 —— 后来人看到有测试，以为守住了。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SKILLS = join(ROOT, "skills");

interface SectionEntry {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

/** 顶层技能目录里，凡自带 sections/manifest.json 的。 */
function discoverCarved(): string[] {
    return readdirSync(SKILLS, {withFileTypes: true})
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((name) => existsSync(join(SKILLS, name, "sections", "manifest.json")))
        .sort();
}

const CARVED = discoverCarved();

describe("分段登记表 ↔ 盘上文件", () => {
    test("已知的分段技能都被发现了（防动态发现空转）", () => {
        // 登记表被删时，上面那个发现函数会安静地少返回一个，
        // 于是它名下所有断言一起消失、套件照绿。这条绊线就是拦这个。
        for (const s of ["plan", "plan-review", "plan-design-review", "plan-eng-review", "ship"]) {
            expect(CARVED, `${s} 的 sections/manifest.json 不见了`).toContain(s);
        }
    });

    for (const skill of CARVED) {
        describe(skill, () => {
            // 每个技能的盘面在它自己的 case 里读 —— 拆分进行中时只红这一个技能。
            const dir = join(SKILLS, skill, "sections");
            const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
                skill: string;
                sections: SectionEntry[];
            };
            const all = readdirSync(dir);
            const tmpls = all.filter((f) => f.endsWith(".md.tmpl"));
            const mds = all.filter((f) => f.endsWith(".md") && !f.endsWith(".md.tmpl"));

            test("登记表能解析,skill 字段对得上,sections 非空", () => {
                expect(manifest.skill).toBe(skill);
                expect(Array.isArray(manifest.sections)).toBe(true);
                expect(manifest.sections.length).toBeGreaterThan(0);
            });

            test("每条登记既有模板源、也有生成好的产物", () => {
                for (const s of manifest.sections) {
                    expect(existsSync(join(dir, `${s.file}.tmpl`)), `${s.id} 缺模板源`).toBe(true);
                    expect(existsSync(join(dir, s.file)), `${s.id} 缺生成产物`).toBe(true);
                }
            });

            test("登记表是被动的:不许带机器判据", () => {
                // 登记表自己的 note 写着"什么时候读哪一段,只由骨架散文决定;这里没有
                // 机器判据"。放一个 applies_when 进来就成了两套判据,而散文那套会被
                // 悄悄绕过 —— 注释拦不住这件事,这条断言才拦得住。
                for (const s of manifest.sections) {
                    expect(s, `${s.id} 带了 applies_when`).not.toHaveProperty("applies_when");
                    expect(s, `${s.id} 带了 required_for`).not.toHaveProperty("required_for");
                    for (const f of ["id", "file", "title", "trigger"] as const) {
                        expect(typeof s[f], `${s.id} 的 ${f} 不是字符串`).toBe("string");
                        expect(s[f].length, `${s.id} 的 ${f} 是空的`).toBeGreaterThan(0);
                    }
                }
            });

            test("那句被动登记的说明还在（说明没了,上一条就没了理由）", () => {
                const note = (JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {note?: string}).note;
                expect(note, `${skill} 的登记表缺 note`).toBeDefined();
                expect(note).toMatch(/passive registry/i);
                expect(note).toMatch(/no machine predicate here/);
            });

            test("没有产物孤儿:每个 X.md 都有 X.md.tmpl", () => {
                // 孤儿产物下次重建就消失,而在此之前一切看起来正常。
                const orphans = mds.filter((md) => !tmpls.includes(`${md}.tmpl`));
                expect(orphans.join(", "), "这些产物没有模板源").toBe("");
            });

            test("产物没被手改过:每个 X.md 都带 AUTO-GENERATED 头", () => {
                for (const md of mds) {
                    const head = readFileSync(join(dir, md), "utf8").slice(0, 160);
                    expect(head, `${md} 缺自动生成标记,像是被手改过`).toContain("AUTO-GENERATED");
                }
            });

            test("没有登记表孤儿:每个模板都登记了（比上游严,上游此条只 WARN）", () => {
                // 没登记的模板会被渲染成产物,但索引表和 STOP 指针都由登记表驱动 ——
                // 那一步永远不会被读到,而盘上确实躺着一个文件,看起来像是接上了。
                const listed = new Set(manifest.sections.map((s) => `${s.file}.tmpl`));
                const unlisted = tmpls.filter((t) => !listed.has(t));
                expect(unlisted.join(", "), "这些模板没在 manifest.json 里登记").toBe("");
            });

            test("id 与 file 都不重复", () => {
                const ids = manifest.sections.map((s) => s.id);
                expect(new Set(ids).size, `id 有重复: ${ids.join(", ")}`).toBe(ids.length);
                const files = manifest.sections.map((s) => s.file);
                expect(new Set(files).size, `file 有重复: ${files.join(", ")}`).toBe(files.length);
            });
        });
    }
});
