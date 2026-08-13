/**
 * @fileoverview 外宿主文档变换:把渲染好的技能改造成目标宿主认识的样子。
 *
 * Claude 是基准宿主,产物原样落在 skills/ 里;其他宿主(Codex 等)各有规矩:
 * frontmatter 只认部分字段、需要伴生元数据文件(openai.yaml)、路径变量不同。
 * 这里集中放"按宿主配置变换内容"的纯函数,构建器(gen-skill-docs.ts)在给
 * 非 claude 宿主构建时逐个调用,产物写进宿主自己的生成目录(hostSubdir),
 * 绝不覆盖 skills/ 下的正式产物。
 *
 * 消费方:scripts/gen-skill-docs.ts、setup.ts(经构建产物)、测试。
 */
import type {HostConfig} from "./host-config.ts";

/** 外宿主的技能名:统一带 parax- 前缀(装进宿主的技能目录后仍认得出归属)。 */
export function externalSkillName(skillDir: string): string {
    if (skillDir.startsWith("parax-")) {
        return skillDir;
    }
    return `parax-${skillDir}`;
}

/** 从 frontmatter 提取 name 与 description(容忍 `description: |` 多行块)。 */
export function extractNameAndDescription(content: string): { name: string; description: string } {
    const fmStart = content.indexOf("---\n");
    if (fmStart !== 0) {
        return {name: "", description: ""};
    }
    const fmEnd = content.indexOf("\n---", fmStart + 4);
    if (fmEnd === -1) {
        return {name: "", description: ""};
    }

    const frontmatter = content.slice(fmStart + 4, fmEnd);
    const nameMatch = frontmatter.match(/^name:\s*(.+)$/m);
    const name = nameMatch ? nameMatch[1]!.trim() : "";

    let description = "";
    const lines = frontmatter.split("\n");
    let inDescription = false;
    const descLines: string[] = [];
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
                descLines.push(line.replace(/^ {2}/, ""));
            } else {
                break;
            }
        }
    }
    if (descLines.length > 0) {
        description = descLines.join("\n").trim();
    }

    return {name, description};
}

/**
 * 按宿主配置变换 frontmatter。
 * denylist:剥掉 stripFields,其余原样;
 * allowlist:只留 name + description(+ keepFields/extraFields/conditional/rename),
 * 并执行 description 长度限制(超限按 behavior:error 抛、warn 打警告、truncate 放行)。
 */
export function transformFrontmatter(content: string, hostConfig: HostConfig): string {
    const fm = hostConfig.frontmatter;

    if (fm.mode === "denylist") {
        for (const field of fm.stripFields ?? []) {
            content = content.replace(new RegExp(`^${field}:\\s*.*\\n`, "m"), "");
        }
        return content;
    }

    const fmStart = content.indexOf("---\n");
    if (fmStart !== 0) {
        return content;
    }
    const fmEnd = content.indexOf("\n---", fmStart + 4);
    if (fmEnd === -1) {
        return content;
    }
    const frontmatter = content.slice(fmStart + 4, fmEnd);
    const body = content.slice(fmEnd + 4);
    const {name, description} = extractNameAndDescription(content);

    if (fm.descriptionLimit && description.length > fm.descriptionLimit) {
        const behavior = fm.descriptionLimitBehavior ?? "error";
        if (behavior === "error") {
            throw new Error(
                `${hostConfig.displayName} description for "${name}" is ${description.length} chars (max ${fm.descriptionLimit}). ` +
                    `Compress the description in the .tmpl file.`,
            );
        }
        if (behavior === "warn") {
            console.warn(`WARNING: ${hostConfig.displayName} description for "${name}" exceeds ${fm.descriptionLimit} chars`);
        }
        // 'truncate' — 原样放行(与参照实现一致:限长只作用于校验,不真剪文本)
    }

    const indentedDesc = description.split("\n").map((l) => `  ${l}`).join("\n");
    let newFm = `---\nname: ${name}\ndescription: |\n${indentedDesc}\n`;

    if (fm.extraFields) {
        for (const [key, value] of Object.entries(fm.extraFields)) {
            if (key !== "name" && key !== "description") {
                newFm += `${key}: ${value}\n`;
            }
        }
    }

    if (fm.conditionalFields) {
        for (const rule of fm.conditionalFields) {
            const match = Object.entries(rule.if).every(([k, v]) =>
                new RegExp(`^${k}:\\s*${v}`, "m").test(frontmatter),
            );
            if (match) {
                for (const [key, value] of Object.entries(rule.add)) {
                    newFm += `${key}: ${value}\n`;
                }
            }
        }
    }

    if (fm.keepFields) {
        for (const field of fm.keepFields) {
            if (field === "name" || field === "description") {
                continue;
            }
            const fieldMatch = frontmatter.match(new RegExp(`^${field}:(.*(?:\\n(?:[ \\t]+.+))*)`, "m"));
            if (fieldMatch) {
                newFm += `${field}:${fieldMatch[1]}\n`;
            }
        }
    }

    if (fm.renameFields) {
        for (const [oldName, newName] of Object.entries(fm.renameFields)) {
            const fieldMatch = frontmatter.match(new RegExp(`^${oldName}:(.+(?:\\n(?:\\s+.+)*)?)`, "m"));
            if (fieldMatch) {
                newFm += `${newName}:${fieldMatch[1]}\n`;
            }
        }
    }

    newFm += "---";
    return newFm + body;
}

