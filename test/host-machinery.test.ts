/**
 * @fileoverview 宿主机器契约:配置表校验、frontmatter 变换、openai.yaml、
 * 路径改写、外宿主端到端构建(产物路由/跳过/安全提示/正式产物零污染)。
 * 端到端用子进程真跑 PARAX_HOST=codex 构建,断言 .agents/ 产物形状;
 * .agents/ 已 gitignore,写它不脏工作树。生成新鲜度的破坏性夹具统一放在
 * skill-check-freshness.test.ts 的临时仓库里,本文件不手改真实 .agents/。
 */
import {describe, test, expect} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "../hosts/index.ts";
import {validateAllConfigs, validateHostConfig} from "../scripts/host-config.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {
    externalSkillName,
    generatedSkillName,
    rewriteClaudeSkillInvocations,
    extractNameAndDescription,
    transformFrontmatter,
    extractHookSafetyProse,
    condenseOpenAIShortDescription,
    generateOpenAIYaml,
    applyPathRewrites,
} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

describe("宿主配置表", () => {
    test("全部登记配置过校验(字段合法 + name/hostSubdir/globalRoot 唯一)", () => {
        expect(validateAllConfigs(ALL_HOST_CONFIGS)).toEqual([]);
    });

    test("坏配置被校验器点名(name 大写、非法 linkingStrategy)", () => {
        const bad = {...getHostConfig("claude"), name: "Bad Name", install: {prefixable: true, linkingStrategy: "zip" as never}};
        const errors = validateHostConfig(bad);
        expect(errors.some((e) => e.includes("name"))).toBe(true);
        expect(errors.some((e) => e.includes("linkingStrategy"))).toBe(true);
    });

    test("未知宿主名报错并列出合法名;别名解析原样通过已知名", () => {
        expect(() => getHostConfig("clade")).toThrow(/Valid hosts: claude, codex/);
        expect(resolveHostArg("codex")).toBe("codex");
        expect(() => resolveHostArg("gpt")).toThrow(/Unknown host/);
    });

    test("原型链上的名字不算宿主名", () => {
        // 上一条用的是拼错的良性名字("clade"/"gpt"),永远碰不到原型链。
        // 宿主表是普通对象,`HOST_CONFIG_MAP["constructor"]` 会命中 Object.prototype:
        // 那道闸(它自己的注释写着"静默回退会把打错的宿主名悄悄构建成默认产物")
        // 直接被绕过,getHostConfig 返回一个**函数**,构建期死在下游校验器里,
        // 报的是 `value.split is not a function`,而不是"未知宿主"。
        // 项目里已有三处按 Object.hasOwn 设防(scripts/gen-skill-docs.ts:106、
        // scripts/question-registry.ts:73、bin/parax-question-preference.ts:110),
        // 这里用同一套,不另造写法。
        for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
            expect(() => getHostConfig(name), `getHostConfig("${name}") 没报未知宿主`)
                .toThrow(/Unknown host/);
            expect(() => resolveHostArg(name), `resolveHostArg("${name}") 把它当成了合法宿主名`)
                .toThrow(/Unknown host/);
        }
    });
});

