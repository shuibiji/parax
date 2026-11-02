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
    return hostConfig.install.prefixable
        ? externalSkillName(skillDir)
        : skillDir;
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
    const ordered = [...skillNames].sort((left, right) => right.length - left.length);
    for (const skillName of ordered) {
        const current = `/${externalSkillName(skillName)}`;
        const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        content = content.replace(
            new RegExp(`${escaped}(?![a-z0-9._/-])`, "g"),
            `/parax:${skillName}`,
        );
    }
    return content;
}

/**
 * 将 Codex Skill 调用改写为带前缀的美元语法
 * @param content 待改写文档
 * @param skillNames 内部 Skill 名称
 * @returns 使用 Codex Skill 调用语法的文档
 */
export function rewriteCodexSkillInvocations(
    content: string,
    skillNames: readonly string[],
): string {
    const ordered = [...skillNames].sort((left, right) => right.length - left.length);
    for (const skillName of ordered) {
        for (const current of [
            `/${externalSkillName(skillName)}`,
            `/parax:${skillName}`,
        ]) {
            const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            content = content.replace(
                new RegExp(`${escaped}(?![a-z0-9._/-])`, "g"),
                `$${externalSkillName(skillName)}`,
            );
        }
    }
    return content;
}

/**
 * 改写 Skill frontmatter 中的宿主名称
 * @param content Skill 文档内容
 * @param name 宿主使用的 Skill 名称
 * @returns 名称完成改写的文档
 */
