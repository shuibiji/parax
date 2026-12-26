/**
 * @fileoverview 按宿主要求变换 Skill 文档和伴生元数据
 */

import type * as hosts from "../hosts";
import type {HostConfig} from "./host-config.ts";

/**
 * 只在改写宿主文档时加载配置，提取索引摘要时无需宿主模块
 * @param name 文档所属宿主
 */
function hostConfigForDocs(name: string): HostConfig {
    const {getHostConfig}: typeof hosts = require("../hosts");
    return getHostConfig(name);
}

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
 * 匹配独立的 Skill 调用，跳过脚本名和路径
 * @param skillNames 内部 Skill 名称
 */
export function skillInvocationPattern(skillNames: readonly string[]): RegExp {
    const names = skillNames.map((name) => RegExp.escape(name)).join("|");
    return new RegExp(`(?<![\\w./~}+-])(/parax[:-]|\\$parax-)(${names})(?![\\w/-]|\\.\\w)`, "g");
}

/**
 * 将 Claude 插件和技能中的命令指向本机运行时
 * @param source 技能内容或插件命令
 * @param runtime 持久运行时根目录
 * @param platform 运行平台
 */
export function claudeRuntimePaths(source: string, runtime: string, platform = process.platform): string {
    if (platform === "win32") {
        source = source.replace(/"\$\{PARAX_ROOT\}"(\/hooks\/claude\/[\w-]+-hook)/g, '"${PARAX_ROOT}$1.cmd"');
        runtime = runtime.replaceAll("\\", "/");
    }
    return source.replaceAll("${PARAX_ROOT}", () => runtime);
}

/**
 * 将 Claude Skill 调用改写为本地插件命名空间
 * @param content 待改写文档
 * @param skillNames 内部 Skill 名称
 */
export function rewriteClaudeSkillInvocations(content: string, skillNames: readonly string[]): string {
    const {skillPrefix} = hostConfigForDocs("claude");
    return content.replace(skillInvocationPattern(skillNames), (_match, _prefix, skill) => skillPrefix + skill);
}

/**
 * 将 Codex Skill 调用改写为带前缀的美元语法
 * @param content 待改写文档
 * @param skillNames 内部 Skill 名称
 */
export function rewriteCodexSkillInvocations(content: string, skillNames: readonly string[]): string {
    const {skillPrefix} = hostConfigForDocs("codex");
    return content.replace(skillInvocationPattern(skillNames), (_match, _prefix, skill) => skillPrefix + skill);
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
    const close = /\n---[ \t]*(?=\n|$)/.exec(content);
    if (!close) {
        return content;
    }
    const frontmatter = content.slice(0, close.index);
    return frontmatter.replace(/^name:.*$/m, `name: ${name}`) + content.slice(close.index);
}

/**
 * 从文档 frontmatter 提取名称和说明
 * @param content Skill 文档内容
 * @returns 名称和说明
 */
