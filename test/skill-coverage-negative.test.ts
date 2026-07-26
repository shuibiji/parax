/**
 * @fileoverview 守卫的守卫——证明 skill-coverage-checks.ts 里的检查真的会咬人。
 *
 * skill-coverage.test.ts 证明的是"真的 skill 能过";这份证明的是"坏的 skill 过不去"。
 * 少了这一份,检查函数里写错一个条件(比如把 `!content.startsWith` 写成
 * `content.startsWith`)会一路绿灯、什么都不挡——而"守卫自己坏了却一片绿"正是
 * 这套东西存在的理由。
 *
 * 做法:检查函数吃一个 root 参数,所以这里把**真的**检查函数指向一个临时样例目录,
 * 而不是去测一个包装层。注册表那侧不注入(跟 gstack 一样),只让盘上那侧变——
 * 于是"表里有盘上没有"这类失败必然同时出现一堆,断言因此用 some(...includes)
 * 挑出我这次故意造的那条,不用 toEqual。
 *
 * 每个坏样例前面都有一个控制组:先证明样例生成器产出的东西本身是好的,这样后面
 * 某条失败才能归因到"我注入的那个缺陷",而不是"样例本身就写坏了"。
 *
 * 有两个分支这里没覆盖到,是真空白,不是漏写:
 *  - checkRegistryCompleteness 里 `kind === "external"` 那段。当前登记表一条
 *    external 都没有(真跑代理那批还没建),这段够不着。等那批建好、表里的条目
 *    翻回 external,补一个"externalTest 指向不存在的文件"的反面用例。
 *  - 同一函数里 `reason` 为空那段。真登记表里每条 reason 都非空,同样够不着。
 *  这两段都要注册表可注入才测得了,而 gstack 的对应检查(expectedSections 为空)
 *  也是同样够不着、同样没注入。这里不为它们单开一个注入口。
 */
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    discoverSkills,
    discoverCarvedSkills,
    checkRegistryCompleteness,
    checkSkillFloor,
    checkCarvedSkill,
} from "./helpers/skill-coverage-checks.ts";

let root = "";

/** 够长、能过 200 字符下限的正文。 */
const FAT_BODY =
    "这是一段够长的正文,用来越过结构地板的 200 字符下限。地板查的是" +
    "\"这个 skill 是不是个空壳\",所以样例得先有真正的分量,否则后面注入的缺陷" +
    "会被\"正文太薄\"这条盖过去,反面用例就分不清到底是哪条在报错了。" +
    "下限那条数的是字符不是字节,所以这里也照字符凑够——一个中文字算一个。" +
    "多写这么两行不是凑数,是让控制组真的落在下限之上,而不是擦着边过去:" +
    "擦边过的控制组,以后谁把下限调高一点就会莫名其妙变红,查半天发现是样例的锅。";

interface SkillOpts {
    /** 开头不是 frontmatter */
    noFrontmatter?: boolean;
    /** frontmatter 没有结束标记 */
    unterminatedFrontmatter?: boolean;
    /** frontmatter 里没有 name */
    noName?: boolean;
    /** frontmatter 里没有 description */
    noDescription?: boolean;
    /** 正文薄到过不了下限 */
    thinBody?: boolean;
    /** 正文里留一个没被替换的占位符 */
    leakPlaceholder?: boolean;
    /** 模拟直接手改产物,缺自动生成标记 */
    noGeneratedHeader?: boolean;
}

