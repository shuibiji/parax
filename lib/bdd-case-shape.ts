/**
 * @fileoverview 校验 BDD 和 Plan Case 共用的 CASE 机器结构
 */

/**
 * CASE 产物中的机器结构问题
 */
export interface CaseShapeProblem {
    // 场景内问题的标题或文件级问题的空值
    block: string | null;
    // 违反结构规则的说明
    problem: string;
}

/**
 * CASE 场景块
 */
interface Block {
    title: string;
    body: string;
}

/**
 * 标记 Markdown 围栏和 Gherkin 文档字符串内的非结构行
 * @param lines CASE 文本行
 * @returns 每行是否忽略结构解析
 */
function inertLines(lines: readonly string[]): boolean[] {
    const inert: boolean[] = [];
    let fence: {char: string; len: number} | null = null;
    let inDocString = false;
    for (const line of lines) {
        const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        const isDocDelimiter = /^\s*"""\s*$/.test(line);
        if (fenceMatch && !inDocString) {
            const char = fenceMatch[1]![0]!;
            const len = fenceMatch[1]!.length;
            if (fence === null) {
                fence = {char, len};
                inert.push(true);
                continue;
            }
            if (char === fence.char && len >= fence.len && fenceMatch[2]!.trim() === "") {
                fence = null;
                inert.push(true);
                continue;
            }
        }
        if (isDocDelimiter && fence === null) {
            inDocString = !inDocString;
            inert.push(true);
            continue;
        }
        inert.push(fence !== null || inDocString);
    }
    return inert;
}

/**
 * 提取顶层 CASE 场景块
 * @param text CASE 文本
 * @returns 场景块列表
 */
function blocks(text: string): Block[] {
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const parsedBlocks: Block[] = [];
    let current: Block | null = null;
    for (const [index, line] of lines.entries()) {
        if (inert[index]) {
            if (current) {
                current.body += `${line}\n`;
            }
            continue;
        }
        if (/^ {0,3}### /.test(line)) {
            if (current) {
                parsedBlocks.push(current);
            }
            current = {title: line.trim(), body: ""};
            continue;
        }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            if (current) {
                parsedBlocks.push(current);
                current = null;
            }
            continue;
        }
        if (current) {
            current.body += `${line}\n`;
        }
    }
    if (current) {
        parsedBlocks.push(current);
    }
    return parsedBlocks;
}

/**
 * 校验 CASE 生产方和消费方共用的 Markdown 结构
 * @param text CASE 文本
 * @returns 结构问题列表
 */
export function checkCaseShape(text: string): CaseShapeProblem[] {
    const problems: CaseShapeProblem[] = [];
    const lines = text.split("\n");
    const inert = inertLines(lines);
    const groups: string[] = [];
    const scenarioHeadings: Array<{line: number; title: string; id: number | null}> = [];
    for (const [index, line] of lines.entries()) {
        if (inert[index]) {
            continue;
        }
        if (/^ {0,3}##(?:[ \t]|$)/.test(line) && !/^ {0,3}###/.test(line)) {
            groups.push(line.trim());
        }
        if (/^ {0,3}###(?:[ \t]|$)/.test(line)) {
            const canonical = /^ {0,3}### S([1-9]\d*):\s+\S.*$/.exec(line);
            scenarioHeadings.push({
                line: index,
                title: line.trim(),
                id: canonical ? Number(canonical[1]) : null,
            });
            if (!canonical) {
                problems.push({
                    block: line.trim(),
                    problem: "Scenario heading must use `### S<n>: <title>`",
                });
            }
        }
    }
    for (const group of groups) {
        problems.push({
            block: null,
            problem: `Unexpected \`##\` group; the case contract requires a flat sequence: ${group}`,
        });
    }
    if (scenarioHeadings.length === 0) {
        problems.push({block: null, problem: "No `### S<n>:` scenario blocks found"});
        return problems;
    }
    const prefix = lines.slice(0, scenarioHeadings[0]!.line);
    if (prefix.some((line) => line.trim() !== "")) {
        problems.push({
            block: null,
            problem: "CASE body must start with the first scenario block",
        });
    }
    scenarioHeadings.forEach((heading, index) => {
        const expected = index + 1;
        if (heading.id !== null && heading.id !== expected) {
            problems.push({
                block: heading.title,
                problem: `Scenario IDs must be contiguous from S1; expected S${expected}`,
            });
        }
    });

    const parsed = blocks(text);
    for (const block of parsed) {
        const bodyLines = block.body.split("\n");
        const inertBody = inertLines(bodyLines);
        const sequence: string[] = [];
        for (const [index, line] of bodyLines.entries()) {
            if (inertBody[index]) {
                continue;
            }
            const match = /^\s*(?:\*\*)?(Given|When|Then)\b/.exec(line);
            if (match) {
                sequence.push(match[1]!);
            }
        }
        const expected = ["Given", "When", "Then"] as const;
        const missing = expected.filter((key) => !sequence.includes(key));
        if (missing.length > 0) {
            problems.push({block: block.title, problem: `Missing ${missing.join(" / ")}`});
        }
        for (const key of expected) {
            if (sequence.filter((candidate) => candidate === key).length > 1) {
                problems.push({block: block.title, problem: `${key} appears more than once`});
            }
        }
        const rank: Record<string, number> = {Given: 0, When: 1, Then: 2};
        let worst = -1;
        let backtracked = false;
        for (const key of sequence) {
            const current = rank[key]!;
            if (current < worst) {
                backtracked = true;
                break;
            }
            worst = Math.max(worst, current);
        }
        if (backtracked) {
            problems.push({
                block: block.title,
                problem: `Given / When / Then out of order: ${sequence.join(" → ")}`,
            });
        }
    }
    return problems;
}