export function rewriteSkillFrontmatterName(content: string, name: string): string {
    if (!content.startsWith("---\n")) {
        return content;
    }
    const frontmatterEnd = content.indexOf("\n---", 4);
    if (frontmatterEnd === -1) {
        return content;
    }
    const frontmatter = content.slice(0, frontmatterEnd);
    if (!/^name:\s*.+$/m.test(frontmatter)) {
        return content;
    }
    return frontmatter.replace(/^name:\s*.+$/m, `name: ${name}`) + content.slice(frontmatterEnd);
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
    const nameMatch = frontmatter.match(/^name:[ \t]*(.+)$/m);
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
        console.warn(
            `WARNING: ${hostConfig.displayName} description for "${name}" exceeds ${frontmatterConfig.descriptionLimit} chars`,
        );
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
                new RegExp(`^${oldName}:(.*(?:\\n(?:[ \\t]+.+))*)`, "m"),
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
 * 替换唯一且必须存在的宿主改写锚点
 * @param content 待改写文档
 * @param before 原始锚点
 * @param after 替换内容
 * @param skillName Skill 名称
 * @returns 完成替换的文档
 */
function replaceRequired(
    content: string,
    before: string,
    after: string,
    skillName: string,
): string {
    const first = content.indexOf(before);
    if (first === -1) {
        throw new Error(`missing Codex safety rewrite anchor in ${skillName}`);
    }
    if (content.indexOf(before, first + before.length) !== -1) {
        throw new Error(`duplicate Codex safety rewrite anchor in ${skillName}`);
    }
    return content.slice(0, first) + after + content.slice(first + before.length);
}

/**
 * 将安全 Skill 改写为 Codex Hook 的真实执行方式
 * @param content 已解析模板内容
 * @param skillName 内部 Skill 名称
 * @returns 按宿主改写后的 Skill 内容
 */
export function rewriteCodexSafetySkill(content: string, skillName: string): string {
    if (skillName === "careful") {
        content = replaceRequired(
            content,
            " Use for extra command safety. Claude Code only.",
            " Use for extra command safety.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The host mounts this Skill's frontmatter `PreToolUse(Bash)` hook for the current\n" +
            "conversation, including Bash calls after this Skill returns. It runs\n" +
            "`${PARAX_ROOT}/hosts/claude/hooks/careful-hook`, whose TypeScript entry calls the shared\n" +
            "`lib/careful-policy.ts` rules. Other Skill calls do not activate Careful.\n" +
            "\n" +
            "Confirm that the host loaded this Skill and mounted its Hook before saying protection\n" +
            "is active. If loading or mounting is unavailable or unconfirmed, explain that limit\n" +
            "and preserve the user's original task. After confirmed activation, briefly explain\n" +
            "the scope and return to that task. The host ends the Hook's scope with the conversation.",
            "Use the installed native Codex `PreToolUse(Bash)` and `SessionEnd` Hook in\n" +
            "`hosts/codex/hooks/safety-hook`. Resolve the installed runtime directory from\n" +
            "`PARAX_ROOT`, or `$HOME/.codex/parax` when unset. Substitute its literal absolute path\n" +
            "in this example, quote the path when needed, and issue one standalone Bash call:\n" +
            "\n" +
            "```bash\n" +
            "bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-enable\n" +
            "```\n" +
            "\n" +
            "The Hook writes and reads back this session's activation and returns the current\n" +
            "receipt through native `hookSpecificOutput.additionalContext`: `mode=careful`,\n" +
            "`active=true`, and the current `session_id`. Only that receipt confirms activation.\n" +
            "CLI exit 0, `activation requested`, ordinary stdout or an earlier receipt does not.\n" +
            "Only the installed entry's complete standalone call is a control request, not a\n" +
            "shell-variable expression, printed example, different script or compound command.\n" +
            "\n" +
            "If the Hook is missing, untrusted or the receipt is absent, explain that protection\n" +
            "is unconfirmed and preserve the original task. After confirmation, state the scope\n" +
            "and return to that task. No project identity is required for activation. SessionEnd\n" +
            "removes only the current session's safety state, including its Freeze activation\n" +
            "record, while preserving other sessions and project edit boundaries. Report state\n" +
            "read, write or cleanup failures without claiming activation, approval or cleanup.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Claude receives `{}` for PASS. MEDIUM and HIGH return `hookSpecificOutput` with\n" +
            "`hookEventName: \"PreToolUse\"`, `permissionDecision: \"ask\"` or `\"deny\"`, and a correctly\n" +
            "JSON-encoded `permissionDecisionReason` containing the specific reason. A MEDIUM\n" +
            "approval concerns only this command; rejection or no answer leaves it unexecuted.\n" +
            "Protection stays active after any of these decisions.",
            "Codex receives `{}` for PASS and `{\"decision\":\"block\",\"reason\":\"[careful] ...\"}`\n" +
            "for MEDIUM or HIGH. HIGH is refused and does not issue an approval token.\n" +
            "\n" +
            "For MEDIUM with an exact command available, the Hook stores that command and a\n" +
            "one-time approval token. Show the exact command and reason, then wait for the user's\n" +
            "explicit approval. Rejection or no answer means no approval command and no retry.\n" +
            "Only after approval, run the exact standalone `careful-approve <token>` invocation\n" +
            "returned by the Hook from the installed `bin/parax-codex-safety.ts` entry. Its success\n" +
            "output is only a control request. A token must match this session's current pending\n" +
            "record. Retry the original command unchanged once; the Hook classifies it again.\n" +
            "\n" +
            "HIGH still blocks any approved retry. MEDIUM consumes approval only when the pending\n" +
            "token, approved token and full command match. If that same command becomes PASS,\n" +
            "consume its matching approval and pending record as well. Other ordinary commands\n" +
            "do not consume an unrelated approval. Later commands receive normal checks.\n" +
            "\n" +
            "If a failed check cannot recover the exact command, block with the limitation and\n" +
            "issue no token; obtain accurate input and check again. Never invent a command,\n" +
            "receipt, session path or token. Protection remains active after refusal or approval.",
            skillName,
        );
        return content;
    }
    if (skillName === "freeze") {
        content = replaceRequired(
            content,
            "  the boundary. Use to prevent out-of-scope file changes. Claude Code only.",
            "  the boundary. Use to prevent out-of-scope file changes.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The plugin-level hook registered in `hooks/hooks.json` fires on every Write/Edit,\n" +
            "including later turns after this skill finishes:\n" +
            "`PreToolUse(Write|Edit)` → `${PARAX_ROOT}/hosts/claude/hooks/freeze-hook` →\n" +
            "`hosts/claude/hooks/freeze-hook.ts checkFreeze()`.",
            "The user-level Hook installed in `~/.codex/hooks.json` fires on every Codex `apply_patch` edit, including later turns after this Skill finishes:\n" +
            "`PreToolUse(apply_patch)` → `${PARAX_ROOT}/hosts/codex/hooks/safety-hook` → shared freeze-boundary policy.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Enforcement rules (checkFreeze, hosts/claude/hooks/freeze-hook.ts):",
            "Enforcement rules (`hosts/codex/hooks/safety-hook`):",
            skillName,
        );
        return content;
    }
    if (skillName === "unfreeze") {
        content = replaceRequired(
            content,
            "  and no active freeze is a safe no-op. Claude Code only.",
            "  and no active freeze is a safe no-op.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The plugin-level freeze hook remains registered through\n" +
            "`hooks/hooks.json`; with no state file it allows every path (PASS). To re-freeze,\n" +
            "run `/freeze` again.\n\n" +
            "The enforcement chain: PreToolUse(Write|Edit) → `hosts/claude/hooks/freeze-hook` →\n" +
            "`hosts/claude/hooks/freeze-hook.ts checkFreeze()`. Unfreeze removes the state file; the hook's\n" +
            "existing logic handles \"no state = no restriction\" without any change.",
            "The user-level Codex Hook remains registered through `~/.codex/hooks.json`; " +
            "with no state file it allows every edit. To freeze again, run $parax-freeze.\n\n" +
            "The enforcement chain is `PreToolUse(apply_patch)` → `hosts/codex/hooks/safety-hook` → shared freeze-boundary policy. " +
            "Unfreeze removes the state file, and no state means no restriction.",
            skillName,
        );
    }
    return content;
}

// Codex 展示名称中的固定品牌和缩写
const OPENAI_DISPLAY_TERMS = new Map([
    ["parax", "ParaX"],
    ["bdd", "BDD"],
    ["html", "HTML"],
    ["qa", "QA"],
    ["tdd", "TDD"],
    ["ux", "UX"],
]);

// Codex 伴生元数据的短说明长度范围
const OPENAI_SHORT_DESCRIPTION_MIN = 25;
const OPENAI_SHORT_DESCRIPTION_MAX = 64;

/**
 * 把 Skill 名称转换为 Codex 展示名称
 * @param skillName Skill 调用名称
 * @returns Codex 展示名称
 */
export function formatOpenAIDisplayName(skillName: string): string {
    return skillName
        .split("-")
        .filter(Boolean)
        .map((part) => OPENAI_DISPLAY_TERMS.get(part.toLowerCase())
            ?? `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
        .join(" ");
}

/**
 * 把 Skill 说明压缩为 Codex 短说明
 * @param description Skill 说明
 * @returns 符合 Codex 长度要求的单行短说明
 */
export function condenseOpenAIShortDescription(description: string): string {
    const firstParagraph = description.split(/\n\s*\n/)[0] ?? description;
    const collapsed = firstParagraph.replace(/\s+/g, " ").trim();
    if (collapsed.length < OPENAI_SHORT_DESCRIPTION_MIN) {
        throw new Error(
            `Codex short description must be at least ${OPENAI_SHORT_DESCRIPTION_MIN} characters after normalization`,
        );
    }
    if (collapsed.length <= OPENAI_SHORT_DESCRIPTION_MAX) {
        return collapsed;
    }

    const truncated = collapsed.slice(0, OPENAI_SHORT_DESCRIPTION_MAX - 3);
    const lastSpace = truncated.lastIndexOf(" ");
    const safe = lastSpace >= OPENAI_SHORT_DESCRIPTION_MIN
        ? truncated.slice(0, lastSpace)
        : truncated;
    return `${safe.trimEnd()}...`;
}

/**
 * 生成 Codex 的 openai.yaml 伴生元数据
 * @param displayName Skill 展示名称
 * @param invocationName Skill 调用名称
 * @param shortDescription Skill 短说明
 * @returns openai.yaml 内容
 */
export function generateOpenAIYaml(
    displayName: string,
    invocationName: string,
    shortDescription: string,
): string {
    return `interface:
  display_name: ${JSON.stringify(displayName)}
  short_description: ${JSON.stringify(shortDescription)}
  default_prompt: ${JSON.stringify(`Use $${invocationName} for this task.`)}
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
    const skillsRoot = hostConfig.install.globalSkillRoot
        ?? hostConfig.globalRoot.split("/").slice(0, -1).join("/");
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