export function extractNameAndDescription(content: string): {name: string; description: string} {
    if (!content.startsWith("---\n")) {
        return {name: "", description: ""};
    }
    const close = /\n---[ \t]*(?=\n|$)/.exec(content);
    if (!close) {
        return {name: "", description: ""};
    }

    const parsed = Bun.YAML.parse(content.slice(4, close.index));
    const fields = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    const name = typeof fields.name === "string" ? fields.name.trim() : "";
    const rawDescription = typeof fields.description === "string" ? fields.description : "";
    const description = rawDescription.trim() === "" ? "" : rawDescription.trimEnd();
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

    if (!content.startsWith("---\n")) {
        return content;
    }
    const close = /\n---[ \t]*(?=\n|$)/.exec(content);
    if (!close) {
        return content;
    }
    if (frontmatterConfig.mode === "denylist") {
        let header = content.slice(0, close.index + 1);
        for (const field of frontmatterConfig.stripFields ?? []) {
            header = header.replace(new RegExp(`^${RegExp.escape(field)}:.*\\n`, "m"), "");
        }
        return header + content.slice(close.index + 1);
    }

    const frontmatter = content.slice(4, close.index);
    const body = content.slice(close.index + close[0].length);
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
    let newFrontmatter = `---\nname: ${Bun.YAML.stringify(name)}\ndescription: |\n${indentedDescription}\n`;

    if (frontmatterConfig.keepFields) {
        for (const field of frontmatterConfig.keepFields) {
            if (field === "name" || field === "description") {
                continue;
            }
            const fieldMatch = frontmatter.match(
                new RegExp(`^${RegExp.escape(field)}:(.*(?:\\n(?=\\s|$|-(?:\\s|$)).*)*)`, "m"),
            );
            if (fieldMatch) {
                newFrontmatter += `${field}:${fieldMatch[1]}\n`;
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
    const {globalRoot} = hostConfigForDocs("codex");
    if (skillName === "careful") {
        content = replaceRequired(
            content,
            "The host mounts this Skill's frontmatter `PreToolUse(Bash)` hook for the current\n" +
            "conversation, including Bash calls after this Skill returns. It runs\n" +
            "`${PARAX_ROOT}/hooks/claude/careful-hook`, whose TypeScript entry calls the shared\n" +
            "`lib/safety/careful.ts` rules. Other Skill calls do not activate Careful.\n" +
            "\n" +
            "Confirm that the host loaded this Skill and mounted its Hook before saying protection\n" +
            "is active. If loading or mounting is unavailable or unconfirmed, explain that limit\n" +
            "and preserve the user's original task. After confirmed activation, briefly explain\n" +
            "the scope and return to that task. The host ends the Hook's scope with the conversation.",
            "Use the installed native Codex `PreToolUse(Bash)` and `SessionEnd` Hook in\n" +
            "`hooks/codex/safety-hook`. Resolve the installed runtime directory from\n" +
            "`PARAX_ROOT`, or `$HOME/" + globalRoot + "` when unset. Substitute its literal absolute path\n" +
            "in this example, quote the path when needed, and issue one standalone Bash call:\n" +
            "\n" +
            "```bash\n" +
            "bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-enable\n" +
            "```\n" +
            "\n" +
            "The Hook writes this session's activation and returns the current\n" +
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
            "Claude adds no restriction for PASS, asks for MEDIUM and denies HIGH. Empty input\n" +
            "passes; malformed nonempty input prompts for approval. If a check fails, report\n" +
            "what failed. Approval applies only to the current command; rejection or silence\n" +
            "leaves it unexecuted. Protection stays active.",
            "Codex lets PASS proceed and blocks HIGH without an approval token. Empty,\n" +
            "malformed or unidentifiable native events block without a token. Report the\n" +
            "failed check and obtain accurate input before trying again.\n" +
            "\n" +
            "For MEDIUM, show the exact command and the Hook's reason. Wait for explicit user\n" +
            "approval; rejection or silence means no approval call and no retry. After approval,\n" +
            "run the standalone `careful-approve <token>` command returned by the Hook, then\n" +
            "retry the original command unchanged once. The Hook checks it again: HIGH still\n" +
            "blocks, and a matching approval is consumed once for MEDIUM or PASS. Other commands\n" +
            "do not consume that approval. Protection stays active.",
            skillName,
        );
        return content;
    }
    if (skillName === "freeze") {
        content = replaceRequired(
            content,
            "  Restricts Write and Edit on Claude and write_file and edit_file on AGY to one directory.\n" +
            "  Use to prevent out-of-scope file changes.",
            "  Restricts apply_patch edits to one directory for the current conversation.\n" +
            "  Use to prevent out-of-scope file changes.",
            skillName,
        );
        content = replaceRequired(
            content,
            "On Claude it restricts Edit and Write.",
            "On Codex it restricts apply_patch.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Confirm that the host mounted this Skill's Edit and Write Hooks before asking for a\n" +
            "directory. If the mount is missing, untrusted or failed, stop and report it. A saved\n" +
            "project boundary alone does not activate a conversation.\n" +
            "\n" +
            "If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax` as `STATE_ROOT`.\n" +
            "Otherwise, require an absolute path and use it as `STATE_ROOT`.",
            "Use the trusted native `PreToolUse(Bash|apply_patch)` Hook in\n" +
            "`hooks/codex/safety-hook`. Before asking for a directory, substitute the\n" +
            "literal absolute installation path from `PARAX_ROOT` or `$HOME/" + globalRoot + "` and\n" +
            "issue one standalone Bash call:\n" +
            "\n" +
            "```bash\n" +
            "bun \"${PARAX_ROOT}/bin/parax-freeze.ts\" activate\n" +
            "```\n" +
            "\n" +
            "If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax` at startup.\n" +
            "A nonempty value must be absolute.\n" +
            "Require exit zero and this call's native `hookSpecificOutput.additionalContext`\n" +
            "receipt for Freeze, active=true, the current session, project and absolute state root.\n" +
            "Use the confirmed `slug` as `SLUG` and `state_root` as `STATE_ROOT` in the request\n" +
            "directory. Reject an empty or relative `state_root`. Ordinary stdout or an old receipt\n" +
            "does not confirm activation. Stop before set if registration, trust or confirmation fails.",
            skillName,
        );
        content = replaceRequired(
            content,
            "If no directory was supplied, use AskUserQuestion to obtain the user's exact path.",
            "If no directory was supplied, use the host's available native question tool to obtain the user's exact path.",
            skillName,
        );
        content = replaceRequired(
            content,
            "For this set, use the legal explicit `SLUG` if supplied. Otherwise, after the user\n" +
            "selects a directory, run `PARAX_STATE_ROOT=\"$STATE_ROOT\" bun \"${PARAX_ROOT}/bin/parax-slug.ts\"`\n" +
            "in the request directory. Use its output as `SLUG` for set and any failure inspection.",
            "Keep the project and state root from the native receipt for set and any failure inspection.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The mounted Hooks last through replies and compaction until the conversation ends.",
            "PreToolUse(apply_patch) checks the entire patch, including both sides of a move.\n" +
            "File headers outside update content and move headers accept surrounding whitespace;\n" +
            "leading spaces within update content are significant. `[freeze]` identifies an\n" +
            "outside target; `[parax]` identifies shared event or check failures. Report startup\n" +
            "and cleanup errors from stderr. SessionEnd removes this session's safety records,\n" +
            "including Careful, and preserves shared project boundaries.",
            skillName,
        );
        return content;
    }
    if (skillName === "unfreeze") {
        content = replaceRequired(
            content,
            "On Claude: Normal Write/Edit checks add no directory restriction while the boundary is absent.",
            "On Codex: Normal apply_patch checks add no directory restriction while the boundary is absent.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The current conversation keeps any Edit and Write Hooks mounted by Freeze.",
            "The native registration in `hooks/codex/safety-hook` and this session's existing Freeze record remain.",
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
    const firstParagraph = description.trimStart().split(/\n\s*\n/)[0] ?? description;
    const collapsed = firstParagraph.replace(/\s+/g, " ").trim();
    const characters = [...collapsed];
    if (characters.length < OPENAI_SHORT_DESCRIPTION_MIN) {
        throw new Error(
            `Codex short description must be at least ${OPENAI_SHORT_DESCRIPTION_MIN} characters after normalization`,
        );
    }
    if (characters.length <= OPENAI_SHORT_DESCRIPTION_MAX) {
        return collapsed;
    }

    const truncated = characters.slice(0, OPENAI_SHORT_DESCRIPTION_MAX - 3);
    const lastSpace = truncated.lastIndexOf(" ");
    const safe = lastSpace + 1 >= OPENAI_SHORT_DESCRIPTION_MIN
        ? truncated.slice(0, lastSpace)
        : truncated;
    return `${safe.join("")}...`;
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
        /\$\{PARAX_ROOT\}\/skills\/([^/\s`]+)\/SKILL\.md(?![\w/~-]|\.\w)/g,
        (_match, skill: string) =>
            `\${PARAX_SKILLS_ROOT:-$HOME/${skillsRoot}}/${generatedSkillName(skill, hostConfig)}/SKILL.md`,
    );
}

// 外审禁读清单把仓库顶层目录与元数据并列，保留这两处原文
export const CLAUDE_SKILL_INSTALL_PATH = /\.claude\/skills(?!\/(?:`, or `| or )agents\/openai\.yaml)/g;

/**
 * 按宿主配置执行固定路径替换
 * @param content Skill 文档内容
 * @param hostConfig 宿主配置
 * @returns 路径替换后的文档
 */
export function applyPathRewrites(content: string, hostConfig: HostConfig): string {
    let result = content;
    for (const rewrite of hostConfig.pathRewrites) {
        const from = rewrite.from === ".claude/skills" ? CLAUDE_SKILL_INSTALL_PATH : rewrite.from;
        result = result.replaceAll(from, () => rewrite.to);
    }
    // 宿主规则只改模板路径，最后再填入实际安装目录
    const installed = hostConfig.name === "codex" && process.env.PARAX_CODEX_INSTALL_SKILLS_ROOT;
    if (installed) {
        result = result.replaceAll(`\${PARAX_SKILLS_ROOT:-$HOME/${hostConfig.install.globalSkillRoot}}`,
            () => `\${PARAX_SKILLS_ROOT:-${installed}}`);
    }
    return result;
}
