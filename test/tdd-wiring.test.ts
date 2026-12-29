/**
 * @fileoverview 验证 TDD 的宿主入口、规则引用和测试材料接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills/tdd/SKILL.md.tmpl");
const template = readFileSync(TEMPLATE_PATH, "utf8");
const codex = buildExternalSkill(getHostConfig("codex"), "tdd", TEMPLATE_PATH, ROOT);
const claudeBody = readFileSync(join(ROOT, "skills/tdd/SKILL.md"), "utf8");
const codexBody = codex.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
const keys = ["PARAX_AGY_INSTALL_RUNTIME_ROOT", "PARAX_AGY_INSTALL_SKILLS_ROOT"];
const original = {...process.env};
let agyBody: string;
try {
    for (const key of keys) {
        delete process.env[key];
    }
    const agy = buildExternalSkill(getHostConfig("agy"), "tdd", TEMPLATE_PATH, ROOT);
    agyBody = agy.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
} finally {
    for (const key of keys) {
        if (original[key] !== undefined) {
            process.env[key] = original[key];
        }
    }
}
const outputs = [
    {
        host: "claude",
        body: claudeBody,
        name: "tdd",
        entry: "/parax:tdd",
        invocation: "/parax:implement",
        guidance: "${PARAX_ROOT}/skills/tdd/writing-good-tests.md",
        projectInstructions: "CLAUDE.md",
    },
    {
        host: "codex",
        body: codexBody,
        name: "parax-tdd",
        entry: "$parax-tdd",
        invocation: "$parax-implement",
        guidance: "${PARAX_ROOT:-$HOME/.parax/runtimes/codex}/skills/tdd/writing-good-tests.md",
        projectInstructions: "AGENTS.md",
    },
    {
        host: "agy",
        body: agyBody,
        name: "parax-tdd",
        entry: "/parax-tdd",
        invocation: "/parax-implement",
        guidance: "${PARAX_ROOT:-$HOME/.parax/runtimes/agy}/skills/tdd/writing-good-tests.md",
        projectInstructions: "AGENTS.md",
    },
];

describe("TDD generated wiring", () => {
    test("uses no placeholders and declares only Read in the template and Claude output", () => {
        expect(template).not.toContain("{{");
        for (const document of [template, claudeBody]) {
            const metadata = Bun.YAML.parse(document.split(/^---$/m)[1]!) as Record<string, unknown>;
            expect(metadata["allowed-tools"]).toEqual(["Read"]);
        }
    });

    for (const output of outputs) {
        test(`${output.host} rewrites the entry and implementation recommendation`, () => {
            const metadata = Bun.YAML.parse(output.body.split(/^---$/m)[1]!) as Record<string, unknown>;
            expect(metadata.name).toBe(output.name);
            const entry = output.body.split("## Entry and Ownership")[1]!.split("\n## ")[0]!;
            expect(entry).toContain(`\`${output.entry}\``);
            expect(entry).toContain(`\`${output.invocation}\``);
            const entries = output.body.match(/(?:\/parax[-:]|\$parax-)tdd\b/g);
            expect(entries).toContain(output.entry);
            expect(entries!.every((entry) => entry === output.entry)).toBe(true);
            const calls = output.body.match(/(?:\/parax[-:]|\$parax-)implement\b/g);
            expect(calls).not.toBeNull();
            expect(calls!.every((call) => call === output.invocation)).toBe(true);
            expect(output.body).not.toContain("{{");
        });

        test(`${output.host} links test guidance through the runtime assets`, () => {
            expect(output.body).toContain(`\`${output.guidance}\``);
            expect(output.body).toContain(`\`${output.projectInstructions}\``);
        });
    }

    test("external hosts use their own instruction paths and Codex metadata invokes TDD", () => {
        for (const body of [codexBody, agyBody]) {
            expect(body).not.toContain("CLAUDE.md");
            expect(body).not.toContain("${PARAX_ROOT}/skills/tdd/");
        }
        const metadata = codex.files.find((file) => file.rel.endsWith("/agents/openai.yaml"));
        expect(metadata?.content).toContain("Use $parax-tdd for this task.");
    });

    test("the shared test guidance is nonempty", () => {
        expect(readFileSync(join(ROOT, "skills/tdd/writing-good-tests.md"), "utf8").trim()).not.toBe("");
    });
});