/**
 * 从模板 frontmatter 的 hooks 声明提炼一段安全提示散文。
 * 外宿主没有 Claude 的 hook 机制,frontmatter 变换会把 hooks 字段剥掉——安全
 * 语义不能跟着蒸发,改成正文开头的一段人读提示。无 hooks 声明返回 null。
 */
export function extractHookSafetyProse(tmplContent: string): string | null {
    if (!tmplContent.match(/^hooks:/m)) {
        return null;
    }

    const matchers: string[] = [];
    const matcherRegex = /matcher:\s*"(\w+)"/g;
    let m;
    while ((m = matcherRegex.exec(tmplContent)) !== null) {
        if (!matchers.includes(m[1]!)) {
            matchers.push(m[1]!);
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
        .map((t) => toolDescriptions[t] ?? `check ${t} operations for safety`)
        .join(", and ");

    return `> **Safety Advisory:** This skill includes safety checks that ${safetyChecks}. When using this skill, always pause and verify before executing potentially destructive operations. If uncertain about a command's safety, ask the user for confirmation before proceeding.`;
}

const OPENAI_SHORT_DESCRIPTION_LIMIT = 120;

/** openai.yaml 的短描述:取 description 第一段压成单行,超 120 字在词边界截断。 */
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

/** Codex 伴生元数据文件 openai.yaml 的内容。 */
export function generateOpenAIYaml(displayName: string, shortDescription: string): string {
    return `interface:
  display_name: ${JSON.stringify(displayName)}
  short_description: ${JSON.stringify(shortDescription)}
  default_prompt: ${JSON.stringify(`Use ${displayName} for this task.`)}
policy:
  allow_implicit_invocation: true
`;
}

/** 把跨技能 SKILL.md 引用改成宿主实际安装的同级技能目录。 */
export function rewriteCrossSkillPaths(content: string, hostConfig: HostConfig): string {
    const skillsRoot = hostConfig.globalRoot.split("/").slice(0, -1).join("/");
    return content.replace(
        /\$\{PARAX_ROOT\}\/skills\/([^/\s`]+)\/SKILL\.md/g,
        (_match, skill: string) =>
            `\${PARAX_SKILLS_ROOT:-$HOME/${skillsRoot}}/${externalSkillName(skill)}/SKILL.md`,
    );
}

/** 按宿主配置做字面路径替换(顺序执行,replaceAll)。工具名替换由构建器渲染时做。 */
export function applyPathRewrites(content: string, hostConfig: HostConfig): string {
    let result = content;
    for (const rewrite of hostConfig.pathRewrites) {
        result = result.split(rewrite.from).join(rewrite.to);
    }
    return result;
}