describe("外宿主文档变换(纯函数)", () => {
    const FM = `---
name: demo
description: |
  Line one of the description.
  Line two with detail.
allowed-tools:
  - Bash
preamble-tier: 2
---
Body text here.
`;

    test("allowlist 只留 name+description;denylist 剥指定字段", () => {
        const codex = getHostConfig("codex");
        const out = transformFrontmatter(FM, codex);
        expect(out).toContain("name: demo");
        expect(out).toContain("Line one of the description.");
        expect(out).not.toContain("allowed-tools");
        expect(out).not.toContain("preamble-tier");
        expect(out).toContain("Body text here.");

        const denylist = {...getHostConfig("claude"), frontmatter: {mode: "denylist" as const, stripFields: ["preamble-tier"]}};
        const out2 = transformFrontmatter(FM, denylist);
        expect(out2).toContain("allowed-tools");
        expect(out2).not.toContain("preamble-tier");
    });

    test("description 超限按 error 行为抛错(codex 限 1024)", () => {
        const long = FM.replace("Line one of the description.", "x".repeat(1100));
        expect(() => transformFrontmatter(long, getHostConfig("codex"))).toThrow(/1024/);
    });

    test("hooks 声明提炼出安全提示;无 hooks 返回 null", () => {
        const careful = readFileSync(join(ROOT, "skills", "careful", "SKILL.md.tmpl"), "utf8");
        const prose = extractHookSafetyProse(careful);
        expect(prose).toContain("Safety Advisory");
        expect(prose).toContain("bash commands");
        expect(extractHookSafetyProse(FM)).toBeNull();
    });

    test("短描述压缩 ≤120 且词边界截断;openai.yaml 形状", () => {
        const short = condenseOpenAIShortDescription("word ".repeat(60));
        expect(short.length).toBeLessThanOrEqual(120);
        expect(short.endsWith("...")).toBe(true);
        const yaml = generateOpenAIYaml("parax-demo", "Does demo things.");
        expect(yaml).toContain('display_name: "parax-demo"');
        expect(yaml).toContain("allow_implicit_invocation: true");
    });

    test("externalSkillName 加前缀且不双加;路径改写按配置逐条替换", () => {
        expect(externalSkillName("plan")).toBe("parax-plan");
        expect(externalSkillName("parax-upgrade")).toBe("parax-upgrade");
        const codex = getHostConfig("codex");
        expect(generatedSkillName("plan", codex)).toBe("plan");
        expect(generatedSkillName("plan", getHostConfig("claude"))).toBe("parax-plan");
        const rewritten = applyPathRewrites("run ${PARAX_ROOT}/bin/x.ts now", codex);
        expect(rewritten).not.toContain("${PARAX_ROOT}/bin/x.ts");
        expect(rewritten).toContain("PARAX_ROOT:-$HOME/.codex/skills/parax");
    });

    test("Claude invocation rewriting namespaces skills without changing script paths", () => {
        const content = [
            "/parax-plan",
            "/parax-plan-review",
            "/parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n");
        expect(rewriteClaudeSkillInvocations(
            content,
            ["plan", "plan-review", "parax-upgrade"],
        )).toBe([
            "/parax:plan",
            "/parax:plan-review",
            "/parax:parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n"));
    });

    test("extractNameAndDescription 容忍多行 description 块", () => {
        const {name, description} = extractNameAndDescription(FM);
        expect(name).toBe("demo");
        expect(description).toContain("Line two with detail.");
    });

    test("原型链上的名字不是已注册占位符,构建期报错而不是静默替换", () => {
        for (const name of ["toString", "constructor", "hasOwnProperty"]) {
            expect(() => renderTemplate(`---\npreamble-tier: 1\n---\n{{${name}}}`, "demo", getHostConfig("claude")))
                .toThrow(new RegExp(`unknown placeholder \\{\\{${name}\\}\\}`));
        }
    });

    test("Claude 构建不受当前会话 PARAX_ROOT 污染", () => {
        const previous = process.env["PARAX_ROOT"];
        process.env["PARAX_ROOT"] = "/tmp/unrelated-runtime";
        try {
            const out = renderTemplate("---\npreamble-tier: 1\n---\n{{PREAMBLE}}", "demo", getHostConfig("claude"));
            expect(out).toContain("${PARAX_ROOT}/bin/");
            expect(out).not.toContain("/tmp/unrelated-runtime");
        } finally {
            if (previous === undefined) {
                delete process.env["PARAX_ROOT"];
            } else {
                process.env["PARAX_ROOT"] = previous;
            }
        }
    });
});

describe("外宿主端到端构建(真跑子进程)", () => {
    test("PARAX_HOST=codex:产物进 .agents、跳过不受支持的技能、正式产物零污染", () => {
        // 先记下 codex 构建之前 skills/ 的脏文件基线——本测试关心的是"codex 构建
        // 有没有 NEW 改动 skills/",而不是开发过程中 skills/ 本来就带的未提交 diff。
        const before = Bun.spawnSync(["git", "status", "--short", "skills/"], {cwd: ROOT, stdout: "pipe"}).stdout.toString().trim();

        const build = Bun.spawnSync(["bun", "scripts/gen-skill-docs.ts"], {
            cwd: ROOT,
            env: {...process.env, PARAX_HOST: "codex"},
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(build.exitCode).toBe(0);

        const planMd = join(ROOT, ".agents", "skills", "plan", "SKILL.md");
        expect(existsSync(planMd)).toBe(true);
        const content = readFileSync(planMd, "utf8");
        expect(content).toContain("AUTO-GENERATED");
        expect(content).not.toContain("${PARAX_ROOT}/");
        expect(content).toContain("${PARAX_ROOT:-$HOME/.codex/skills/parax}");
        expect(content).toContain("invoke /parax:plan");
        expect(content).not.toContain("preamble-tier");
        expect(existsSync(join(ROOT, ".agents", "skills", "plan", "agents", "openai.yaml"))).toBe(true);
        // 这些 Skill 会递归调用 Codex,或依赖 Codex 目前无法等价执行的确认和文件编辑钩子
        for (const skipped of ["codex", "careful", "freeze", "unfreeze"]) {
            expect(existsSync(join(ROOT, ".agents", "skills", skipped))).toBe(false);
        }
        expect(existsSync(join(ROOT, ".agents", "skills", "parax-plan"))).toBe(false);
        // 正式产物(skills/)不许被外宿主构建碰——codex 构建前后 skills/ 脏状态必须一字不变
        const after = Bun.spawnSync(["git", "status", "--short", "skills/"], {cwd: ROOT, stdout: "pipe"}).stdout.toString().trim();
        expect(after).toBe(before);
    });
});