/** 在 root 下面造一个 skill。默认造好的,opts 里挑一样弄坏。 */
function writeSkill(name: string, opts: SkillOpts = {}): void {
    const dir = join(root, "skills", name);
    mkdirSync(dir, {recursive: true});

    const body = (opts.noGeneratedHeader ? "" : "<!-- AUTO-GENERATED -->\n") +
        (opts.thinBody ? "太短。" : FAT_BODY) +
        (opts.leakPlaceholder ? "\n\n还剩一个 {{SOME_PLACEHOLDER}} 没被替换。" : "");

    if (opts.noFrontmatter) {
        writeFileSync(join(dir, "SKILL.md"), `# ${name}\n\n${body}\n`);
        return;
    }
    if (opts.unterminatedFrontmatter) {
        writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: 样例\n\n${body}\n`);
        return;
    }

    const fm = [
        opts.noName ? null : `name: ${name}`,
        opts.noDescription ? null : "description: 反面用例的样例 skill",
    ].filter(Boolean).join("\n");

    writeFileSync(join(dir, "SKILL.md"), `---\n${fm}\n---\n\n${body}\n`);
}

interface CarveOpts {
    /** 完全没有 sections/ 目录 */
    noSectionsDir?: boolean;
    /** 有 sections/ 但里面没有 .md.tmpl */
    noTemplate?: boolean;
    /** 有 .md.tmpl 但没有对应的渲染产物 */
    noRendered?: boolean;
    /** 有渲染产物但骨架里没有指向它的引用 */
    noPointer?: boolean;
}

/** 在 root 下面造一个分段化的 skill。默认造好的,opts 里挑一样弄坏。 */
function writeCarvedSkill(name: string, opts: CarveOpts = {}): void {
    const dir = join(root, "skills", name);
    mkdirSync(dir, {recursive: true});

    const pointer = opts.noPointer ? "" : "\n照着 `sections/body.md` 做。\n";
    writeFileSync(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: 反面用例的分段样例\n---\n\n${FAT_BODY}\n${pointer}`,
    );

    if (opts.noSectionsDir) { return; }

    const secDir = join(dir, "sections");
    mkdirSync(secDir, {recursive: true});
    if (opts.noTemplate) { return; }

    writeFileSync(join(secDir, "body.md.tmpl"), "## 正文\n模板。\n");
    if (opts.noRendered) { return; }

    writeFileSync(join(secDir, "body.md"), "## 正文\n渲染产物。\n");
}

/** 用完就删,免得上一条的样例污染下一条。 */
function drop(name: string): void {
    rmSync(join(root, "skills", name), {recursive: true, force: true});
}

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "parax-coverage-neg-"));
    mkdirSync(join(root, "skills"), {recursive: true});
});
afterAll(() => {
    rmSync(root, {recursive: true, force: true});
});

describe("结构地板会咬人", () => {
    test("控制组:一个造好的样例能过地板", () => {
        writeSkill("goodskill");
        expect(checkSkillFloor(root, "goodskill")).toEqual([]);
        drop("goodskill");
    });

    test("SKILL.md 根本不在时报错(不是当成通过)", () => {
        expect(checkSkillFloor(root, "nosuchskill").some((f) => f.includes("读不到 SKILL.md"))).toBe(true);
    });

    test("开头不是 frontmatter 时报错", () => {
        writeSkill("nofmskill", {noFrontmatter: true});
        expect(checkSkillFloor(root, "nofmskill").some((f) => f.includes("开头不是 frontmatter"))).toBe(true);
        drop("nofmskill");
    });

    test("frontmatter 没有结束标记时报错", () => {
        writeSkill("openfmskill", {unterminatedFrontmatter: true});
        expect(checkSkillFloor(root, "openfmskill").some((f) => f.includes("没有结束标记"))).toBe(true);
        drop("openfmskill");
    });

    test("缺 name 时报错", () => {
        writeSkill("nonameskill", {noName: true});
        expect(checkSkillFloor(root, "nonameskill").some((f) => f.includes("缺 name"))).toBe(true);
        drop("nonameskill");
    });

    test("缺 description 时报错", () => {
        writeSkill("nodescskill", {noDescription: true});
        expect(checkSkillFloor(root, "nodescskill").some((f) => f.includes("缺 description"))).toBe(true);
        drop("nodescskill");
    });

    test("正文太薄时报错", () => {
        writeSkill("thinskill", {thinBody: true});
        expect(checkSkillFloor(root, "thinskill").some((f) => f.includes("太薄了"))).toBe(true);
        drop("thinskill");
    });

    test("缺 AUTO-GENERATED 标记时报错", () => {
        writeSkill("handeditedskill", {noGeneratedHeader: true});
        expect(checkSkillFloor(root, "handeditedskill").some((f) => f.includes("AUTO-GENERATED"))).toBe(true);
        drop("handeditedskill");
    });

    test("占位符没被替换时报错", () => {
        writeSkill("leakskill", {leakPlaceholder: true});
        const failures = checkSkillFloor(root, "leakskill");
        expect(failures.some((f) => f.includes("占位符没被替换掉") && f.includes("SOME_PLACEHOLDER"))).toBe(true);
        drop("leakskill");
    });
});

