/**
 * @fileoverview 按宿主要求变换 Skill 文档和伴生元数据
 */

import type {HostConfig} from "./host-config.ts";

/**
 * 返回外部宿主使用的 Skill 名称
 * @param skillDir Skill 目录名
 * @returns 带 ParaX 前缀的 Skill 名称
 */
export function externalSkillName(skillDir: string): string {
    if (skillDir.startsWith("parax-")) {
        return skillDir;
    }
    return `parax-${skillDir}`;
}

/**
 * 返回宿主产物中的 Skill 目录名
 * @param skillDir Skill 源目录名
 * @param hostConfig 宿主配置
 * @returns 产物目录名
 */
export function generatedSkillName(skillDir: string, hostConfig: HostConfig): string {
    return hostConfig.install.linkingStrategy === "marketplace-plugin"
        ? skillDir
        : externalSkillName(skillDir);
}

/**
 * 将 Skill 调用改写为宿主插件命名空间
 * @param content 待改写文档
 * @param skillNames 内部 Skill 名称
 * @param namespace 插件命名空间
 * @returns 使用插件命名空间的文档
 */
export function rewritePluginSkillInvocations(
    content: string,
    skillNames: readonly string[],
    namespace: string,
): string {
    const ordered = [...skillNames].sort((left, right) => right.length - left.length);
    for (const skillName of ordered) {
        const current = `/${externalSkillName(skillName)}`;
        const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        content = content.replace(
            new RegExp(`${escaped}(?![a-z0-9._/-])`, "g"),
            `/${namespace}:${skillName}`,
        );
    }
    return content;
}

/**
 * 将 Claude Skill 调用改写为本地插件命名空间
 * @param content 待改写文档
 * @param skillNames 内部 Skill 名称
 * @returns 使用 parax 命名空间的文档
 */
export function rewriteClaudeSkillInvocations(
    content: string,
    skillNames: readonly string[],
): string {
    return rewritePluginSkillInvocations(content, skillNames, "parax");
}

/**
 * 从文档 frontmatter 提取名称和说明
 * @param content Skill 文档内容
 * @returns 名称和说明
 */
export function extractNameAndDescription(content: string): {name: string; description: string} {
    const frontmatterStart = content.indexOf("---\n");
    if (frontmatterStart !== 0) {
        return {name: "", description: ""};
    }
    const frontmatterEnd = content.indexOf("\n---", frontmatterStart + 4);
    if (frontmatterEnd === -1) {
        return {name: "", description: ""};
    }

    const frontmatter = content.slice(frontmatterStart + 4, frontmatterEnd);
    const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
    const name = nameMatch ? nameMatch[1]!.trim() : "";

    let description = "";
    const lines = frontmatter.split("\n");
    let inDescription = false;
    const descriptionLines: string[] = [];
    for (const line of lines) {
        if (line.match(/^description:\s*\|?\s*$/)) {
            inDescription = true;
            continue;
        }
        if (line.match(/^description:\s*\S/)) {
            description = line.replace(/^description:\s*/, "").trim();
            break;
        }
        if (inDescription) {
            if (line === "" || line.match(/^\s/)) {
                descriptionLines.push(line.replace(/^ {2}/, ""));
            } else {
                break;
            }
        }
    }
    if (descriptionLines.length > 0) {
        description = descriptionLines.join("\n").trim();
    }

    return {name, description};
}

/**
 * 按宿主配置变换 Skill frontmatter
 * @param content Skill 文档内容
 * @param hostConfig 宿主配置
 * @returns 变换后的 Skill 文档
 */
export function transformFrontmatter(content: string, hostConfig: HostConfig): string {
    const frontmatterConfig = hostConfig.frontmatter;

    if (frontmatterConfig.mode === "denylist") {
        for (const field of frontmatterConfig.stripFields ?? []) {
            content = content.replace(new RegExp(`^${field}:\\s*.*\\n`, "m"), "");
        }
        return content;
    }

    const frontmatterStart = content.indexOf("---\n");
    if (frontmatterStart !== 0) {
        return content;
    }
    const frontmatterEnd = content.indexOf("\n---", frontmatterStart + 4);
    if (frontmatterEnd === -1) {
        return content;
    }
    const frontmatter = content.slice(frontmatterStart + 4, frontmatterEnd);
    const body = content.slice(frontmatterEnd + 4);
    const {name, description} = extractNameAndDescription(content);

    if (
        frontmatterConfig.descriptionLimit
        && description.length > frontmatterConfig.descriptionLimit
    ) {
        const behavior = frontmatterConfig.descriptionLimitBehavior ?? "error";
        if (behavior === "error") {
            throw new Error(
                `${hostConfig.displayName} description for "${name}" is ${description.length} chars (max ${frontmatterConfig.descriptionLimit}). `
                + `Compress the description in the .tmpl file.`,
            );
        }
        if (behavior === "warn") {
            console.warn(
                `WARNING: ${hostConfig.displayName} description for "${name}" exceeds ${frontmatterConfig.descriptionLimit} chars`,
            );
        }
        // 截断模式只放行长度校验并保留原说明
    }

    const indentedDescription = description.split("\n").map((line) => `  ${line}`).join("\n");
    let newFrontmatter = `---\nname: ${name}\ndescription: |\n${indentedDescription}\n`;

    if (frontmatterConfig.extraFields) {
        for (const [key, value] of Object.entries(frontmatterConfig.extraFields)) {
            if (key !== "name" && key !== "description") {
                newFrontmatter += `${key}: ${value}\n`;
            }
        }
    }

    if (frontmatterConfig.conditionalFields) {
        for (const rule of frontmatterConfig.conditionalFields) {
            const match = Object.entries(rule.if).every(([key, value]) =>
                new RegExp(`^${key}:\\s*${value}`, "m").test(frontmatter),
            );
            if (match) {
                for (const [key, value] of Object.entries(rule.add)) {
                    newFrontmatter += `${key}: ${value}\n`;
                }
            }
        }
    }

    if (frontmatterConfig.keepFields) {
        for (const field of frontmatterConfig.keepFields) {
            if (field === "name" || field === "description") {
                continue;
            }
            const fieldMatch = frontmatter.match(
                new RegExp(`^${field}:(.*(?:\\n(?:[ \\t]+.+))*)`, "m"),
            );
            if (fieldMatch) {
                newFrontmatter += `${field}:${fieldMatch[1]}\n`;
            }
        }
    }

    if (frontmatterConfig.renameFields) {
        for (const [oldName, newName] of Object.entries(frontmatterConfig.renameFields)) {
            const fieldMatch = frontmatter.match(
                new RegExp(`^${oldName}:(.+(?:\\n(?:\\s+.+)*)?)`, "m"),
            );
            if (fieldMatch) {
                newFrontmatter += `${newName}:${fieldMatch[1]}\n`;
            }
        }
    }

    newFrontmatter += "---";
    return newFrontmatter + body;
}

