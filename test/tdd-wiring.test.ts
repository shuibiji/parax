/**
 * @fileoverview 验证 TDD 的宿主入口、规则引用和测试材料接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills/tdd/SKILL.md.tmpl");
const template = readFileSync(TEMPLATE_PATH, "utf8");
const codex = buildExternalSkill(getHostConfig("codex"), "tdd", TEMPLATE_PATH, ROOT);
const claudeBody = readFileSync(join(ROOT, "skills/tdd/SKILL.md"), "utf8");
const codexBody = codex.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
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
            expect(output.body).toContain(`name: ${output.name}\n`);
            const entries = output.body.split(/^---$/m).slice(2).join("\n").match(/(?:\/parax[-:]|\$parax-)tdd\b/g);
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
            expect(getHostConfig(output.host).runtimeRoot.globalSymlinks).toContain("skills");
            expect(readFileSync(join(ROOT, "skills/tdd/writing-good-tests.md"), "utf8").trim().length)
                .toBeGreaterThan(0);
        });
    }

    test("Codex uses its own instruction paths and invokes the generated TDD skill", () => {
        expect(codexBody).not.toContain("CLAUDE.md");
        expect(codexBody).not.toContain("${PARAX_ROOT}/skills/tdd/");
        const metadata = codex.files.find((file) => file.rel.endsWith("/agents/openai.yaml"));
        expect(metadata?.content).toContain("Use $parax-tdd for this task.");
    });

    test("the real consumer fixture includes the referenced quality material", () => {
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "tdd"});
        try {
            expect(readFileSync(join(fx.root, "skills/tdd/writing-good-tests.md"), "utf8"))
                .toBe(readFileSync(join(ROOT, "skills/tdd/writing-good-tests.md"), "utf8"));
        } finally {
            fx.cleanup();
        }
    });
});
