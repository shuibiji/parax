/**
 * @fileoverview 占位符消费者矩阵：从模板事实自动推导，不维护“有 N 个消费者”清单。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers/index.ts";

const ROOT = join(import.meta.dir, "..");
const TOKEN = /\{\{(\w+)(?::([\w-]+))?\}\}/g;

interface Use {
    skill: string;
    file: string;
    arg?: string;
}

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

const matrix = uses();

/** 只认自有属性。`"toString" in RESOLVERS` 为真，会把原型链名字当成已注册 resolver。 */
const isRegistered = (name: string): boolean => Object.prototype.hasOwnProperty.call(RESOLVERS, name);

describe("resolver 注册表和模板双向对账", () => {
    test("每个模板 token 都有生产 resolver", () => {
        const unknown = [...matrix.keys()].filter((name) => !isRegistered(name));
        expect(unknown).toEqual([]);
    });

    test("原型链上的名字不算已注册", () => {
        for (const name of ["toString", "constructor", "hasOwnProperty", "valueOf"]) {
            expect(isRegistered(name), `${name} 被当成了已注册 resolver`).toBe(false);
        }
    });

    test("每个生产 resolver 都有真实模板消费者", () => {
        const unused = Object.keys(RESOLVERS).filter((name) => !matrix.has(name));
        expect(unused).toEqual([]);
    });

    test("PREAMBLE 消费者从模板推导，声明和 token 成对", () => {
        const consumers = new Set((matrix.get("PREAMBLE") ?? []).map((use) => use.skill));
        const declared = new Set<string>();
        for (const rel of new Bun.Glob("skills/*/SKILL.md.tmpl").scanSync({cwd: ROOT})) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            if (/^preamble-tier:\s*\d+/m.test(text)) { declared.add(rel.split("/")[1]!); }
        }
        expect([...consumers].sort()).toEqual([...declared].sort());
        expect(consumers.size).toBeGreaterThan(0);
    });

    test("带参数 token 都提供参数，其他 resolver 不接受参数", () => {
        const requiringArg = new Set([
            "AUTOPLAN_VOICE_RULES",
            "DESIGN_RUNTIME",
            "DESIGN_SYSTEM_POLICY",
            "PLAN_DESIGN_REVIEW",
            "PLAN_SELECTION_POLICY",
            "QA_METHODOLOGY",
            "SECTION",
            "SECTION_INDEX",
            "SHIP_SUBAGENT_PROTOCOL",
            "TASKS_SECTION_EMIT",
            "TODOS_POLICY",
        ]);
        for (const [name, entries] of matrix) {
            for (const use of entries) {
                if (requiringArg.has(name)) {
                    expect(use.arg, `${use.file}: ${name} 缺参数`).toBeTruthy();
                } else {
                    expect(use.arg, `${use.file}: ${name} 不接受参数`).toBeUndefined();
                }
            }
        }
    });
});

describe("共享 resolver 有真实多消费者", () => {
    for (const name of [
        "PREAMBLE",
        "BASE_BRANCH_DETECT",
        "PRIOR_LEARNINGS",
        "CODEGRAPH_PROBE",
        "COUNTER_EVIDENCE",
        "CAPTURE_LEARNINGS",
        "TEST_FAILURE_TRIAGE",
    ]) {
        test(`${name} 至少接到两个 skill`, () => {
            const consumers = new Set((matrix.get(name) ?? []).map((use) => use.skill));
            expect(consumers.size).toBeGreaterThan(1);
        });
    }
});
