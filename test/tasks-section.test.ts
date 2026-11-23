/**
 * @fileoverview 验证规划任务暂存、发布和聚合规则
 */

import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

import {
    genPhaseTasksPublish,
    genTasksSectionAggregate,
    genTasksSectionEmit,
} from "../scripts/resolvers/gen-tasks-section.ts";

const ROOT = join(import.meta.dir, "..");

describe("TASKS_SECTION_EMIT generator", () => {
    const output = genTasksSectionEmit("plan-review");
    const publication = genPhaseTasksPublish("plan-review");

    test("states the same priority meaning for every planning phase", () => {
        expect(output.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO.");
    });

    test("stages closed semantic tasks and publishes the parsed durable node", () => {
        expect(output).toContain('"tasks": [');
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
        expect(result.status).not.toBe(0);
        expect(result.stderr).not.toBe("");
        expect(result.stdout).toBe("");
    });

    test("hands the same printed path to the host editor and the next shell", () => {
        expect(output).toContain("host's file editor");
        expect(output).toMatch(/new shell[^.]*printed path/i);
    });

    test("leaves JSONL publication to TypeScript", () => {
        expect(publication).toContain("tasks-plan-review-{YYYYMMDD}-{HHMMSS}.jsonl");
        expect(publication).toContain("strictly reads the supplied complete Plan task source");
        for (const forbidden of ["jq -nc", "TASKS_FILE=", "TASK_COUNT=", 'mv -- "$TASKS_TMP"', '>> "$TASKS_TMP"']) {
            expect(`${output}\n${publication}`, forbidden).not.toContain(forbidden);
        }
    });

    test("stages standalone design tasks through the shared Plan writer", () => {
        const design = genTasksSectionEmit("plan-design-review");
        expect(design).toContain('"surfacedBy": "plan-design-review — specific finding text"');
        expect(design).toContain('"effortHuman": "~2h"');
        expect(design).toContain('"effortCc": "~45min"');
        expect(design).toContain("Human effort: ~2h");
        expect(design).toContain("Claude Code effort: ~45min");
        expect(design).toContain("No new tasks from plan-design-review.");
        expect(design).toContain('parax-plan.ts" replace-tasks \\\n  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT"');
        expect(design).toContain("stage exactly one fixed node");
        expect(design).not.toContain('parax-phase-tasks.ts" publish');
        expect(design.replace(/\s+/g, " ")).toContain("Task priorities describe implementation work: P1 must be resolved before release, P2 should land on this branch, and P3 is a follow-up TODO. Design Review itself remains informational and does not become a Ship gate.");
    });

    test.each(["plan-design-review", "plan-case-review"])("matches the %s delivery read to its publication and retained tasks", (phase) => {
        const text = genPhaseTasksPublish(phase).replace(/\s+/g, " ");
        expect(text).toContain(`publish '${phase}' "$PLAN_FILE" "$PLAN_FILE"`);
        expect(text).toContain('read "$PHASE_TASKS_FILE"');
        expect(text).toMatch(/path (?:to|against) the publish receipt/i);
        expect(text).toContain("`source_finding`");
        expect(text).toContain("evidence from the time of publication");
        if (phase === "plan-design-review") {
            expect(text).toContain("Display the exact task artifact path");
        } else {
            expect(text).toContain("commit comparison is pending");
            expect(text).toContain("only the handoff that requires it");
        }
    });

    test.each(["plan-design-review", "plan-case-review"])("keeps the %s publication path when the delivery read fails", (phase) => {
        const block = genPhaseTasksPublish(phase).match(/```bash\n([\s\S]*?)```/)![1]!;
        const stub = `bun() {
  if [ "$2" = publish ]; then
    echo 'PHASE_TASKS_PUBLISHED=/fixture/phase tasks.jsonl'
  else
    echo 'fixture read error' >&2
    return 7
  fi
}`;
        const result = spawnSync("bash", ["-c", `${stub}\n${block}`], {
            env: {...process.env, PLAN_FILE: "formal plan.md", PARAX_ROOT: "/fixture"}, encoding: "utf8",
        });
        expect(result.status).toBe(7);
        expect(result.stderr).toContain("fixture read error");
        expect(result.stdout.trim()).toBe("PHASE_TASKS_PUBLISHED=/fixture/phase tasks.jsonl");
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"])("describes reuse of the latest matching artifact for %s", (phase) => {
        const output = genPhaseTasksPublish(phase);
        expect(output).toContain("Only the latest artifact for the same Plan and phase can be reused");
        expect(output).toContain("full commit, branch, and complete task contents match");
        expect(output).toContain("phase, Plan, commit, current branch, and task count appear once in the file-level record");
        expect(output).toContain("even when its contents match an older artifact");
        expect(output).not.toContain("Multiple identical publication results stop with the shared publisher error.");
    });

    test.each(["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"])("%s describes source validation before filtering and real zero-task completion", (phase) => {
        const output = genPhaseTasksPublish(phase);
        expect(output).toContain("validates every `Surfaced by` source as a supported planning phase");
        expect(output).toContain("selects only this phase's tasks. Other valid phases are not rejected");
        expect(output.indexOf("Before publication")).toBeGreaterThanOrEqual(0);
        expect(output.indexOf("Before publication")).toBeLessThan(output.indexOf("```bash"));
        expect(output).toContain("zero tasks");
        expect(output).toContain("Invalid planning sources are rejected");
    });

    test("supports the four planning review phases", () => {
        expect(genPhaseTasksPublish("plan-review")).toContain("publish 'plan-review'");
        expect(genPhaseTasksPublish("plan-design-review")).toContain("publish 'plan-design-review'");
        expect(genPhaseTasksPublish("plan-case-review")).toContain("publish 'plan-case-review'");
        expect(genPhaseTasksPublish("plan-case-review")).toContain('read "$PHASE_TASKS_FILE"');
        expect(genTasksSectionEmit("plan-case-review")).toContain("No new tasks from plan-case-review.");
        expect(() => genTasksSectionEmit()).toThrow();
        expect(() => genTasksSectionEmit("unknown-phase")).toThrow();
        expect(() => genPhaseTasksPublish("unknown-phase")).toThrow();
    });

    test("keeps Plan publication before deferred phase publication", () => {
        const template = readFileSync(
            join(ROOT, "skills", "plan-review", "sections", "review-sections.md.tmpl"),
            "utf8",
        );
        const generated = readFileSync(
            join(ROOT, "skills", "plan-review", "sections", "review-sections.md"),
            "utf8",
        );
        const emit = template.indexOf("{{TASKS_SECTION_EMIT:plan-review}}");
        const plan = generated.indexOf('publish-revision "$PLAN_FILE"');
        expect(emit).toBeGreaterThanOrEqual(0);
        expect(template.indexOf('publish-revision "$PLAN_FILE"')).toBeGreaterThan(emit);
        expect(plan).toBeGreaterThanOrEqual(0);
        expect(generated.indexOf('parax-phase-tasks.ts" publish \'plan-review\'')).toBeGreaterThan(plan);
    });
});

describe("TASKS_SECTION_AGGREGATE generator", () => {
    const output = genTasksSectionAggregate();

    test("uses the same applicable phases for publication and aggregation", () => {
        expect(output).toContain("AUTOPLAN_PHASES=(plan-review plan-case-review plan-eng-review)");
        expect(output).toContain("AUTOPLAN_PHASES=(plan-review plan-design-review plan-case-review plan-eng-review)");
        expect(output).toContain('if [ "$UI_SCOPE" = "yes" ]; then');
        expect(output).toContain('for PHASE in "${AUTOPLAN_PHASES[@]}"');
        expect(output).toContain('replace-tasks "$PLAN_TEMP" "$PHASE_INPUT"');
        expect(output).toContain('publish "$PHASE" "$PLAN_FILE" "$PLAN_TEMP"');
        expect(output).not.toContain('read "$PHASE_TASKS_FILE" || exit $?');
        expect(output).toMatch(/implementationTasks[^.]*after (?:this|the) merge/i);
        expect(output).toContain("read-revision");
        expect(output).toContain('aggregate-staged "$PLAN_FILE" "$PLAN_TEMP" "${AUTOPLAN_PHASES[@]}"');
    });

    test("leaves JSONL discovery parsing and Plan rendering to TypeScript", () => {
        for (const forbidden of [
            "find \"$TASKS_DIR\"",
            "jq -R",
            "grep -c",
            "awk '",
            "sed '",
            "TASK_FILES=",
            "COMMITS_RECENT=",
            "AGG=$(",
            "AUTOPLAN_TASKS_INPUT",
        ]) {
            expect(output, forbidden).not.toContain(forbidden);
        }
    });

    test("keeps failed publication and aggregation diagnostic inputs", () => {
        const normalized = output.replace(/\s+/g, " ");
        expect(normalized).toContain("reads the published phase JSONL family");
        expect(normalized).toContain("Keep all phase inputs and `PLAN_TEMP` on failure");
        expect(normalized).toContain("keep its diagnostic and prior successes");
    });
});


describe("generated task commands", () => {
    const phases = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"];
    const cases = [
        ...phases.map((phase) => ["emit", phase, genTasksSectionEmit(phase)] as const),
        ...phases.map((phase) => ["publish", phase, genPhaseTasksPublish(phase)] as const),
        ...["no", "yes"].map((ui) => ["aggregate", ui, genTasksSectionAggregate()] as const),
    ];

    test.each(["claude", "codex"] as const)("%s delivers all seven registered task fragments", (name) => {
        const host = getHostConfig(name);
        for (const skill of ["plan-review", "plan-design-review", "plan-eng-review", "autoplan"]) {
            const path = name === "codex" ? codexSkillPath(skill) : join(ROOT, "skills", skill,
                skill === "autoplan" ? "SKILL.md" : "sections/review-sections.md");
            const product = readFileSync(path, "utf8");
            const tags = skill === "autoplan" ? ["TASKS_SECTION_AGGREGATE"] : [`TASKS_SECTION_EMIT:${skill}`, `PHASE_TASKS_PUBLISH:${skill}`];
            for (const tag of tags) {
                const rendered = renderTemplate(`{{${tag}}}`, skill, host);
                const fragment = name === "codex" ? applyPathRewrites(rendered, host) : rendered;
                expect(product.split(fragment), `${skill}: ${tag}`).toHaveLength(2);
            }
        }
    });

    test.each(cases)("%s %s preserves arguments for ordinary and spaced installation paths", (kind, phase, output) => {
        const root = mkdtempSync(join(tmpdir(), "parax-task-command-"));
        try {
            const plan = join(root, "selected plan.md");
            const staged = join(root, "staged plan.md");
            const input = join(root, "task input.json");
            const artifact = join(root, "task artifact.jsonl");
            const calls = join(root, "calls.jsonl");
            const inputs = Object.fromEntries(phases.map((name) => [name, join(root, `${name}.json`)]));
            const blocks = [...output.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
            expect(blocks.length).toBeGreaterThan(0);
            const recorder = `/**
 * @fileoverview 记录任务命令参数并返回模拟产物路径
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
                for (const path of [plan, staged, input, ...Object.values(inputs)]) {
                    writeFileSync(path, "{}\n");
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
                } else if (kind === "aggregate" && phase === "no" && name === "runtime") {
                    const missingInput = join(root, "missing engineering tasks.json");
                    const missing = spawnSync("bash", ["-c", script], {
                        ...options, env: {...options.env, PLAN_ENG_REVIEW_TASKS_INPUT: missingInput},
                    });
                    expect(missing.status).toBeGreaterThan(0);
                    expect(missing.stderr).toContain(missingInput);
                    expect(readFileSync(calls, "utf8")).toBe("");
                }
                const result = spawnSync("bash", ["-c", script], options);
                expect(result.status, result.stderr).toBe(0);
                let expected: string[][];
                if (kind === "emit") {
                    expected = [["parax-plan.ts", "replace-tasks", staged, options.env.IMPLEMENTATION_TASKS_INPUT]];
                } else if (kind === "publish") {
                    expected = [["parax-phase-tasks.ts", "publish", phase, plan, plan]];
                    if (phase === "plan-design-review" || phase === "plan-case-review") {
                        expected.push(["parax-phase-tasks.ts", "read", artifact]);
                    }
                } else {
                    const applicable = phases.filter((name) => phase === "yes" || name !== "plan-design-review");
                    expected = applicable.flatMap((name) => [
                        ["parax-plan.ts", "replace-tasks", staged, inputs[name]!],
                        ["parax-phase-tasks.ts", "publish", name, plan, staged],
                    ]);
                    expected.push(["parax-phase-tasks.ts", "aggregate-staged", plan, staged, ...applicable]);
                }
                const actual = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
                expect(actual).toEqual(expected.map(([tool, ...args]) => ({tool, args, input: ""})));
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
