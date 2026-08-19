/**
 * @fileoverview Validate the machine shape shared by /bdd, /plan-case, and its consumers.
 */

/** One machine-shape violation found in a case artifact. */
export interface CaseShapeProblem {
    /** Scenario heading for a block-local violation, or null for a file-level violation. */
    block: string | null;
    /** Human-readable explanation of the violated shape rule. */
    problem: string;
}

interface Block {
    title: string;
    body: string;
}

const ALLOWED_TRAILING = "## Cross-Model Perspective";

/** Marks lines inside Markdown fences or Gherkin doc strings as non-structural. */
function inertLines(lines: readonly string[]): boolean[] {
    const inert: boolean[] = [];
    let fence: {char: string; len: number} | null = null;
    let doc = false;
    for (const line of lines) {
        const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        const isDocDelim = /^\s*"""\s*$/.test(line);
        if (f && !doc) {
            const char = f[1]![0]!;
            const len = f[1]!.length;
            if (fence === null) { fence = {char, len}; inert.push(true); continue; }
            if (char === fence.char && len >= fence.len && f[2]!.trim() === "") {
                fence = null;
                inert.push(true);
                continue;
            }
        }
        if (isDocDelim && fence === null) { doc = !doc; inert.push(true); continue; }
        inert.push(fence !== null || doc);
    }
    return inert;
}

/** Extracts top-level `###` scenario blocks without parsing inert regions as structure. */
function blocks(text: string): Block[] {
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const out: Block[] = [];
    let current: Block | null = null;
    for (const [index, line] of lines.entries()) {
        if (inert[index]) {
            if (current) { current.body += `${line}\n`; }
            continue;
        }
        if (/^ {0,3}### /.test(line)) {
            if (current) { out.push(current); }
            current = {title: line.trim(), body: ""};
            continue;
        }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            if (current) { out.push(current); current = null; }
            continue;
        }
        if (current) { current.body += `${line}\n`; }
    }
    if (current) { out.push(current); }
    return out;
}

/** Validates the fixed Markdown structure shared by BDD case producers and consumers. */
export function checkCaseShape(text: string): CaseShapeProblem[] {
    const problems: CaseShapeProblem[] = [];
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const groups: string[] = [];
    const trailingAt: number[] = [];
    let lastBlockAt = -1;
    for (const [index, line] of lines.entries()) {
        if (inert[index]) { continue; }
        if (/^ {0,3}### /.test(line)) { lastBlockAt = index; continue; }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            if (line.trim() === ALLOWED_TRAILING) { trailingAt.push(index); }
            else { groups.push(line.trim()); }
        }
    }
    for (const group of groups) {
        problems.push({block: null, problem: `Unexpected \`##\` group; the case contract requires a flat sequence: ${group}`});
    }
    if (trailingAt.length > 1) {
        problems.push({block: null, problem: `\`${ALLOWED_TRAILING}\` appears ${trailingAt.length} times; the case contract allows only one`});
    }
    for (const at of trailingAt) {
        if (lastBlockAt >= 0 && at < lastBlockAt) {
            problems.push({block: null, problem: `\`${ALLOWED_TRAILING}\` appears between scenarios; it must follow all scenarios`});
        }
    }

    const parsed = blocks(text);
    if (parsed.length === 0) {
        problems.push({block: null, problem: "No `### ` scenario blocks found"});
        return problems;
    }
    for (const block of parsed) {
        const bodyLines = block.body.split("\n");
        const inertBody = inertLines(bodyLines);
        const sequence: string[] = [];
        for (const [index, line] of bodyLines.entries()) {
            if (inertBody[index]) { continue; }
            const match = /^\s*(?:\*\*)?(Given|When|Then)\b/i.exec(line);
            if (match) {
                sequence.push(match[1]![0]!.toUpperCase() + match[1]!.slice(1).toLowerCase());
            }
        }
        const missing = (["Given", "When", "Then"] as const).filter((key) => !sequence.includes(key));
        if (missing.length > 0) {
            problems.push({block: block.title, problem: `Missing ${missing.join(" / ")}`});
            continue;
        }
        const rank: Record<string, number> = {Given: 0, When: 1, Then: 2};
        let worst = -1;
        let backtracked = false;
        for (const key of sequence) {
            const current = rank[key]!;
            if (current < worst) { backtracked = true; break; }
            worst = Math.max(worst, current);
        }
        if (backtracked) {
            problems.push({block: block.title, problem: `Given / When / Then out of order: ${sequence.join(" → ")}`});
        }
    }
    return problems;
}
