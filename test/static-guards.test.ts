/**
 * @fileoverview 静态守卫:除统一适配器 parax-codex.ts 外,任何模板/构建占位符/源码
 * 不得直接调 codex 命令行。裸调会绕过探活、解析、认证加固。扫模板源 + bin/lib/scripts
 * + hosts 的全部 .ts。
 */
import {describe, test, expect} from "bun:test";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {readRepo, rawCodexExecOffenders} from "./helpers/skill-invariants";

const ROOT = join(import.meta.dir, "..");
const facts = readRepo(ROOT);

describe("codex 调用收口", () => {
    test("只有适配器可直接调 codex,其余一律裸调即违规", () => {
        const files: {path: string; content: string}[] = facts.tmplEntries.map(
            (e) => ({path: `skills/${e.skill}/SKILL.md.tmpl`, content: e.content}),
        );
        files.push(...facts.tsFiles);
        for (const f of readdirSync(join(ROOT, "hosts"), {recursive: true}) as string[]) {
            if (f.endsWith(".ts")) {
                files.push({path: `hosts/${f}`, content: readFileSync(join(ROOT, "hosts", f), "utf8")});
            }
        }
        // 校验脚本自身要引用被禁的模式名才能检查它,不是真的调用方,从扫描面剔除。
        const scanned = files.filter((f) => !f.path.endsWith("scripts/skill-check.ts"));
        expect(rawCodexExecOffenders(scanned)).toEqual([]);
    });
});
