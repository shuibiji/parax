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

// 仓库根目录
const REPO = join(import.meta.dir, "..");

/**
 * 读取开发阶段使用的清单选择规则
 * @returns 生成后的 Checklists Skill 正文
 */
const skill = (): string => readFileSync(join(REPO, "skills/checklists/SKILL.md"), "utf8");

/**
 * 构建 Claude 与 Codex 的评审产物
 * @returns 两个宿主的评审正文
 */
const reviewProducts = (): {claude: string; codex: string} => {
    const claude = readFileSync(join(REPO, "skills/review/SKILL.md"), "utf8");
    const generated = buildExternalSkill(
        getHostConfig("codex"),
        "review",
        join(REPO, "skills/review/SKILL.md.tmpl"),
        REPO,
    );
    const codex = generated.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content;
    return {claude, codex};
};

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

    test("includes frontend changes in the security checklist scope", () => {
        const result = row("security.md");
        expect(result.write, "Security write rule omits frontend").toContain("frontend");
        expect(result.review, "Security review rule omits SCOPE_FRONTEND=true")
            .toContain("SCOPE_FRONTEND=true");
    });

    test("keeps frontend coverage in the generator source", () => {
        const rendered = genChecklistSelection();
        const security = rendered.split("\n")
            .find((line) => line.includes("references/security.md"));
        expect(security, "Generated selection has no security row").toBeDefined();
        expect(security!, "Generated write condition omits frontend").toContain("frontend");
        expect(security!, "Generated review condition omits SCOPE_FRONTEND=true")
            .toContain("SCOPE_FRONTEND=true");
    });

    test("declares deterministic single-source selection for both stages", () => {
        expect(section(), "Deterministic shared-table rule is missing")
            .toMatch(/deterministic, not guesswork — one rule\s*table, rendered from a single source, read at both enforcement points/);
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

describe("selection failures favor loading more guidance", () => {
    test("loads all eight checklists when the diff base is unresolved", () => {
        expect(section(), "Unresolved diff base no longer loads all checklists")
            .toMatch(/Diff base unresolvable → LOAD all 8 defensively/);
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

describe("non-domain checklist exclusions", () => {
    test("keeps gap-sweep outside the table and review-only", () => {
        const output = section();
        expect(output, "Gap-sweep exclusion is missing")
            .toMatch(/`references\/gap-sweep\.md` is NOT one of them and is NOT in that table/);
        expect(output, "Gap-sweep dispatch order is missing")
            .toMatch(/dispatches it after the domain checklists have run, and hands\s*it their findings/);
        expect(output, "Implement exclusion is missing").toMatch(/\/implement never reads it/);
    });

    test("keeps review checklist outside the table", () => {
        const output = section();
        expect(output, "Review checklist exclusion is missing")
            .toMatch(/`skills\/review\/checklist\.md` is also NOT one of them/);
        expect(output, "Direct-read and no-dispatch rules are missing")
            .toMatch(/is never dispatched, and is not part of the\s*standalone selection/);
    });

    test("defines the eight checklists as the shared floor", () => {
        expect(section(), "Shared checklist floor is missing")
            .toMatch(/They are the shared floor: \/implement builds to them,\s*\/review audits against them/);
    });
});

describe("review dispatch generator rules", () => {
    /**
     * 读取评审清单派发生成器源码
     * @returns 生成器源码
     */
    const generatorSource = (): string =>
        readFileSync(join(REPO, "scripts/resolvers/gen-review-parallel-checklists.ts"), "utf8");

    test("keeps insurance checklist exemptions in the generator", () => {
        const source = generatorSource();
        expect(source, "NEVER_GATE dispatch rule is missing")
            .toMatch(/Tagged \\`\[NEVER_GATE\]\\` → always dispatch regardless of hit rate/);
        expect(source, "Insurance checklist names are missing")
            .toMatch(/Security and\s*data-migration are insurance checklists — they run even when silent/);
    });

    test("keeps the adaptive gate threshold in the generator", () => {
        expect(generatorSource(), "GATE_CANDIDATE rule or threshold changed")
            .toMatch(/Tagged \\`\[GATE_CANDIDATE\]\\` \(0 findings in 10\+ dispatches\) → skip it/);
    });

    test("keeps the binary insurance set aligned with the prose", () => {
        const binary = readFileSync(join(REPO, "bin/parax-checklist-stats.ts"), "utf8");
        expect(binary, "Binary NEVER_GATE set changed")
            .toMatch(/const NEVER_GATE = new Set\(\["security", "data-migration"\]\)/);
    });
});

describe("parent and worker checklist reads", () => {
    test("requires both hosts to read and pass exact checklist paths", () => {
        const instruction =
            "Before any checklist dispatch, the parent review session MUST read every LOADed checklist at its exact path in full";
        const gapInstruction =
            "When the gap sweep activates, the parent review session MUST read its exact checklist path in full itself before dispatch";
        const dispatchInstruction = "pass that exact path in the matching dispatch prompt";
        for (const body of Object.values(reviewProducts())) {
            expect(body).toContain(instruction);
            expect(body).toContain(gapInstruction);
            expect(body).toContain(dispatchInstruction);
            expect(body).toContain(
                "must independently read the same exact path in full before reviewing",
            );
            expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Each subagent's prompt:"));
            expect(body.indexOf(gapInstruction)).toBeLessThan(
                body.indexOf("CHECKLIST PATH: {exact absolute gap-sweep path read by parent}"),
            );
        }
    });

    test("requires exact Read calls from the Claude parent and subagent", () => {
        const {claude} = reviewProducts();
        expect(claude).toContain(
            "the parent MUST call the `Read` tool on each exact checklist path",
        );
        expect(claude).toContain(
            "A Bash/shell read, subagent read, file listing, or existence check does not satisfy this step",
        );
        expect(claude).toContain(
            "the subagent MUST call the `Read` tool on that exact path itself, with no offset or limit",
        );
        expect(claude).toContain(
            "the parent MUST call the `Read` tool on the exact gap-sweep path",
        );
    });

    test("requires exact reads from the Codex parent and spawned agent", () => {
        const {codex} = reviewProducts();
        expect(codex).toContain(
            "the parent must perform each read itself before `spawn_agent`",
        );
        expect(codex).toContain(
            "the spawned agent must read that exact path itself in full",
        );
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
        expect(dispatch).toMatch(/untracked implementation is not omitted/);
    });

    test("does not report a failed effective diff read as clean", () => {
        expect(dispatch).toMatch(/merge-base or effective diff read failed/);
        expect(dispatch.match(/Review state: \{baseState\}/g)?.length).toBe(2);
        expect(dispatch.match(/REVIEW_DIFF_UNRESOLVABLE/g)?.length).toBeGreaterThanOrEqual(2);
        expect(dispatch).toMatch(/cannot be read in full[\s\S]*review-integrity/);
        expect(dispatch).not.toContain("(all commits on this branch)");
    });
});
