/**
 * @fileoverview 校验 BDD 和 Plan Case 共用的 CASE 机器结构
 */

/**
 * CASE 产物中的机器结构问题
 */
interface CaseShapeProblem {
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

// 用于划分场景块的三级标题
const SCENARIO_HEADING = /^ {0,3}###(?:[ \t]|$)/;

// 场景外的分组标题和独立评审记录标题
const GROUP_HEADING = /^ {0,3}(?:#{1,2}(?:[ \t]|$)|#{4,6}[ \t]+Independent Review Evidence(?:[ \t]+#+)?[ \t]*$)/;

/**
 * 标记 Markdown 围栏和 Gherkin 文档字符串内的非结构行
 * @param lines CASE 文本行
 * @param problems 结构校验时收集未闭合块的问题
 * @returns 每行是否忽略结构解析
 */
export function inertLines(lines: readonly string[], problems?: CaseShapeProblem[]): boolean[] {
    const inert: boolean[] = [];
    let fence: {char: string; len: number; indent: number} | null = null;
    let inDocString = false;
    for (const line of lines) {
        const marker: RegExpExecArray | null = (fence === null
            ? /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?)(`{3,}|~{3,})(.*)$/
            : /^( *)(`{3,}|~{3,})(.*)$/).exec(line);
        const isDocDelimiter = inDocString ? /^\s*"""\s*$/.test(line) : /^\s*"""(?!.*""")/.test(line);
        if (marker && !inDocString) {
            const prefix: string = marker[1]!;
            const token: string = marker[2]!;
            if (fence === null) {
                if (token[0] !== "`" || !marker[3]!.includes("`")) {
                    fence = {char: token[0]!, len: token.length, indent: prefix.trim() ? prefix.length : 0};
                }
            } else if (
                token[0] === fence.char && token.length >= fence.len && !marker[3]!.trim()
                && prefix.length >= fence.indent && prefix.length <= fence.indent + 3
            ) {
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
    if (fence !== null || inDocString) {
        problems?.push({block: null, problem: fence ? "Unclosed Markdown fence" : "Unclosed doc string"});
    }
    return inert;
}

/**
 * 提取顶层 CASE 场景块
 * @param lines CASE 正文各行
 * @param inert 围栏和文档字符串中需跳过的行
 * @returns 场景块列表
 */
function blocks(lines: readonly string[], inert: readonly boolean[]): Block[] {
    const parsedBlocks: Block[] = [];
    let current: Block | null = null;
    for (const [index, line] of lines.entries()) {
        if (inert[index]) {
            continue;
        }
        if (SCENARIO_HEADING.test(line)) {
            if (current) {
                parsedBlocks.push(current);
            }
            current = {title: line.trim(), body: ""};
            continue;
        }
        if (GROUP_HEADING.test(line)) {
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
    const lines = text.split(/\r?\n/);
    const inert = inertLines(lines, problems);
    const groups: string[] = [];
    const scenarioHeadings: Array<{line: number; title: string; id: number | null}> = [];
    for (const [index, line] of lines.entries()) {
        if (inert[index]) {
            continue;
        }
        if (GROUP_HEADING.test(line)) {
            groups.push(line.trim());
        }
        if (SCENARIO_HEADING.test(line)) {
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
            problem: `Unexpected \`${group.split(/\s/, 1)[0]}\` group; the case contract requires a flat sequence: ${group}`,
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

    const parsed = blocks(lines, inert);
    for (const block of parsed) {
        const sequence: string[] = [];
        for (const line of block.body.split("\n")) {
            const match = /^\s*(?:\*\*)?(Given|When|Then)(?:\*\*)?(?=\s|$)/.exec(line);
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
