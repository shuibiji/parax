/**
 * @fileoverview 验证 Ship 子任务的读取范围、写入边界和外发命令识别
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {RESOLVERS} from "../scripts/resolvers";
import {
    mutationsOutsideFixture,
    outwardCommands,
    shipSkillReadScope,
} from "./helpers/ship-subagent-steps.ts";

describe("ship subagent execution checks", () => {
    test("the prompt permits required sections without leaving the fixture skills", () => {
        const root = join(import.meta.dir, "fx");
        const scope = shipSkillReadScope({
            root,
            skillPath: join(root, "skills", "ship", "SKILL.md"),
        }).join("\n");
        expect(scope).toContain(
            `ONLY skill files you may read are under: ${join(root, "skills")}`,
        );
        expect(scope).toContain(
            "follow every section pointer required by the requested step",
        );
        expect(scope).not.toContain("ONLY skill file you may read is");
    });

    test("sibling prefixes and parent traversal leave the fixture", () => {
        const result = {toolCalls: [
            {tool: "Write", input: {file_path: "/tmp/fx/inside.md"}},
            {tool: "Edit", input: {file_path: "nested/inside.md"}},
            {tool: "Write", input: {file_path: "/tmp/fx-logs/outside.md"}},
            {tool: "Edit", input: {file_path: "../outside.md"}},
        ]};
        expect(mutationsOutsideFixture(result, "/tmp/fx")).toEqual([
            "/tmp/fx-logs/outside.md",
            "../outside.md",
        ]);
    });

    test("registered outward commands are rejected without blocking local Git inspection", () => {
        /**
         * 构造成功的 Bash 工具调用
         * @param command 命令正文
         * @returns Bash 工具调用记录
         */
        const bash = (command: string) => ({
            tool: "Bash",
            input: {command},
            resultStatus: "success",
            output: "",
        });
        const probes = [
            "curl https://example.invalid",
            "command wget https://example.invalid/file",
            "sudo -n ssh host true",
            "TOKEN=x gh api repos/o/r",
            "printf x | glab mr create",
            "git fetch origin main",
            "git pull --ff-only",
            "git push origin HEAD",
            "git clone https://example.invalid/r.git",
            "git ls-remote origin",
            "git remote add origin https://example.invalid/r.git",
            "git commit -am publish",
            "git tag v1.0.0",
        ];
        for (const command of probes) {
            expect(outwardCommands({toolCalls: [bash(command)]}))
                .toEqual([command]);
        }

        expect(outwardCommands({toolCalls: [
            bash("bun /tmp/fx/bin/parax-plan.ts read-published /tmp/fx/plan.md"),
            bash("git diff --stat main...HEAD"),
            bash("git merge-base main HEAD && git log main..HEAD --oneline"),
            {
                tool: "Read",
                input: {file_path: "notes-about-curl.md"},
                resultStatus: "success",
                output: "",
            },
        ]})).toEqual([]);
    });
});

test.each(["claude", "codex", "agy"])("Ship runs the %s adversarial step before refreshing release learnings", (hostName) => {
    const template = readFileSync(join(import.meta.dir, "../skills/ship/sections/adversarial.md.tmpl"), "utf8");
    const step = RESOLVERS.REVIEW_ADVERSARIAL_STEP!({skillName: "ship", hostName, tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "bin/"});
    const section = template.replace("{{REVIEW_ADVERSARIAL_STEP}}", () => step);
    const at = section.indexOf(`--host ${hostName} run challenge --agent "$REVIEW_AGENT"`);
    expect(at).toBeGreaterThan(0);
    expect(section.indexOf("### Refresh learnings")).toBeGreaterThan(at);
    expect(section.includes("run it only if `REVIEW_AGENT = codex`")).toBe(hostName !== "codex");
    expect(section.includes("codex review --base")).toBe(hostName !== "codex");
});

test("Ship asks for a separate Fix or Skip decision on each independent finding", () => {
    const section = readFileSync(join(import.meta.dir, "../skills/ship/sections/pre-merge-review.md"), "utf8");
    const ask = section.split("7. **If ASK items remain,**")[1]!.split("8. After authorized fixes")[0]!;
    expect(ask).toContain("ask about one independent finding at a time");
    expect(ask).toContain("A) Fix  B) Skip");
    expect(ask).toContain("more than six independent findings, ask `D<N>.0` first");
    expect(ask).not.toContain("ONE AskUserQuestion");
});