/**
 * 把 Hook 声明转换为外部宿主可读的安全提示
 * @param tmplContent Skill 模板内容
 * @returns 安全提示或空值
 */
export function extractHookSafetyProse(tmplContent: string): string | null {
    if (!tmplContent.match(/^hooks:/m)) {
        return null;
    }

    const matchers: string[] = [];
    const matcherRegex = /matcher:\s*"(\w+)"/g;
    let match: RegExpExecArray | null;
    while ((match = matcherRegex.exec(tmplContent)) !== null) {
        if (!matchers.includes(match[1]!)) {
            matchers.push(match[1]!);
        }
    }

    if (matchers.length === 0) {
        return null;
    }

    const toolDescriptions: Record<string, string> = {
        Bash: "check bash commands for destructive operations (rm -rf, DROP TABLE, force-push, git reset --hard, etc.) before execution",
        Edit: "verify file edits are within the allowed scope boundary before applying",
        Write: "verify file writes are within the allowed scope boundary before applying",
    };

    const safetyChecks = matchers
        .map((tool) => toolDescriptions[tool] ?? `check ${tool} operations for safety`)
        .join(", and ");

    return `> **Safety Advisory:** This skill includes safety checks that ${safetyChecks}. When using this skill, always pause and verify before executing potentially destructive operations. If uncertain about a command's safety, ask the user for confirmation before proceeding.`;
}

// Codex 伴生元数据的短说明长度上限
const OPENAI_SHORT_DESCRIPTION_LIMIT = 120;

/**
 * 把 Skill 说明压缩为 Codex 短说明
 * @param description Skill 说明
 * @returns 单行短说明
 */
export function condenseOpenAIShortDescription(description: string): string {
    const firstParagraph = description.split(/\n\s*\n/)[0] ?? description;
    const collapsed = firstParagraph.replace(/\s+/g, " ").trim();
    if (collapsed.length <= OPENAI_SHORT_DESCRIPTION_LIMIT) {
        return collapsed;
    }

    const truncated = collapsed.slice(0, OPENAI_SHORT_DESCRIPTION_LIMIT - 3);
    const lastSpace = truncated.lastIndexOf(" ");
    const safe = lastSpace > 40 ? truncated.slice(0, lastSpace) : truncated;
    return `${safe}...`;
}

/**
 * 生成 Codex 的 openai.yaml 伴生元数据
 * @param displayName Skill 展示名称
 * @param shortDescription Skill 短说明
 * @returns openai.yaml 内容
 */
export function generateOpenAIYaml(displayName: string, shortDescription: string): string {
    return `interface:
  display_name: ${JSON.stringify(displayName)}
  short_description: ${JSON.stringify(shortDescription)}
  default_prompt: ${JSON.stringify(`Use ${displayName} for this task.`)}
policy:
  allow_implicit_invocation: true
`;
}

/**
 * 把跨 Skill 引用改为外部宿主的安装路径
 * @param content Skill 文档内容
 * @param hostConfig 宿主配置
 * @returns 路径改写后的文档
 */
export function rewriteCrossSkillPaths(content: string, hostConfig: HostConfig): string {
    const plugin = hostConfig.install.plugin;
    if (plugin) {
        const sourceRoot = `$HOME/${hostConfig.globalRoot}/codex-marketplace/plugins/${plugin.name}/skills`;
        return content.replace(
            /\$\{PARAX_ROOT\}\/skills\/([^/\s`]+)\/SKILL\.md/g,
            (_match, skill: string) =>
                `\${PARAX_SKILLS_ROOT:-${sourceRoot}}/${generatedSkillName(skill, hostConfig)}/SKILL.md`,
        );
    }

    const skillsRoot = hostConfig.globalRoot.split("/").slice(0, -1).join("/");
    return content.replace(
        /\$\{PARAX_ROOT\}\/skills\/([^/\s`]+)\/SKILL\.md/g,
        (_match, skill: string) =>
            `\${PARAX_SKILLS_ROOT:-$HOME/${skillsRoot}}/${generatedSkillName(skill, hostConfig)}/SKILL.md`,
    );
}

/**
 * 按宿主配置执行固定路径替换
 * @param content Skill 文档内容
 * @param hostConfig 宿主配置
 * @returns 路径替换后的文档
 */
export function applyPathRewrites(content: string, hostConfig: HostConfig): string {
    let result = content;
    for (const rewrite of hostConfig.pathRewrites) {
        result = result.split(rewrite.from).join(rewrite.to);
    }
    return result;
}
