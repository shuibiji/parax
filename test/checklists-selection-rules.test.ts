/**
 * @fileoverview 验证开发与评审阶段的清单选择和派发规则
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";
import {
    genChecklistSelection,
    genReviewParallelChecklists,
} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

// 仓库最上层目录
const REPO = join(import.meta.dir, "..");

/**
 * 读取开发阶段使用的清单选择规则
 * @returns 生成后的 Checklists Skill 正文
 */
const skill = (): string => readFileSync(join(REPO, "skills/checklists/SKILL.md"), "utf8");

/**
 * 提取清单选择规则章节
 * @returns 完整规则章节
 */
function section(): string {
    const text = skill();
    const heading = "## The reference files";
    const match = new RegExp(`^${heading}$`, "m").exec(text);
    if (!match) {
        throw new Error("The exact ## The reference files heading is missing");
    }
    const from = match.index;
    let fence: {char: string; len: number} | null = null;
    let index = from + heading.length;
    while (index < text.length) {
        const newline = text.indexOf("\n", index);
        const line = text.slice(index, newline < 0 ? text.length : newline);
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && marker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
            return text.slice(from, index - 1);
        }
        if (newline < 0) {
            break;
        }
        index = newline + 1;
    }
    return text.slice(from);
}

/**
 * 解析规则表中的清单行
 * @returns 清单名称及开发和评审条件
 */
function rows(): Array<{name: string; write: string; review: string}> {
    const output: Array<{name: string; write: string; review: string}> = [];
    for (const line of section().split("\n")) {
        const match = /^\|\s*`references\/([a-z-]+\.md)`\s*\|([^|]*)\|([^|]*)\|/.exec(line);
        if (match) {
            output.push({
                name: match[1]!,
                write: match[2]!.trim(),
                review: match[3]!.trim(),
            });
        }
    }
    return output;
}

/**
 * 读取指定清单的规则行
 * @param name 清单文件名
 * @returns 对应规则行
 */
function row(name: string): {name: string; write: string; review: string} {
    const result = rows().find((entry) => entry.name === name);
    if (!result) {
        throw new Error(`Checklist rule table has no ${name} row`);
    }
    return result;
}

describe("domain checklist selection", () => {
    test("contains exactly the eight domain checklists", () => {
        // 行数和名称共同守住完整的领域清单集合
        expect(rows().map((entry) => entry.name).sort(), "Checklist row set changed").toEqual([
            "api-contract.md", "correctness.md", "data-migration.md", "engineering.md",
            "maintainability.md", "performance.md", "security.md", "testing.md",
        ]);
    });

    test("keeps the three baseline checklists always enabled at both stages", () => {
        for (const name of ["testing.md", "maintainability.md", "engineering.md"]) {
            const result = row(name);
            expect(result.write, `${name} write condition is no longer always`).toBe("always");
            expect(result.review, `${name} review condition is no longer always`).toBe("always");
        }
    });

    test("keeps matching write and review conditions for scoped checklists", () => {
        // 按行检查可防止条件被移到另一份清单
        const expected: Record<string, {write: RegExp; review: RegExp}> = {
            "correctness.md": {
                write: /backend code or an API/,
                review: /SCOPE_BACKEND=true OR SCOPE_API=true/,
            },
            "security.md": {
                write: /auth, frontend, or a backend change expected to exceed 100 lines/,
                review: /SCOPE_AUTH=true OR SCOPE_FRONTEND=true OR \(SCOPE_BACKEND=true AND diffLines > 100\)/,
            },
            "performance.md": {
                write: /backend or frontend/,
                review: /SCOPE_BACKEND=true OR SCOPE_FRONTEND=true/,
            },
            "data-migration.md": {
                write: /the database/,
                review: /SCOPE_MIGRATIONS=true/,
            },
            "api-contract.md": {
                write: /an API \/ public interface/,
                review: /SCOPE_API=true/,
            },
        };
        for (const [name, conditions] of Object.entries(expected)) {
            const result = row(name);
            expect(result.write, `${name} write condition changed: ${result.write}`)
                .toMatch(conditions.write);
            expect(result.review, `${name} review condition changed: ${result.review}`)
                .toMatch(conditions.review);
        }
    });

    test("renders the shared selection generator in the entry", () => {
        expect(section()).toContain(genChecklistSelection());
    });
});

