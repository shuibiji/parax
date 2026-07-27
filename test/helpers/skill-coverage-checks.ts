/**
 * @fileoverview 覆盖登记表与结构地板的检查函数。
 *
 * 这里的每个函数都**返回失败清单,不做断言**。这是刻意的:能喂它一个故意弄坏的
 * 样例、验它真的会报错——一个自己坏掉的检查函数会在一片绿里什么都不验,而只有
 * 反面用例能抓到这种事。断言留给 .test.ts。
 *
 * 允许读文件。读不到就把错误变成清单里的一条,不往外抛——抛出去测试就断在半路,
 * 后面的检查一条都不跑,报告里也看不出到底哪些通过了。
 */
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL_COVERAGE, CARVED_SKILLS} from "./skill-coverage-registry.ts";

/** 盘上有哪些 skill——以 skills/<名>/SKILL.md 存在为准。 */
export function discoverSkills(root: string): string[] {
    const dir = join(root, "skills");
    if (!existsSync(dir)) { return []; }
    return readdirSync(dir, {withFileTypes: true})
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .filter((e) => existsSync(join(dir, e.name, "SKILL.md")))
        .map((e) => e.name)
        .sort();
}

/** 盘上哪些 skill 是分段化的——以 sections/ 目录里有 .md.tmpl 为准。 */
export function discoverCarvedSkills(root: string): string[] {
    return discoverSkills(root).filter((s) => {
        const sec = join(root, "skills", s, "sections");
        if (!existsSync(sec)) { return false; }
        return readdirSync(sec).some((f) => f.endsWith(".md.tmpl"));
    });
}

/**
 * 登记表与盘上的双向对账 + 表内自洽。
 *
 * 双向是关键:只查一个方向,要么新 skill 没人管、要么表里留着已删 skill 的僵尸条目,
 * 两种都会让"每个 skill 都有人盯"这句话变成假的。
 */
export function checkRegistryCompleteness(root: string): string[] {
    const failures: string[] = [];
    const onDisk = new Set(discoverSkills(root));
    const registered = new Set(SKILL_COVERAGE.map((c) => c.skill));

    for (const s of onDisk) {
        if (!registered.has(s)) {
            failures.push(
                `盘上有 skill 但登记表里没有(等于没人盯着): ${s} —— ` +
                `去 test/helpers/skill-coverage-registry.ts 加一条`,
            );
        }
    }
    for (const s of registered) {
        if (!onDisk.has(s)) {
            failures.push(`登记表里有但盘上没有(僵尸条目): ${s}`);
        }
    }

    // 表内自洽:每条都得真的引出一次断言,不能是空壳。
    for (const c of SKILL_COVERAGE) {
        if (!c.reason.trim()) {
            failures.push(`${c.skill}/${c.mode}: reason 是空的 —— 分类理由必须写出来,否则下一个人无从判断对错`);
        }
        if (c.kind === "external") {
            if (!c.externalTest) {
                failures.push(`${c.skill}/${c.mode}: kind 是 external 但没给 externalTest 路径`);
            } else if (!existsSync(join(root, c.externalTest))) {
                failures.push(`${c.skill}/${c.mode}: externalTest 指向的文件不在盘上: ${c.externalTest}`);
            }
        }
        // 分档与 kind 必须对应。移植自参考实现 test/skill-coverage-matrix.test.ts:31-42
        // 的形状检查(那边要求 gate/periodic 两个数组且 gate 非空;parax 是一条一档,
        // 所以判"该填的填了、不该填的没填")。
        //
        // 为什么要硬:真跑那批用例挂在 test:gate / test:periodic 两个入口后面
        // (闸门见 e2e-fixture.ts evalsEnabled)。非 static 的条目漏填 tier,
        // 就会从两个入口里**同时**漏掉 —— 等于永远不跑,而登记表上看着"已覆盖"。
        // 这正是登记表最该防的那种假绿。
        const needsTier = c.kind !== "static";
        if (needsTier && !c.tier) {
            failures.push(
                `${c.skill}/${c.mode}: kind 是 ${c.kind}(要真跑代理)却没填 tier —— ` +
                `test:gate 与 test:periodic 都不会挑到它,等于登记了却永远不跑`,
            );
        }
        if (!needsTier && c.tier) {
            failures.push(
                `${c.skill}/${c.mode}: kind 是 static(不真跑代理)却填了 tier=${c.tier} —— ` +
                `静态断言不分档,填了会让人以为有一条真跑用例`,
            );
        }
    }

    // 分段化名单也双向对账——它决定谁需要验"读了自己的分段"。
    const carvedOnDisk = new Set(discoverCarvedSkills(root));
    for (const s of carvedOnDisk) {
        if (!CARVED_SKILLS.includes(s)) {
            failures.push(`盘上分段化了但 CARVED_SKILLS 里没有: ${s}`);
        }
    }
    for (const s of CARVED_SKILLS) {
        if (!carvedOnDisk.has(s)) {
            failures.push(`CARVED_SKILLS 里有但盘上没分段: ${s}`);
        }
    }

    return failures;
}

