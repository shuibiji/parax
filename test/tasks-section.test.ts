/**
 * @fileoverview 验证规划任务暂存、发布和聚合规则
 */

import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

import {
    genPhaseTasksPublish,
    genTasksSectionAggregate,
    genTasksSectionEmit,
} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");
const phases = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"];

describe("TASKS_SECTION_EMIT generator", () => {
    const output = genTasksSectionEmit("plan-review");
    const publication = genPhaseTasksPublish("plan-review");

    test("states the same priority meaning for every planning phase", () => {
        expect(output.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO.");
    });

    test("stages closed semantic tasks and publishes the parsed durable node", () => {
        expect(output).toContain('"tasks": [');
        expect(output).toContain('"placeholder": null');
        expect(output.replace(/\s+/g, " ")).toContain("TypeScript writer assigns");
        expect(output).toContain("Use only the fields shown above.");
        expect(output).toMatch(/every new task[^.]*`checked: false`/i);
        expect(output).toContain('"surfacedBy": "plan-review — specific finding text"');
        expect(output).toContain('"effortHuman": "~2h"');
        expect(output).toContain('"effortCc": "~45min"');
        expect(output).toContain("Human effort: ~2h");
        expect(output).toContain("Claude Code effort: ~45min");
        expect(output).toContain('parax-plan.ts" replace-tasks');
        expect(output).not.toContain('parax-phase-tasks.ts" publish');
        expect(publication).toContain(
            "parax-phase-tasks.ts\" publish 'plan-review' \"$PLAN_FILE\" \"$PLAN_FILE\"",
        );
    });

    test("does not hand off an empty path when creating the task input fails", () => {
        const block = output.match(/```bash\n([\s\S]*?)```/)![1]!;
        const result = spawnSync("bash", ["-c", block], {
            env: {...process.env, PLAN_TEMP: "working plan.md", PARAX_STATE_ROOT: "/dev/null"}, encoding: "utf8",
        });
        expect(result.status).toBeGreaterThan(0);
        expect(result.stderr).not.toBe("");
        expect(result.stdout).toBe("");
    });

    test("creates distinct managed JSON inputs for successive calls", () => {
        const root = mkdtempSync(join(tmpdir(), "task inputs-"));
        try {
            const block = output.match(/```bash\n([\s\S]*?)```/)![1]!;
            const result = spawnSync("bash", ["-c", `${block}\n${block}`], {
                env: {...process.env, PARAX_STATE_ROOT: root}, encoding: "utf8",
            });
            expect(result.status, result.stderr).toBe(0);
            const paths = [...result.stdout.matchAll(/^IMPLEMENTATION_TASKS_INPUT=(.+)$/gm)].map(match => match[1]!);
            expect(paths).toHaveLength(2);
            expect(new Set(paths).size).toBe(2);
            for (const path of paths) {
                expect(dirname(path)).toBe(join(root, "tmp"));
                expect(path.endsWith(".json")).toBe(true);
                expect(readFileSync(path, "utf8")).toBe("");
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("hands the same printed path to the host editor and the next shell", () => {
        expect(output).toContain("host's file editor");
        expect(output).toMatch(/new shell[^.]*printed path/i);
    });

    test("leaves batch publication to TypeScript", () => {
        expect(publication).toContain("one ordered batch in `parax_phase_tasks`");
        expect(publication).toContain("strictly reads the supplied complete Plan task source");
        expect(publication).toContain("Publication returns only the run ID; `read` returns `metadata.kind=phase-complete` and `task_count:0`.");
    });

    test("stages standalone design tasks through the shared Plan writer", () => {
        const design = genTasksSectionEmit("plan-design-review");
        expect(design).toContain('"surfacedBy": "plan-design-review — specific finding text"');
        expect(design).toContain("No new tasks from plan-design-review.");
        expect(design).toContain('parax-plan.ts" replace-tasks \\\n  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT"');
        expect(design).toContain("stage exactly one fixed node");
        expect(design).not.toContain('parax-phase-tasks.ts" publish');
        expect(design.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review itself remains informational and does not become a Ship gate.");
    });

    test.each(["plan-design-review", "plan-case-review", "plan-eng-review"])("matches the %s delivery read to its publication and retained tasks", (phase) => {
        const text = genPhaseTasksPublish(phase).replace(/\s+/g, " ");
        expect(text).toContain(`publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`);
        expect(text).toContain('read "$PHASE_TASKS_RUN_ID"');
        expect(text).toMatch(/`path` \(run ID\) to the publish receipt/i);
        expect(text).toContain("`source_finding`");
        expect(text).toContain("evidence from the time of publication");
        expect(text).toContain("`readBack: true`");
        if (phase === "plan-case-review") {
            expect(text).toContain("commit comparison is pending");
            expect(text).toContain("only the handoff that requires it");
            expect(text).toContain("`publicationCommit`");
        } else {
            expect(text).toContain("Display the exact task run ID");
            expect(text).not.toContain("commit comparison is pending");
        }
    });

    test.each(["plan-design-review", "plan-case-review", "plan-eng-review"])("keeps the %s publication run ID when the delivery read fails", (phase) => {
        const block = genPhaseTasksPublish(phase).match(/```bash\n([\s\S]*?)```/)![1]!;
        const stub = `bun() {
  if [ "$2" = publish ]; then
    echo 'PHASE_TASKS_PUBLISHED=353f588b-d1ca-4276-b7c7-d890024355a0'
  else
    echo 'fixture read error' >&2
    return 7
  fi
}`;
        const result = spawnSync("bash", ["-c", `${stub}\n${block}`], {
            env: {...process.env, PLAN_FILE: "parax-plan://repo/dev--main-plan-20261001-120000.md", PARAX_ROOT: "/fixture"}, encoding: "utf8",
        });
        expect(result.status).toBe(7);
        expect(result.stderr).toContain("fixture read error");
        expect(result.stdout.trim()).toBe("PHASE_TASKS_PUBLISHED=353f588b-d1ca-4276-b7c7-d890024355a0");
    });

    test.each(phases)("publishes confirmed %s tasks and retains the receipt", (phase) => {
        const [before, after] = genPhaseTasksPublish(phase).split("```bash");
        expect(before).toContain(`The selected ${phase} tasks must match this phase's final decisions.`);
        expect(before!.replace(/\s+/g, " ")).toContain("Publish zero tasks only if this phase completed with none.");
        expect(after).toContain("PHASE_TASKS_PUBLISHED=<run_id>");
    });

    test("handles an empty Case phase and rejects unknown phases", () => {
        expect(genPhaseTasksPublish("plan-case-review")).toContain('read "$PHASE_TASKS_RUN_ID"');
        expect(genTasksSectionEmit("plan-case-review")).toContain("No new tasks from plan-case-review.");
        expect(() => genTasksSectionEmit()).toThrow();
        expect(() => genTasksSectionEmit("unknown-phase")).toThrow();
        expect(() => genPhaseTasksPublish()).toThrow();
        expect(() => genPhaseTasksPublish("unknown-phase")).toThrow();
    });

    test.each(phases)("publishes %s tasks only after the complete Plan", (phase) => {
        const path = join(ROOT, "skills", phase, "sections", "review-sections.md");
        const generated = readFileSync(path, "utf8");
        const staged = generated.indexOf('parax-plan.ts" replace-tasks');
        const plan = generated.indexOf('parax-plan.ts" publish-revision');
        const published = generated.indexOf(`parax-phase-tasks.ts" publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`);
        expect(staged).toBeGreaterThanOrEqual(0);
        expect(plan).toBeGreaterThan(staged);
        expect(published).toBeGreaterThan(plan);
        if (phase === "plan-review") {
            const template = readFileSync(`${path}.tmpl`, "utf8");
            const emit = template.indexOf("{{TASKS_SECTION_EMIT:plan-review}}");
            expect(emit).toBeGreaterThanOrEqual(0);
            expect(template.indexOf('publish-revision "$PLAN_FILE"')).toBeGreaterThan(emit);
            expect(generated).toContain('publish-revision "$PLAN_FILE"');
        } else {
            expect(generated.indexOf('parax-phase-tasks.ts" read "$PHASE_TASKS_RUN_ID"')).toBeGreaterThan(published);
        }
        if (phase === "plan-eng-review") {
            expect(generated.slice(plan, published)).toContain('publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?\nPLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?');
        }
        if (phase === "plan-design-review") {
            expect(generated).not.toContain("jq -nc");
        }
    });
});

describe("TASKS_SECTION_AGGREGATE generator", () => {
    const output = genTasksSectionAggregate();

    test("previews only the retained inputs without publishing phase artifacts", () => {
        expect(output).toContain("Run the following in one shell call:");
        expect(output).not.toContain("Bash call");
        expect(output).not.toMatch(/parax-phase-tasks\.ts" publish/);
        expect(output).toContain("implementationTasks");
        expect(output).toContain("read-revision");
    });

    test("retains the working Plan and phase inputs after preview failure", () => {
        expect(output.replace(/\s+/g, " ")).toContain("Keep all phase inputs and `PLAN_TEMP` on failure");
    });
});


describe("generated task commands", () => {
    const cases = [
        ...phases.map((phase) => ["emit", phase, genTasksSectionEmit(phase)] as const),
        ...phases.map((phase) => ["publish", phase, genPhaseTasksPublish(phase)] as const),
        ...["no", "yes"].map((ui) => ["aggregate", ui, genTasksSectionAggregate()] as const),
    ];

    test.each(["claude", "codex", "agy"] as const)("%s delivers all nine registered task fragments", (name) => {
        const host = getHostConfig(name);
        for (const skill of [...phases, "autoplan"]) {
            const path = name === "codex" ? codexSkillPath(skill) : join(ROOT, "skills", skill,
                skill === "autoplan" ? "SKILL.md" : "sections/review-sections.md");
            const product = name === "agy" ? agySkillText(skill) : readFileSync(path, "utf8");
            const tags = skill === "autoplan" ? ["TASKS_SECTION_AGGREGATE"] : [`TASKS_SECTION_EMIT:${skill}`, `PHASE_TASKS_PUBLISH:${skill}`];
            for (const tag of tags) {
                const rendered = renderTemplate(`{{${tag}}}`, skill, host);
                const fragment = name === "claude" ? rendered : applyPathRewrites(rendered, host);
                expect(product.split(fragment), `${skill}: ${tag}`).toHaveLength(2);
            }
        }
    });

    test.each(cases)("%s %s preserves arguments for ordinary and spaced installation paths", (kind, phase, output) => {
        const root = mkdtempSync(join(tmpdir(), "parax-task-command-"));
        try {
            const plan = "parax-plan://repo/dev--main-plan-20261001-120000.md";
            const staged = join(root, "staged plan.md");
            const input = join(root, "task input.json");
            const artifact = "353f588b-d1ca-4276-b7c7-d890024355a0";
            const calls = join(root, "calls.jsonl");
            const inputs = Object.fromEntries(phases.map((name) => [name, join(root, `${name} input.json`)]));
            const blocks = [...output.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
            expect(blocks.length).toBeGreaterThan(0);
            const recorder = `/**
 * @fileoverview 记录任务命令参数并返回模拟批次号
 */
import {appendFileSync} from "node:fs";
import {basename} from "node:path";
const args = process.argv.slice(2);
appendFileSync(process.env.MOCK_CALLS!, JSON.stringify({tool: basename(import.meta.path), args, input: await Bun.stdin.text()}) + "\\n");
if (args[0] === "publish") {
    console.log("PHASE_TASKS_PUBLISHED=" + process.env.MOCK_ARTIFACT);
} else if (args[0] === "read") {
    console.log(JSON.stringify({path: process.env.MOCK_ARTIFACT}));
}
`;
            for (const name of ["runtime", "runtime with spaces"]) {
                const runtime = join(root, name);
                mkdirSync(join(runtime, "bin"), {recursive: true});
                for (const tool of ["parax-plan.ts", "parax-phase-tasks.ts"]) {
                    writeFileSync(join(runtime, "bin", tool), recorder);
                }
                writeFileSync(calls, "");
                const options = {
                    cwd: root,
                    env: {
                        ...process.env, HOME: root, PARAX_ROOT: runtime, PARAX_STATE_ROOT: join(root, "state"),
                        PLAN_FILE: plan, PLAN_TEMP: staged, IMPLEMENTATION_TASKS_INPUT: input,
                        PLAN_REVIEW_TASKS_INPUT: inputs["plan-review"],
                        PLAN_CASE_REVIEW_TASKS_INPUT: inputs["plan-case-review"],
                        PLAN_ENG_REVIEW_TASKS_INPUT: inputs["plan-eng-review"],
                        DESIGN_REVIEW_TASKS_INPUT: phase === "yes" ? inputs["plan-design-review"] : undefined,
                        UI_SCOPE: phase, MOCK_CALLS: calls, MOCK_ARTIFACT: artifact,
                    },
                    input: "", encoding: "utf8" as const, timeout: 10000,
                };
                let script = blocks.join("\n");
                if (kind === "emit") {
                    const created = spawnSync("bash", ["-c", blocks[0]!], {
                        ...options, env: {...options.env, PLAN_TEMP: undefined},
                    });
                    expect(created.status, created.stderr).toBe(0);
                    const semanticInput = created.stdout.match(/^IMPLEMENTATION_TASKS_INPUT=(.+)$/m)?.[1];
                    expect(semanticInput).toBeDefined();
                    options.env.IMPLEMENTATION_TASKS_INPUT = semanticInput!;
                    script = blocks.slice(1).join("\n");
                }
                const result = spawnSync("bash", ["-c", script], options);
                expect(result.status, result.stderr).toBe(0);
                let expected: string[][];
                if (kind === "emit") {
                    expected = [["parax-plan.ts", "replace-tasks", staged, options.env.IMPLEMENTATION_TASKS_INPUT]];
                } else if (kind === "publish") {
                    expected = [["parax-phase-tasks.ts", "publish", phase, plan, plan]];
                    if (phase !== "plan-review") {
                        expected.push(["parax-phase-tasks.ts", "read", artifact]);
                    }
                } else {
                    const applicable = phases.filter(p => phase === "yes" || p !== "plan-design-review");
                    expected = [["parax-phase-tasks.ts", "aggregate-staged", plan, staged, ...applicable.flatMap(p => [p, inputs[p]!])]];
                }
                const actual = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
                expect(actual).toEqual(expected.map(([tool, ...args]) => ({tool, args, input: ""})));
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
