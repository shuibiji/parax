/**
 * @fileoverview 验证 BDD 规则、宿主生成接线和正式用例正文格式
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {buildExternalSkill, renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {checkCaseShape} from "./helpers/bdd-case-shape.ts";

const REPO = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(REPO, "skills/bdd/SKILL.md.tmpl");
const TEMPLATE = readFileSync(TEMPLATE_PATH, "utf8");
const DOCUMENTS = [
    {host: "claude", command: "/parax:plan-case-review", text: readFileSync(join(REPO, "skills/bdd/SKILL.md"), "utf8")},
    {host: "codex", command: "$parax-plan-case-review", text: buildExternalSkill(getHostConfig("codex"), "bdd", TEMPLATE_PATH, REPO).files[0]!.content},
];

/**
 * 提取 BDD 正文格式一节
 * @param text 完整 Skill 正文
 */
function bodyFormat(text: string): string {
    const heading = "\n## Case Body Format\n";
    const start = text.indexOf(heading);
    if (start < 0) {
        throw new Error("Case Body Format section is missing");
    }
    const body = text.slice(start + heading.length);
    const end = body.indexOf("\n## ");
    return (end < 0 ? body : body.slice(0, end)).replace(/\s+/g, " ");
}

describe("BDD shared wiring", () => {
    test("rewrites every Claude invocation in discovery metadata", () => {
        const text = DOCUMENTS[0]!.text;
        const header = Bun.YAML.parse(text.slice(4, text.indexOf("\n---\n", 4))) as Record<string, unknown>;
        const calls = String(header.when_to_use).match(/\/parax[-:][a-z-]+/g) ?? [];
        expect(calls).toContain("/parax:plan-case-review");
        expect(calls).toContain("/parax:bdd");
        expect(calls.filter((name) => name.startsWith("/parax-"))).toEqual([]);
    });

    test("uses one natural-expression placeholder and no preamble", () => {
        expect(TEMPLATE.match(/\{\{[^}]+\}\}/g)).toEqual(["{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}"]);
        expect(skillPreambleContractErrors(TEMPLATE, "bdd")).toEqual([]);
        const header = Bun.YAML.parse(TEMPLATE.slice(4, TEMPLATE.indexOf("\n---\n", 4))) as Record<string, unknown>;
        expect(header.name).toBe("bdd");
        expect(header["allowed-tools"]).toEqual(["Read"]);
        expect(String(header.description)).toContain("plan-case-review");
        expect(String(header.when_to_use)).toContain("/parax-plan-case-review");
        expect(TEMPLATE).not.toContain("/parax:");
        for (const {host, text} of DOCUMENTS) {
            const natural = renderTemplate("{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}", "bdd", getHostConfig(host));
            expect(text).toContain(natural);
            expect(text.split("## Make AI Speak Like a Human")).toHaveLength(2);
            expect(text.indexOf("## Make AI Speak Like a Human")).toBeLessThan(text.indexOf("## Use of these rules"));
            expect(text).not.toContain("{{");
        }
    });
});