describe("insurance checklist gate exemptions", () => {
    test("keeps the adaptive gate and its threshold", () => {
        expect(section(), "Adaptive gate rule is missing")
            .toMatch(/a checklist with 0 findings in 10\+ dispatches across the project's whole review\s*history is skipped/);
    });

    test("exempts security and data migration", () => {
        expect(section(), "Insurance checklist exemption is missing")
            .toMatch(/EXCEPTION: security and data-migration are insurance — never gated/);
    });

    test("excludes the three always-on checklists from the adaptive gate", () => {
        expect(section(), "Always-on checklist exemption is missing")
            .toMatch(/Adaptive gate \(conditional checklists only — the always-on three never gate\)/);
    });
});

describe("write-time and review-time selection", () => {
    test("neither host instructs reviewers to load every checklist for a missing diff base", () => {
        const generated = buildExternalSkill(getHostConfig("codex"), "checklists", join(REPO, "skills/checklists/SKILL.md.tmpl"), REPO);
        const codex = generated.files.find((file) => file.rel === ".agents/skills/parax-checklists/SKILL.md")!.content;
        expect(skill()).not.toContain("Diff base unresolvable");
        expect(codex).not.toContain("Diff base unresolvable");
    });

    test("never skips a scoped-in checklist during implementation", () => {
        const output = section();
        expect(output, "Write-time skip prohibition is missing")
            .toMatch(/\*\*Write-time never skips a scoped-in checklist\.\*\*/);
        expect(output, "Unknown scope no longer loads all checklists")
            .toMatch(/Undetermined scope, no file\s*list, or selection impossible → read ALL 8/);
        expect(output, "Defensive over-read rationale is missing")
            .toMatch(/safer to over-read than miss a\s*security\/migration rule — and say so/);
    });

    test("limits small-diff dispatch economics to review time", () => {
        const output = section();
        expect(output, "Review-only qualifier is missing")
            .toMatch(/\*\*Review-time dispatch economics — review only, NEVER applied at write time:\*\*/);
        expect(output, "Small-diff threshold changed")
            .toMatch(/Small diff \(< 50 changed lines\)/);
        expect(output, "Force flags are no longer review-only")
            .toMatch(/they exist on the review side only/);
    });
});

describe("review material wiring", () => {
    test("links the caller's core checklist separately from shared standards", () => {
        expect(skill()).toContain("`${PARAX_ROOT}/skills/review/checklist.md`");
    });
});

describe("review dispatch generator rules", () => {
    test("keeps insurance checklist exemptions in the generated rules", () => {
        const output = genReviewParallelChecklists("review");
        expect(output, "NEVER_GATE dispatch rule is missing")
            .toContain("Tagged `[NEVER_GATE]` → always dispatch regardless of hit rate");
        expect(output, "Insurance checklist names are missing")
            .toMatch(/Security and\s*data-migration are insurance checklists — they run even when silent/);
    });

    test("keeps the adaptive gate threshold in the generated rules", () => {
        expect(genReviewParallelChecklists("review"), "GATE_CANDIDATE rule or threshold changed")
            .toContain("Tagged `[GATE_CANDIDATE]` (0 findings in 10+ dispatches) → skip it");
    });
});

describe("checklist material handoff", () => {
    test("the Claude parent passes the full checklist in the domain review prompt", () => {
        const claude = readFileSync(join(REPO, "skills/review/sections/quality-checks.md"), "utf8");
        const run = claude.slice(claude.indexOf("### Run LOADed checklists"), claude.indexOf("### Merge findings"));
        const prompt = run.indexOf("Each subagent's prompt:");
        expect(run.slice(0, prompt)).toContain("includes its full text in the matching reviewer's prompt");
        expect(run.slice(prompt)).toMatch(/CHECKLIST:\s*\{full checklist text\}/);
        expect(run).not.toContain("must independently read the same exact path");
    });

    test("the Claude gap reviewer reads the supplied checklist path", () => {
        const claude = readFileSync(join(REPO, "skills/review/sections/quality-checks.md"), "utf8");
        const gap = claude.slice(claude.indexOf("### Gap sweep (conditional)"), claude.indexOf("### Record hit rates"));
        const prompt = gap.indexOf("Prompt:");
        expect(gap.slice(0, prompt)).toContain("${PARAX_ROOT}/skills/checklists/references/gap-sweep.md");
        expect(gap.slice(prompt)).toContain("Read the checklist at CHECKLIST PATH in full.");
        expect(gap.slice(prompt)).toContain("CHECKLIST PATH: {absolute gap-sweep checklist path}");
        expect(gap).not.toContain("the parent review session MUST read");
    });

    test("Codex sends full domain material and gives the gap reviewer its path and merged results", () => {
        const generated = buildExternalSkill(getHostConfig("codex"), "review", join(REPO, "skills/review/SKILL.md.tmpl"), REPO);
        const codex = generated.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
        const domain = codex.slice(codex.indexOf("### Run LOADed checklists"), codex.indexOf("### Merge findings"));
        const gap = codex.slice(codex.indexOf("### Gap sweep (conditional)"), codex.indexOf("### Record hit rates"));
        expect(domain).toMatch(/CHECKLIST:\s*\{full checklist text\}/);
        expect(gap).toContain("${PARAX_ROOT:-$HOME/.codex/parax}/skills/checklists/references/gap-sweep.md");
        expect(gap).toContain("Read the checklist at CHECKLIST PATH in full.");
        expect(gap).toContain("CHECKLIST PATH: {absolute gap-sweep checklist path}");
        expect(gap).toContain("{merged normal findings and simplification suggestions, with any advisory attributes preserved}");
    });
});

describe("review dispatch for uncommitted implementation", () => {
    const dispatch = genReviewParallelChecklists("review");

    test("uses normal size and dispatch rules for worktree-only changes", () => {
        const from = dispatch.indexOf("`baseState: worktree-only`");
        expect(from).toBeGreaterThan(-1);
        expect(dispatch.slice(from)).toMatch(/normal `diffLines` threshold/);
        expect(dispatch.slice(from)).toMatch(/uncommitted implementation changes are not a skip condition/);
    });

    test("includes untracked files for checklist and gap-sweep workers", () => {
        expect(dispatch).toContain("git ls-files --others --exclude-standard");
        expect(dispatch.match(/Read every file listed by/g)?.length).toBe(2);
        expect(dispatch).toContain("apply every checklist item to the full diff, including the untracked contents");
    });

    test("does not report a failed effective diff read as clean", () => {
        expect(dispatch).toContain("A failed size estimate does not establish that the review target is unreadable.");
        expect(dispatch.match(/Review state: \{baseState\}/g)?.length).toBe(2);
        expect(dispatch.match(/REVIEW_DIFF_UNRESOLVABLE/g)?.length).toBeGreaterThanOrEqual(2);
        expect(dispatch).toMatch(/cannot be read in full[\s\S]*review-integrity/);
        expect(dispatch).not.toContain("(all commits on this branch)");
    });
});
