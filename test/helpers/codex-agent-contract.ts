/**
 * @fileoverview 构建 Codex Skill 产物并检查 Claude 专用代理语法
 */
import {existsSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../../hosts";
import {buildExternalSkill} from "../../scripts/gen-skill-docs.ts";

/**
 * 生成后的 Skill 文档
 */
export interface GeneratedSkillDocument {
    skill: string;
    body: string;
}

/**
 * Claude 代理语法违规位置
 */
export interface AgentSyntaxViolation {
    kind: string;
    line: number;
    match: string;
}

// Claude 宿主专用的代理调用语法
const CLAUDE_AGENT_SYNTAX = [
    {kind: "agent-tool", pattern: /\bAgent tool\b/gi},
    {kind: "subagent-type", pattern: /\bsubagent_type\b/g},
    {kind: "agent-type", pattern: /\bagent_type\b/g},
    {kind: "worktree-isolation", pattern: /\bisolation\s*:\s*["']worktree["']/g},
    {kind: "background-parameter", pattern: /\brun_in_background\b/g},
    {kind: "call-agent", pattern: /\bcall an Agent\b/gi},
    {kind: "claude-subagent", pattern: /\bClaude sub-?agent\b/gi},
] as const;

/**
 * 生成全部受支持的 Codex Skill 文档
 * @param root 仓库根目录
 * @returns 按名称排序的 Skill 文档
 */
export function generatedCodexSkillDocuments(root: string): GeneratedSkillDocument[] {
    const host = getHostConfig("codex");
    const skillsRoot = join(root, "skills");
    const documents: GeneratedSkillDocument[] = [];

    for (const entry of readdirSync(skillsRoot, {withFileTypes: true})) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) {
            continue;
        }
        const tmplPath = join(skillsRoot, entry.name, "SKILL.md.tmpl");
        if (!existsSync(tmplPath)) {
            continue;
        }
        if (
            (host.generation.includeSkills?.length &&
                !host.generation.includeSkills.includes(entry.name)) ||
            host.generation.skipSkills?.includes(entry.name)
        ) {
            continue;
        }

        const generated = buildExternalSkill(host, entry.name, tmplPath, root);
        const skillFile = generated.files.find((file) => file.rel.endsWith("/SKILL.md"));
        if (!skillFile) {
            throw new Error(`Codex build produced no SKILL.md for ${entry.name}`);
        }
        documents.push({skill: entry.name, body: skillFile.content});
    }

    return documents.sort((a, b) => a.skill.localeCompare(b.skill));
}

/**
 * 查找文档中的 Claude 代理专用语法
 * @param body Skill 文档正文
 * @returns 按行号排序的违规位置
 */
export function claudeAgentSyntaxViolations(body: string): AgentSyntaxViolation[] {
    const violations: AgentSyntaxViolation[] = [];
    for (const rule of CLAUDE_AGENT_SYNTAX) {
        for (const match of body.matchAll(rule.pattern)) {
            const offset = match.index ?? 0;
            violations.push({
                kind: rule.kind,
                line: body.slice(0, offset).split("\n").length,
                match: match[0],
            });
        }
    }
    return violations.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
}
