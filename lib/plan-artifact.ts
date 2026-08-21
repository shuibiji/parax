/**
 * @fileoverview 读取并改写同一份计划产物里的生成段落。
 */

export const REVIEW_REPORT_HEADING = "## PARAX REVIEW REPORT";
export const CASE_REPORT_HEADING = "## PARAX CASE REPORT";

interface MarkdownSection {
    heading: string;
    start: number;
    bodyStart: number;
    end: number;
}

/** 忽略 Markdown 围栏中的示例，只返回实际的二级标题。 */
function secondLevelSections(text: string): MarkdownSection[] {
    const found: Array<Omit<MarkdownSection, "end">> = [];
    let fence: {char: string; len: number} | null = null;
    let start = 0;
    while (start <= text.length) {
        const newline = text.indexOf("\n", start);
        const lineEnd = newline < 0 ? text.length : newline;
        const raw = text.slice(start, lineEnd);
        const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker !== null) {
            const char = marker[1]![0]!;
            const len = marker[1]!.length;
            if (fence === null) {
                fence = {char, len};
            } else if (char === fence.char && len >= fence.len && marker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && /^ {0,3}##(?:[ \t]|$)/.test(line) &&
            !/^ {0,3}###(?:[ \t]|$)/.test(line)) {
            found.push({
                heading: line.trim(),
                start,
                bodyStart: newline < 0 ? text.length : newline + 1,
            });
        }
        if (newline < 0) { break; }
        start = newline + 1;
    }
    return found.map((section, index) => ({
        ...section,
        end: found[index + 1]?.start ?? text.length,
    }));
}

function namedSections(text: string, heading: string): MarkdownSection[] {
    return secondLevelSections(text).filter((section) => section.heading === heading);
}

function onlySection(text: string, heading: string): MarkdownSection | null {
    const sections = namedSections(text, heading);
    if (sections.length > 1) {
        throw new Error(`${heading.slice(3)} appears ${sections.length} times`);
    }
    return sections[0] ?? null;
}

function sectionBody(text: string, heading: string): string | null {
    const section = onlySection(text, heading);
    if (section === null) { return null; }
    const body = text.slice(section.bodyStart, section.end).trim();
    return body === "" ? "" : `${body}\n`;
}

function removeSections(text: string, headings: ReadonlySet<string>): string {
    const ranges = secondLevelSections(text)
        .filter((section) => headings.has(section.heading))
        .sort((left, right) => right.start - left.start);
    let result = text;
    for (const range of ranges) {
        result = `${result.slice(0, range.start).trimEnd()}\n${result.slice(range.end).trimStart()}`;
    }
    return result.trimEnd();
}

function appendSection(text: string, heading: string, body: string): string {
    const content = body.trim();
    return `${text.trimEnd()}\n\n${heading}${content === "" ? "" : `\n\n${content}`}\n`;
}

/** 返回当前 CASE 正文，不含计划级标题。 */
export function extractCaseReport(text: string): string | null {
    return sectionBody(text, CASE_REPORT_HEADING);
}

/** 返回当前评审报告正文，不含计划级标题。 */
export function extractReviewReport(text: string): string | null {
    return sectionBody(text, REVIEW_REPORT_HEADING);
}

/** 替换唯一的当前 CASE，并把已有评审报告保留在它前面。 */
export function replaceCaseReport(text: string, body: string): string {
    onlySection(text, CASE_REPORT_HEADING);
    const review = sectionBody(text, REVIEW_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([CASE_REPORT_HEADING, ...(review === null ? [] : [REVIEW_REPORT_HEADING])]),
    );
    if (review !== null) {
        result = appendSection(result, REVIEW_REPORT_HEADING, review);
    }
    return appendSection(result, CASE_REPORT_HEADING, body);
}

/** 替换评审报告，并把可选的终末 CASE 保留在它后面。 */
export function replaceReviewReport(text: string, body: string): string {
    onlySection(text, REVIEW_REPORT_HEADING);
    const caseBody = sectionBody(text, CASE_REPORT_HEADING);
    let result = removeSections(
        text,
        new Set([REVIEW_REPORT_HEADING, ...(caseBody === null ? [] : [CASE_REPORT_HEADING])]),
    );
    result = appendSection(result, REVIEW_REPORT_HEADING, body);
    if (caseBody !== null) {
        result = appendSection(result, CASE_REPORT_HEADING, caseBody);
    }
    return result;
}

/** 返回计划产物中生成段落的排序与重复错误。 */
export function checkPlanArtifactShape(text: string): string[] {
    const problems: string[] = [];
    const sections = secondLevelSections(text);
    const reviews = sections.filter((section) => section.heading === REVIEW_REPORT_HEADING);
    const cases = sections.filter((section) => section.heading === CASE_REPORT_HEADING);
    if (reviews.length > 1) {
        problems.push(`PARAX REVIEW REPORT appears ${reviews.length} times`);
    }
    if (cases.length > 1) {
        problems.push(`PARAX CASE REPORT appears ${cases.length} times`);
    }
    if (cases.length === 1 && sections.at(-1) !== cases[0]) {
        problems.push("PARAX CASE REPORT must be the final second-level section");
    }
    if (reviews.length === 1) {
        const expected = cases.length === 1 ? sections.at(-2) : sections.at(-1);
        if (expected !== reviews[0]) {
            problems.push(cases.length === 1
                ? "PARAX REVIEW REPORT must immediately precede PARAX CASE REPORT"
                : "PARAX REVIEW REPORT must be the final second-level section when CASE is absent");
        }
    }
    return problems;
}
