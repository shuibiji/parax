/**
 * @fileoverview 验证模板占位符与动态构建函数的双向消费关系
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 模板占位符格式
const TOKEN = /\{\{(\w+)(?::([\w-]+))?\}\}/g;

/**
 * 模板中的占位符消费位置
 */
interface Use {
    skill: string;
    file: string;
    arg?: string;
}

/**
 * 扫描全部模板中的占位符消费位置
 * @returns 按占位符分组的消费位置
 */
function uses(): Map<string, Use[]> {
    const found = new Map<string, Use[]>();
    const glob = new Bun.Glob("skills/**/*.md.tmpl");
    for (const rel of glob.scanSync({cwd: ROOT})) {
        const skill = rel.split("/")[1]!;
        const text = readFileSync(join(ROOT, rel), "utf8");
        for (const match of text.matchAll(TOKEN)) {
            const name = match[1]!;
            const list = found.get(name) ?? [];
            list.push({skill, file: rel, ...(match[2] ? {arg: match[2]} : {})});
            found.set(name, list);
        }
    }
    return found;
}

// 模板实际使用的占位符矩阵
const matrix = uses();

/**
 * 检查占位符是否为注册表自有属性
 * @param name 占位符名称
 * @returns 是否已注册
 */
const isRegistered = (name: string): boolean => Object.prototype.hasOwnProperty.call(RESOLVERS, name);

describe("resolver registry matches template consumers", () => {
    test("every template token has a production resolver", () => {
        const unknown = [...matrix.keys()].filter((name) => !isRegistered(name));
        expect(unknown).toEqual([]);
    });

    test("prototype names are not registered", () => {
        for (const name of ["toString", "constructor", "hasOwnProperty", "valueOf"]) {
            expect(isRegistered(name), `${name} was treated as a registered resolver`).toBe(false);
        }
    });

    test("every production resolver has a real template consumer", () => {
        const unused = Object.keys(RESOLVERS).filter((name) => !matrix.has(name));
        expect(unused).toEqual([]);
    });

    test("PREAMBLE consumers are derived from paired declarations and tokens", () => {
        const consumers = new Set((matrix.get("PREAMBLE") ?? []).map((use) => use.skill));
        const declared = new Set<string>();
        for (const rel of new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            if (/^preamble-tier:\s*\d+/m.test(text)) {
                declared.add(rel.split("/")[1]!);
            }
        }
        expect([...consumers].sort()).toEqual([...declared].sort());
        expect(consumers.size).toBeGreaterThan(0);
    });

    test("PLAN_SELECTION_POLICY reaches every intended Skill with the strict parser gate", () => {
        const expected = [
            "autoplan",
            "codex",
            "design-consultation",
            "design-html",
            "design-shotgun",
            "implement",
            "plan-case-review",
            "plan-design-review",
            "plan-eng-review",
            "plan-review",
            "qa",
            "qa-only",
            "review",
            "ship",
        ];
        const consumers = [...new Set(
            (matrix.get("PLAN_SELECTION_POLICY") ?? []).map((use) => use.skill),
        )].sort();
        expect(consumers).toEqual(expected);
        for (const {skill, file} of matrix.get("PLAN_SELECTION_POLICY")!) {
            const product = readFileSync(join(ROOT, file.slice(0, -".tmpl".length)), "utf8");
            expect(
                product,
                `${skill} omits the strict Plan snapshot`,
            ).toMatch(/parax-plan\.ts"\s*\\\s*read-published "\$PLAN_FILE"/);
            const normalized = product.replace(/\s+/g, " ");
            expect(normalized).toContain("Retain that complete object as `PLAN_SNAPSHOT`");
            expect(normalized).toContain("set `PLAN_FILE` from its exact `planPath`");
            expect(normalized).toContain(
                "Do not reopen the durable file, call a second node parser, rescan after selection",
            );
        }
    });

    test("production templates pass arguments according to their consumer contracts", () => {
        const tokensWithTemplateArgs = new Set([
            "AUTOPLAN_VOICE_RULES",
            "DESIGN_RUNTIME",
            "DESIGN_SYSTEM_POLICY",
            "PLAN_SELECTION_POLICY",
            "PHASE_TASKS_PUBLISH",
            "QA_METHODOLOGY",
            "SECTION",
            "SECTION_INDEX",
            "SHIP_SUBAGENT_PROTOCOL",
            "TASKS_SECTION_EMIT",
            "TODOS_POLICY",
        ]);
        for (const [name, entries] of matrix) {
            for (const use of entries) {
                if (tokensWithTemplateArgs.has(name)) {
                    expect(use.arg, `${use.file}: expected an argument for ${name} in this template`).toBeTruthy();
                } else {
                    expect(use.arg, `${use.file}: expected ${name} without an argument in this template`).toBeUndefined();
                }
            }
        }
    });
});

describe("shared resolvers have multiple real consumers", () => {
    for (const name of [
        "PREAMBLE",
        "BASE_BRANCH_DETECT",
        "PRIOR_LEARNINGS",
        "COUNTER_EVIDENCE",
        "CAPTURE_LEARNINGS",
        "TEST_FAILURE_TRIAGE",
    ]) {
        test(`${name} has at least two Skill consumers`, () => {
            const consumers = new Set((matrix.get(name) ?? []).map((use) => use.skill));
            expect(consumers.size).toBeGreaterThan(1);
        });
    }
});