/**
 * 单个 skill 的结构地板。
 *
 * 这六条是"这个 skill 至少没坏"的下限:文件在、frontmatter 认得出、是构建产物
 * 不是手改的、正文不是空壳、占位符没漏。
 */
export function checkSkillFloor(root: string, skill: string): string[] {
    const failures: string[] = [];
    const path = join(root, "skills", skill, "SKILL.md");

    let content: string;
    try {
        content = readFileSync(path, "utf8");
    } catch (err) {
        return [`${skill}: 读不到 SKILL.md: ${(err as Error).message}`];
    }

    if (!content.startsWith("---\n")) {
        failures.push(`${skill}: 开头不是 frontmatter`);
        return failures; // 后面几条都要切 frontmatter,切不了就别接着查了
    }
    const fmEnd = content.indexOf("\n---", 4);
    if (fmEnd < 0) {
        failures.push(`${skill}: frontmatter 没有结束标记`);
        return failures;
    }
    const fm = content.slice(4, fmEnd);
    const body = content.slice(fmEnd + 5).trim();

    if (!/^name:\s*\S/m.test(fm)) {
        failures.push(`${skill}: frontmatter 缺 name`);
    }
    if (!/^description:\s*(\S|\|)/m.test(fm)) {
        failures.push(`${skill}: frontmatter 缺 description`);
    }
    if (!body.slice(0, 240).includes("AUTO-GENERATED")) {
        failures.push(`${skill}: SKILL.md 没有 AUTO-GENERATED 标记,可能是手改产物`);
    }
    if (body.length < 200) {
        // 注:数的是字符(UTF-16 码元)不是字节。中文一个字算一个,按字节算下限会松三倍。
        failures.push(`${skill}: 正文只有 ${body.length} 字符,太薄了(下限 200)`);
    }
    const leaks = content.match(/\{\{[A-Z_]+(?::[\w-]+)?\}\}/g);
    if (leaks) {
        failures.push(
            `${skill}: 有 ${leaks.length} 个占位符没被替换掉: ${leaks.slice(0, 3).join(", ")}` +
            `${leaks.length > 3 ? " …" : ""}`,
        );
    }

    return failures;
}

/**
 * 分段化 skill 的额外结构检查。
 *
 * 分段机制的失效方式跟普通 skill 不一样:骨架里的指针指向不存在的文件、分段被手改、
 * 正文漏回骨架——这些普通地板查不出来。
 */
export function checkCarvedSkill(root: string, skill: string): string[] {
    const failures: string[] = [];
    const skillDir = join(root, "skills", skill);
    const secDir = join(skillDir, "sections");

    let skeleton: string;
    try {
        skeleton = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    } catch (err) {
        return [`${skill}: 读不到骨架: ${(err as Error).message}`];
    }

    if (!existsSync(secDir)) {
        return [`${skill}: 登记为分段化但没有 sections/ 目录`];
    }

    const tmpls = readdirSync(secDir).filter((f) => f.endsWith(".md.tmpl"));
    if (tmpls.length === 0) {
        failures.push(`${skill}: sections/ 里没有 .md.tmpl`);
    }

    for (const t of tmpls) {
        const rendered = t.replace(/\.tmpl$/, "");
        const renderedPath = join(secDir, rendered);
        if (!existsSync(renderedPath)) {
            failures.push(`${skill}: ${t} 没有对应的渲染产物 ${rendered}`);
            continue;
        }
        if (!skeleton.includes(`sections/${rendered}`)) {
            failures.push(`${skill}: 骨架里没有指向 sections/${rendered} 的引用 —— 分段存在但没人会去读它`);
        }
    }

    return failures;
}
