/**
 * @fileoverview 解析并校验 CASE 场景关联的视觉目标标记
 */

import {isAbsolute} from "node:path";

/**
 * CASE 场景关联的视觉目标
 */
export interface CaseVisualTarget {
    scenarioId: string;
    path: string;
}

/**
 * 视觉目标解析结果
 */
interface ParsedTargets {
    targets: CaseVisualTarget[];
    problems: string[];
}

// CASE 视觉目标的隐藏标记
const TARGET_MARKER = /^\s*<!--\s*parax-visual-target:\s*(.*?)\s*-->\s*$/;

/**
 * 解析 CASE 文本中的视觉目标
 * @param text CASE 文本
 * @returns 视觉目标和结构问题
 */
function parseTargets(text: string): ParsedTargets {
    const targets: CaseVisualTarget[] = [];
    const problems: string[] = [];
    const seenScenarios = new Set<string>();
    let currentScenario: string | null = null;
    let currentMarkers = 0;
    let fence: {char: string; length: number} | null = null;

    for (const line of text.split(/\r?\n/)) {
        const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (fenceLine) {
            const marker = fenceLine[1]!;
            if (fence === null) {
                fence = {char: marker[0]!, length: marker.length};
            } else if (marker[0] === fence.char && marker.length >= fence.length && fenceLine[2]!.trim() === "") {
                fence = null;
            }
            continue;
        }
        if (fence !== null) {
            continue;
        }

        const heading = /^ {0,3}###\s+(S[1-9]\d*)\s*:/i.exec(line);
        if (heading) {
            currentScenario = heading[1]!.toUpperCase();
            currentMarkers = 0;
            if (seenScenarios.has(currentScenario)) {
                problems.push(`Duplicate CASE scenario ID: ${currentScenario}`);
            }
            seenScenarios.add(currentScenario);
            continue;
        }
        if (/^ {0,3}#{1,3}(?:\s|$)/.test(line)) {
            currentScenario = null;
            currentMarkers = 0;
        }

        const marker = TARGET_MARKER.exec(line);
        if (!marker) {
            continue;
        }
        const path = marker[1]!;
        if (!isAbsolute(path)) {
            problems.push(`Visual target path must be absolute: ${path}`);
            continue;
        }
        if (currentScenario === null) {
            problems.push(`Visual target marker appears outside a CASE scenario: ${path}`);
            continue;
        }
        currentMarkers += 1;
        if (currentMarkers > 1) {
            if (currentMarkers === 2) {
                problems.push(`${currentScenario} contains more than one visual target marker`);
            }
            continue;
        }
        targets.push({scenarioId: currentScenario, path});
    }
    return {targets, problems};
}

/**
 * 提取 CASE 文本中的视觉目标
 * @param text CASE 文本
 * @returns 视觉目标列表
 */
export function extractCaseVisualTargets(text: string): CaseVisualTarget[] {
    const parsed = parseTargets(text);
    if (parsed.problems.length > 0) {
        throw new Error(parsed.problems.join("; "));
    }
    return parsed.targets;
}

/**
 * 校验 CASE 视觉目标与已批准图片的对应关系
 * @param text CASE 文本
 * @param approvedPaths 已批准图片的准确路径
 * @returns 视觉目标问题列表
 */
export function checkCaseVisualTargets(text: string, approvedPaths?: readonly string[]): string[] {
    const parsed = parseTargets(text);
    if (approvedPaths === undefined) {
        return parsed.problems;
    }

    const approved = new Set(approvedPaths);
    const referenced = new Set<string>();
    const problems = [...parsed.problems];
    for (const target of parsed.targets) {
        if (!approved.has(target.path)) {
            problems.push(`${target.scenarioId} references unknown visual target: ${target.path}`);
        } else {
            referenced.add(target.path);
        }
    }
    for (const path of approvedPaths) {
        if (!referenced.has(path)) {
            problems.push(`Approved visual target has no CASE scenario: ${path}`);
        }
    }
    return problems;
}