for (const {host, command, text} of DOCUMENTS) {
    describe(`${host} BDD rules`, () => {
        const prose = text.replace(/\s+/g, " ");

        test("direct opening explains the reference and recommends case review before stopping", () => {
            expect(prose).toContain("If the user opens");
            expect(prose).toContain("directly, explain that these are the rules used by");
            expect(prose).toContain(`recommend \`${command}\`, then stop`);
            expect(prose).toContain("Reply only with that explanation and recommendation");
        });

        test("keeps preparation and review consumption separate from case publication", () => {
            expect(prose).toContain("reads this entire document before preparing scenarios");
            expect(prose).toContain("continues applying these rules during the complete behavior review");
            expect(prose).toContain("Plan selection, requirement decisions, complete coverage, CASE storage, image associations, readback, review records, and publication belong to Plan Case Review");
            expect(prose).not.toContain("## PARAX CASE REPORT");
            expect(prose).not.toContain("embedded CASE");
        });

        test("preserves both abstraction levels and their interaction exceptions", () => {
            expect(prose).toContain("Contract / function level");
            expect(prose).toContain("Steps name the function and its inputs/outputs directly");
            expect(prose).toContain("Feature / acceptance level");
            expect(prose).toContain("unless the interaction path or technical boundary is the required behavior");
            expect(prose).toContain("unless the interaction path is the behavior under test");
            expect(prose).toContain("unless the behavior is inherently at that layer");
        });

        test("splits multiple behaviors rather than every title containing a conjunction", () => {
            expect(prose).toContain("Split a title when it joins multiple behaviors");
            expect(prose).toContain("no scenario depends on another's leftover state");
            expect(prose).not.toContain('Title contains "and"');
        });

        test("keeps delivery constraints in the Plan rather than inventing behavior scenarios", () => {
            for (const term of ["changed-file lists", "file boundaries", "commit shape", "review/release workflow", "build/lint/typecheck"]) {
                expect(prose).toContain(term);
            }
            expect(prose).toContain("Keep them in the plan for code review");
        });

        test("preserves step intent, language, data, activation, and vocabulary rules", () => {
            for (const term of [
                "Single-line, behavior-focused title", "Declarative over imperative", "Minimal but sufficient",
                "Given/When/Then = Arrange/Act/Assert", "Then is a verifiable terminal state",
                "Third person, present tense", "Use `And` to continue a phase", "`But` sparingly",
                "Double quotes for string parameters", "doc string", "No hedging words",
                "config.key=value", "Always active", "One stable vocabulary", "kebab-case headers",
                "< 10 steps", "one screen",
            ]) {
                expect(prose, term).toContain(term);
            }
        });

        test("separates alternative branches from useful input variations", () => {
            expect(prose).toContain("Different branches need separate scenarios");
            expect(prose).toContain("same-behavior input variations follow the Outline rules below");
            expect(prose).toContain("ONLY when the **same behavior** needs multiple input variations");
            expect(prose).toContain("If inputs do not change the behavior, use a plain scenario");
        });

        test("keeps deliberately invalid data valid in both rules and checklist", () => {
            expect(prose).toContain("unless the scenario is specifically about generic, invalid, or nonsensical input");
            expect(prose).toContain("except when those values are the actual input under test");
            expect(prose).toContain("deliberately generic or invalid values only when they are the tested input");
        });

        test("asserts agreed error returns or exceptions without inventing details", () => {
            expect(prose).toContain("check the agreed error return value or structure");
            expect(prose).toContain("If the contract throws, check the agreed exception type and message");
            expect(prose).toContain("Do not invent unspecified error details");
            expect(prose).toContain("assert the user-visible error, rejection, or other observable result");
            expect(prose).toContain("agreed error return or exception details");
        });

        test("returns undecided behavior to case review and does not claim implementation", () => {
            expect(prose).toContain("report the missing decision to Plan Case Review");
            expect(prose).toContain("Do not guess a `Then`");
            expect(prose).toContain("Express already-confirmed requirements without reopening their decisions");
            expect(prose).toContain("do not prove implementation or passing tests");
        });

        test("retains the writing-rule attribution without obsolete storage narrative", () => {
            expect(prose).toContain("Automation Panda");
            expect(prose).toContain("Gherkin Guidelines");
            expect(prose).toContain("MIT");
            expect(prose).not.toContain("Reconciled to this project");
        });
    });

    describe(`${host} BDD body format`, () => {
        const body = bodyFormat(text);

        test("requires contiguous flat scenarios with one ordered Given When Then sequence", () => {
            expect(body).toContain("FLAT sequence of `### S<n>: <title>` scenario blocks");
            expect(body).toContain("numbered contiguously from `S1`");
            expect(body).toContain("exactly one `Given`, one `When`, and one `Then` in strict order");
            expect(body).toContain("no content before the first scenario");
            expect(body).toContain("no `##` grouping or review-record subsection");
        });

        test("preserves user language and keeps examples inside their scenario", () => {
            expect(body).toContain("Keep the fixed scenario identifiers and Given/When/Then keywords in English");
            expect(body).toContain("Write scenario titles and semantic steps in the user's language");
            expect(body).toContain("preserving user-provided text unless translation or rewriting was requested");
            expect(body).toContain("And, But, data tables, doc strings, and same-behavior Examples remain within their scenario");
            expect(body).toContain("Markdown fences and doc strings do not count as real scenarios or coverage");
            expect(body).toContain("not a permanent identity across runs");
        });

        test("leaves validation and complete coverage with Plan Case Review", () => {
            expect(body).toContain("Plan Case Review checks structure with");
            const runtime = host === "codex" ? "${PARAX_ROOT:-$HOME/.codex/parax}" : "${PARAX_ROOT}";
            expect(body).toContain(`bun "${runtime}/bin/parax-case-validate.ts" <plan-or-case-body.md>`);
            expect(body).toContain("Semantic quality remains LLM-judged");
            for (const category of ["happy-path", "boundary", "failure", "invalid-input"]) {
                expect(body).toContain(category);
            }
            expect(body).toContain("not mandatory group headings");
        });

        test.each(["runtime", "runtime with spaces"])("executes validation from %s", (directory) => {
            const fixture = mkdtempSync(join(tmpdir(), "parax-bdd-command-"));
            try {
                const runtime = join(fixture, directory);
                symlinkSync(REPO, runtime, "dir");
                const caseFile = join(fixture, "case-body.md");
                writeFileSync(caseFile, "### S1: Returns the saved value\nGiven a saved value exists\nWhen the value is requested\nThen the saved value is returned\n");
                const env: NodeJS.ProcessEnv = {
                    ...process.env,
                    PARAX_ROOT: runtime,
                    PARAX_STATE_ROOT: join(fixture, "state"),
                    CASE_FILE: caseFile,
                };
                for (const key of ["HOME", "TMPDIR", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) {
                    const path = join(fixture, key.toLowerCase());
                    mkdirSync(path);
                    env[key] = path;
                }
                const instruction = body.match(/`(bun [^`]*parax-case-validate\.ts"? <plan-or-case-body\.md>)`/)?.[1];
                expect(instruction).toBeDefined();
                const result = spawnSync("bash", ["-c", instruction!.replace("<plan-or-case-body.md>", '"$CASE_FILE"')], {
                    cwd: fixture,
                    env,
                    encoding: "utf8",
                    timeout: 10_000,
                });
                expect(result.status, result.stderr).toBe(0);
                expect(result.stdout.trim()).toBe("VALID_CASE");
            } finally {
                rmSync(fixture, {recursive: true, force: true});
            }
        });
    });
}

describe("production case-shape validator", () => {
    const ok = [
        "### S1: 正常\nGiven a user\nWhen they click\nThen it works\n",
        "### S1: 一个\nGiven a\nWhen b\nThen c\n\n### S2: 两个\nGiven d\nWhen e\nThen f\n",
        "### S1: x\n**Given** a\n**When** b\n**Then** c\n",
    ];
    for (const [i, body] of ok.entries()) {
        test(`accepts valid form ${i + 1}`, () => {
            expect(checkCaseShape(body)).toEqual([]);
        });
    }

    test("accepts CRLF scenarios with fenced examples", () => {
        const body = ["### S1: Render a sample", "Given this sample", "```gherkin", "### S9: Example", "Then example", "```", "When it renders", "Then the heading remains"].join("\r\n");
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("accepts a first scenario after a UTF-8 BOM", () => {
        expect(checkCaseShape("\u{FEFF}" + ok[0])).toEqual([]);
    });

    test("rejects noncanonical identities, gaps, and repeated phases", () => {
        const invalid = [
            "### 用户登录失败\nGiven a\nWhen b\nThen c\n",
            "### S1: x\nGiven a\nWhen b\nThen c\n\n### S3: y\nGiven d\nWhen e\nThen f\n",
            "### S1: x\nGiven a\nGiven b\nWhen c\nThen d\n",
            "### S1: x\nGiven a\nWhen b\nWhen c\nThen d\n",
            "### S1: x\nGiven a\nWhen b\nThen c\nThen d\n",
        ];
        for (const body of invalid) {
            expect(checkCaseShape(body), body).not.toEqual([]);
        }
    });

    test("rejects split Given When Then keywords across incomplete scenarios", () => {
        const body = "### S1: Only Given\nGiven a user\n\n### S2: Only When\nWhen they click\n\n### S3: Only Then\nThen it works\n";
        const problems = checkCaseShape(body);
        expect(problems).toHaveLength(3);
        expect(problems.every((problem) => problem.problem.startsWith("Missing"))).toBe(true);
    });

    test("rejects second-level grouping before the scenarios", () => {
        const body = "## Group A\n### S1: x\nGiven a\nWhen b\nThen c\n";
        expect(checkCaseShape(body).some((problem) => problem.problem.includes("Unexpected `##` group"))).toBe(true);
    });

    test("rejects out-of-order stages within a block", () => {
        const problems = checkCaseShape("### S1: x\nThen c\nGiven a\nWhen b\n");
        expect(problems.some((problem) => problem.problem.includes("out of order"))).toBe(true);
    });

    test("rejects files without scenario blocks", () => {
        expect(checkCaseShape("# Title\n\nSome prose.\n").some((problem) => problem.problem.includes("No `### S<n>:` scenario blocks found")))
            .toBe(true);
    });

    test("ignores headings inside Markdown fences", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n```markdown\n## Group\n### S9: Example\n```\n";
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("ignores headings inside Gherkin doc strings", () => {
        const body = '### S1: Render an email\nGiven a template:\n"""\n### Heading in the payload\nDear user,\n"""\nWhen it renders\nThen the heading survives\n';
        expect(checkCaseShape(body)).toEqual([]);
    });

    test("ignores example steps inside inert regions", () => {
        for (const [open, close] of [["```gherkin", "```"], ['"""', '"""']]) {
            const body = `### S1: Example only\n${open}\nGiven a\nWhen b\nThen c\n${close}\n`;
            expect(checkCaseShape(body).some((problem) => problem.problem.startsWith("Missing"))).toBe(true);
        }
    });

    test("does not count keyword names in prose as scenario steps", () => {
        const body = "### S1: Read a note\nGiven a note\nWhen it opens\nGiven/When/Then are step names\nThen/Else are example labels\n";
        expect(checkCaseShape(body)).toEqual([{block: "### S1: Read a note", problem: "Missing Then"}]);
    });

    test("rejects a Given stage after When", () => {
        const body = "### S1: x\nGiven a\nWhen b\nGiven c\nThen d\n";
        expect(checkCaseShape(body).some((problem) => problem.problem.includes("out of order"))).toBe(true);
    });

    test("rejects an Independent Review Evidence subsection between scenarios", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- a\n\n### S2: y\nGiven d\nWhen e\nThen f\n";
        expect(checkCaseShape(body).some((problem) => problem.problem.includes("Unexpected `##` group"))).toBe(true);
    });

    test("rejects a trailing Independent Review Evidence subsection", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- b\n";
        expect(checkCaseShape(body).some((problem) => problem.problem.includes("Unexpected `##` group"))).toBe(true);
    });

    test.each(["##", "####"])("does not let a %s review record complete an incomplete scenario", (level) => {
        const body = `### S1: Only Given and When\nGiven a\nWhen b\n\n${level} Independent Review Evidence\n\nThen this is a review note\n`;
        const problems = checkCaseShape(body);
        expect(problems.some((problem) => problem.block === null)).toBe(true);
        expect(problems.some((problem) => problem.problem === "Missing Then")).toBe(true);
    });

    test("rejects a top-level appendix and excludes its steps from the scenario", () => {
        const body = "### S1: Read the note\nGiven a note\nWhen it opens\n# Appendix\nThen a sample is displayed\n";
        const problems = checkCaseShape(body);
        expect(problems.some((problem) => problem.block === null)).toBe(true);
        expect(problems.some((problem) => problem.problem === "Missing Then")).toBe(true);
    });

    test("rejects an extra second-level section after the scenarios", () => {
        const body = "### S1: x\nGiven a\nWhen b\nThen c\n\n## Independent Review Evidence\n\n- a\n\n## Notes\n\n- b\n";
        expect(checkCaseShape(body).some((problem) => problem.problem.includes("Unexpected `##` group"))).toBe(true);
    });
});
