/**
 * @fileoverview 验证技能覆盖守卫能够拒绝无效的技能产物和注册状态
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    checkCarvedSkill,
    checkRegistryCompleteness,
    checkSkillFloor,
    discoverCarvedSkills,
    discoverSkills,
} from "./helpers/skill-coverage-checks.ts";

let root = "";

// 正文需要稳定超过结构守卫的字符下限
const FAT_BODY =
    "这是一段够长的正文,用来越过结构地板的 200 字符下限。地板查的是" +
    "\"这个 skill 是不是个空壳\",所以样例得先有真正的分量,否则后面注入的缺陷" +
    "会被\"正文太薄\"这条盖过去,反面用例就分不清到底是哪条在报错了。" +
    "下限那条数的是字符不是字节,所以这里也照字符凑够——一个中文字算一个。" +
    "多写这么两行不是凑数,是让控制组真的落在下限之上,而不是擦着边过去:" +
    "擦边过的控制组,以后谁把下限调高一点就会莫名其妙变红,查半天发现是样例的锅。";

interface SkillOpts {
    // 开头不是 frontmatter
    noFrontmatter?: boolean;
    // frontmatter 没有结束标记
    unterminatedFrontmatter?: boolean;
    // frontmatter 没有 name
    noName?: boolean;
    // frontmatter 没有 description
    noDescription?: boolean;
    // 正文薄到过不了下限
    thinBody?: boolean;
    // 正文里留一个没被替换的占位符
    leakPlaceholder?: boolean;
    // 模拟直接手改产物且缺少自动生成标记
    noGeneratedHeader?: boolean;
}

/**
 * 创建技能样例并按选项注入一个结构缺陷
 * @param name 技能名称
 * @param opts 缺陷选项
 */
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

    const frontmatter = [
        opts.noName ? null : `name: ${name}`,
        opts.noDescription ? null : "description: 反面用例的样例 skill",
    ].filter(Boolean).join("\n");

    writeFileSync(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\n\n${body}\n`);
}

interface CarveOpts {
    // 完全没有 sections 目录
    noSectionsDir?: boolean;
    // sections 目录里没有模板
    noTemplate?: boolean;
    // 模板没有对应的渲染产物
    noRendered?: boolean;
    // 骨架没有指向渲染产物的引用
    noPointer?: boolean;
}

/**
 * 创建分段技能样例并按选项注入一个结构缺陷
 * @param name 技能名称
 * @param opts 缺陷选项
 */
function writeCarvedSkill(name: string, opts: CarveOpts = {}): void {
    const dir = join(root, "skills", name);
    mkdirSync(dir, {recursive: true});

    const pointer = opts.noPointer ? "" : "\n照着 `sections/body.md` 做。\n";
    writeFileSync(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: 反面用例的分段样例\n---\n\n${FAT_BODY}\n${pointer}`,
    );

    if (opts.noSectionsDir) {
        return;
    }

    const sectionsDir = join(dir, "sections");
    mkdirSync(sectionsDir, {recursive: true});
    if (opts.noTemplate) {
        return;
    }

    writeFileSync(join(sectionsDir, "body.md.tmpl"), "## 正文\n模板。\n");
    if (opts.noRendered) {
        return;
    }

    writeFileSync(join(sectionsDir, "body.md"), "## 正文\n渲染产物。\n");
}

/**
 * 删除一个技能样例
 * @param name 技能名称
 */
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