describe("分段检查会咬人", () => {
    test("控制组:一个造好的分段样例能过", () => {
        writeCarvedSkill("goodcarve");
        expect(checkCarvedSkill(root, "goodcarve")).toEqual([]);
        drop("goodcarve");
    });

    test("骨架读不到时报错", () => {
        expect(checkCarvedSkill(root, "nosuchcarve").some((f) => f.includes("读不到骨架"))).toBe(true);
    });

    test("没有 sections/ 目录时报错", () => {
        writeCarvedSkill("nosecdir", {noSectionsDir: true});
        expect(checkCarvedSkill(root, "nosecdir").some((f) => f.includes("没有 sections/ 目录"))).toBe(true);
        drop("nosecdir");
    });

    test("sections/ 里没有模板时报错", () => {
        writeCarvedSkill("notmpl", {noTemplate: true});
        expect(checkCarvedSkill(root, "notmpl").some((f) => f.includes("没有 .md.tmpl"))).toBe(true);
        drop("notmpl");
    });

    test("模板没有对应渲染产物时报错", () => {
        writeCarvedSkill("norendered", {noRendered: true});
        const failures = checkCarvedSkill(root, "norendered");
        expect(failures.some((f) => f.includes("没有对应的渲染产物"))).toBe(true);
        drop("norendered");
    });

    test("分段存在但骨架里没人引用时报错", () => {
        writeCarvedSkill("nopointer", {noPointer: true});
        const failures = checkCarvedSkill(root, "nopointer");
        expect(failures.some((f) => f.includes("没有指向") && f.includes("没人会去读它"))).toBe(true);
        drop("nopointer");
    });
});

describe("登记表对账会咬人", () => {
    // 这里没有控制组:临时 root 上不可能有全部 19 个 skill,所以"表里有盘上没有"
    // 那一侧必然一直在报。控制组由 skill-coverage.test.ts 对着真仓库担着——那份
    // 断言的是 toEqual([]),真过了才算数。这里只挑出本次故意造的那一条。

    test("盘上有 skill 却没登记 → 报出来", () => {
        writeSkill("unregisteredskill");
        expect(discoverSkills(root)).toContain("unregisteredskill");
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((f) =>
            f.includes("unregisteredskill") && f.includes("登记表里没有"))).toBe(true);
        drop("unregisteredskill");
    });

    test("登记表里有盘上却没有 → 报僵尸条目", () => {
        // 临时 root 是空的,所以每一条登记都该被认成僵尸。挑一条真的来断言。
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((f) => f.includes("僵尸条目") && f.includes("ship"))).toBe(true);
    });

    test("盘上分段化了但不在 CARVED_SKILLS 名单里 → 报出来", () => {
        writeCarvedSkill("sneakycarve");
        expect(discoverCarvedSkills(root)).toContain("sneakycarve");
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((f) =>
            f.includes("sneakycarve") && f.includes("CARVED_SKILLS 里没有"))).toBe(true);
        drop("sneakycarve");
    });

    test("CARVED_SKILLS 里有但盘上没分段 → 报出来", () => {
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((f) =>
            f.includes("CARVED_SKILLS 里有但盘上没分段") && f.includes("plan"))).toBe(true);
    });
});