describe("skill floor rejects invalid products", () => {
    test("accepts a valid control fixture", () => {
        writeSkill("goodskill");
        expect(checkSkillFloor(root, "goodskill")).toEqual([]);
        drop("goodskill");
    });

    test("rejects a missing SKILL.md", () => {
        expect(checkSkillFloor(root, "nosuchskill").some((failure) =>
            failure.includes("cannot read SKILL.md")
        )).toBe(true);
    });

    test("rejects content without opening frontmatter", () => {
        writeSkill("nofmskill", {noFrontmatter: true});
        expect(checkSkillFloor(root, "nofmskill").some((failure) =>
            failure.includes("frontmatter opening is missing")
        )).toBe(true);
        drop("nofmskill");
    });

    test("rejects unterminated frontmatter", () => {
        writeSkill("openfmskill", {unterminatedFrontmatter: true});
        expect(checkSkillFloor(root, "openfmskill").some((failure) =>
            failure.includes("frontmatter closing marker is missing")
        )).toBe(true);
        drop("openfmskill");
    });

    test("rejects a missing name", () => {
        writeSkill("nonameskill", {noName: true});
        expect(checkSkillFloor(root, "nonameskill").some((failure) =>
            failure.includes("frontmatter name is missing")
        )).toBe(true);
        drop("nonameskill");
    });

    test("rejects a missing description", () => {
        writeSkill("nodescskill", {noDescription: true});
        expect(checkSkillFloor(root, "nodescskill").some((failure) =>
            failure.includes("frontmatter description is missing")
        )).toBe(true);
        drop("nodescskill");
    });

    test("rejects a body below the size floor", () => {
        writeSkill("thinskill", {thinBody: true});
        expect(checkSkillFloor(root, "thinskill").some((failure) =>
            failure.includes("below the minimum of 200")
        )).toBe(true);
        drop("thinskill");
    });

    test("rejects a missing AUTO-GENERATED marker", () => {
        writeSkill("handeditedskill", {noGeneratedHeader: true});
        expect(checkSkillFloor(root, "handeditedskill").some((failure) => failure.includes("AUTO-GENERATED")))
            .toBe(true);
        drop("handeditedskill");
    });

    test("rejects an unresolved placeholder", () => {
        writeSkill("leakskill", {leakPlaceholder: true});
        const failures = checkSkillFloor(root, "leakskill");
        expect(failures.some((failure) =>
            failure.includes("unresolved placeholders") && failure.includes("SOME_PLACEHOLDER")
        )).toBe(true);
        drop("leakskill");
    });
});

describe("carved-skill checks reject invalid products", () => {
    test("accepts a valid carved control fixture", () => {
        writeCarvedSkill("goodcarve");
        expect(checkCarvedSkill(root, "goodcarve")).toEqual([]);
        drop("goodcarve");
    });

    test("rejects a missing skeleton", () => {
        expect(checkCarvedSkill(root, "nosuchcarve").some((failure) =>
            failure.includes("cannot read the Skill skeleton")
        )).toBe(true);
    });

    test("rejects a missing sections directory", () => {
        writeCarvedSkill("nosecdir", {noSectionsDir: true});
        expect(checkCarvedSkill(root, "nosecdir").some((failure) =>
            failure.includes("has no sections directory")
        )).toBe(true);
        drop("nosecdir");
    });

    test("rejects a sections directory without templates", () => {
        writeCarvedSkill("notmpl", {noTemplate: true});
        expect(checkCarvedSkill(root, "notmpl").some((failure) =>
            failure.includes("has no .md.tmpl files")
        )).toBe(true);
        drop("notmpl");
    });

    test("rejects a template without its rendered product", () => {
        writeCarvedSkill("norendered", {noRendered: true});
        const failures = checkCarvedSkill(root, "norendered");
        expect(failures.some((failure) => failure.includes("has no rendered product"))).toBe(true);
        drop("norendered");
    });

    test("rejects a section without a skeleton pointer", () => {
        writeCarvedSkill("nopointer", {noPointer: true});
        const failures = checkCarvedSkill(root, "nopointer");
        expect(failures.some((failure) =>
            failure.includes("skeleton does not reference sections/body.md")
        )).toBe(true);
        drop("nopointer");
    });
});

describe("registry checks reject inconsistent inventory", () => {
    test("rejects an unregistered on-disk skill", () => {
        writeSkill("unregisteredskill");
        expect(discoverSkills(root)).toContain("unregisteredskill");
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((failure) =>
            failure.includes("unregisteredskill") && failure.includes("is not registered")
        )).toBe(true);
        drop("unregisteredskill");
    });

    test("rejects a registry entry missing from disk", () => {
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((failure) =>
            failure.includes("Registered Skill is missing on disk") && failure.includes("ship")
        )).toBe(true);
    });

    test("rejects an unregistered carved skill", () => {
        writeCarvedSkill("sneakycarve");
        expect(discoverCarvedSkills(root)).toContain("sneakycarve");
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((failure) =>
            failure.includes("sneakycarve") && failure.includes("missing from CARVED_SKILLS")
        )).toBe(true);
        drop("sneakycarve");
    });

    test("rejects a carved registry entry without sections", () => {
        const failures = checkRegistryCompleteness(root);
        expect(failures.some((failure) =>
            failure.includes("CARVED_SKILLS entry is not sectioned on disk") && failure.includes("plan")
        )).toBe(true);
    });
});
