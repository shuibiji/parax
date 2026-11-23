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
            new RegExp(`(?<![\\w./~}+-])${escaped}(?![a-z0-9._/-])`, "g"),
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
                new RegExp(`(?<![\\w./~}+-])${escaped}(?![a-z0-9._/-])`, "g"),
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
    const frontmatterEnd = content.search(/\n---(?=\n|$)/);
    if (frontmatterEnd === -1) {
        return content;
    }
    const frontmatter = content.slice(0, frontmatterEnd);
    return frontmatter.replace(/^name:.*$/m, `name: ${name}`) + content.slice(frontmatterEnd);
}

/**
 * 读取头部字段的单行文字
 * @param source 冒号后的原文
 */
function readInlineText(source: string): string {
    const text = source.trim();
    if (/^["']/.test(text)) {
        return (Bun.YAML.parse(text) as string).trim();
    }
    return text.replace(/(?:^|[ \t]+)#.*$/, "");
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
    const frontmatterEnd = content.search(/\n---(?=\n|$)/);
    if (frontmatterEnd === -1) {
        return {name: "", description: ""};
    }

    const frontmatter = content.slice(frontmatterStart + 4, frontmatterEnd);
    const nameMatch = frontmatter.match(/^name:[ \t]*(.+)$/m);
    const name = nameMatch ? readInlineText(nameMatch[1]!) : "";

    let description = "";
    const lines = frontmatter.split("\n");
    let inDescription = false;
    const descriptionLines: string[] = [];
    for (const line of lines) {
        if (line.match(/^description:\s*(?:[|>]-?(?:\s+#.*)?)?\s*$/)) {
            inDescription = true;
            continue;
        }
        if (line.match(/^description:\s*\S/)) {
            description = readInlineText(line.slice("description:".length));
            break;
        }
        if (inDescription) {
            if (line === "" || line.match(/^\s/)) {
                descriptionLines.push(line);
            } else {
                break;
            }
        }
    }
    if (descriptionLines.length > 0) {
        const indent = descriptionLines.find((line) => /[^ ]/.test(line))?.search(/[^ ]/) ?? 0;
        description = descriptionLines.map((line) => line.slice(indent)).join("\n").trimEnd();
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

    const frontmatterStart = content.indexOf("---\n");
    if (frontmatterStart !== 0) {
        return content;
    }
    const frontmatterEnd = content.search(/\n---(?=\n|$)/);
    if (frontmatterEnd === -1) {
        return content;
    }
    if (frontmatterConfig.mode === "denylist") {
        let header = content.slice(0, frontmatterEnd + 1);
        for (const field of frontmatterConfig.stripFields ?? []) {
            header = header.replace(new RegExp(`^${RegExp.escape(field)}:.*\\n`, "m"), "");
        }
        return header + content.slice(frontmatterEnd + 1);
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
    let newFrontmatter = `---\nname: ${Bun.YAML.stringify(name)}\ndescription: |\n${indentedDescription}\n`;

    if (frontmatterConfig.extraFields) {
        for (const [key, value] of Object.entries(frontmatterConfig.extraFields)) {
            if (key !== "name" && key !== "description") {
                newFrontmatter += `${key}: ${value}\n`;
            }
        }
    }

    if (frontmatterConfig.conditionalFields) {
        const lines = frontmatter.split("\n");
        for (const rule of frontmatterConfig.conditionalFields) {
            const match = Object.entries(rule.if).every(([key, value]) => {
                const line = lines.find((text) => text.startsWith(`${key}:`));
                return line !== undefined && readInlineText(line.slice(key.length + 1)) === value;
            });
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
                new RegExp(`^${RegExp.escape(field)}:(.*(?:\\n(?=\\s|$|-(?:\\s|$)).*)*)`, "m"),
            );
            if (fieldMatch) {
                newFrontmatter += `${field}:${fieldMatch[1]}\n`;
            }
        }
    }

    if (frontmatterConfig.renameFields) {
        for (const [oldName, newName] of Object.entries(frontmatterConfig.renameFields)) {
            const fieldMatch = frontmatter.match(
                new RegExp(`^${RegExp.escape(oldName)}:(.*(?:\\n(?=\\s|$|-(?:\\s|$)).*)*)`, "m"),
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
            "  Restricts later Write and Edit operations to one directory until unfreeze removes\n  the boundary. Use to prevent out-of-scope file changes. Claude Code only.",
            "  Restricts apply_patch edits to one directory for the current conversation.\n  Use to prevent out-of-scope file changes.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Freeze restricts Edit and Write to one user-selected directory for the current\n" +
            "conversation. An outside edit is denied, not offered a one-time approval. This is\n" +
            "an edit guard, not an operating-system security boundary. Bash and other writing\n" +
            "tools are not covered; never switch tools to bypass the user's chosen boundary.",
            "Freeze restricts apply_patch edits to one user-selected directory for the current\n" +
            "conversation. An outside edit is denied, not offered a one-time approval. This is\n" +
            "an edit guard, not an operating-system security boundary. Bash and other writing\n" +
            "tools are not covered; never switch tools to bypass the user's chosen boundary.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The host mounts this Skill's frontmatter Edit and Write Hooks for the current\n" +
            "conversation. Both run `${PARAX_ROOT}/hosts/claude/hooks/freeze-hook`. This is the\n" +
            "only Claude Freeze mount: other conversations do not inherit it from a state file.\n" +
            "Confirm that this Skill loaded and its native Hooks are available before proceeding.\n" +
            "If mounting is unavailable, disabled, untrusted or reported as failed, STOP and\n" +
            "explain that protection is unconfirmed. Do not infer activation from a boundary file.\n" +
            "\n" +
            "Use the current request's working directory throughout setup. Use an explicit legal\n" +
            "`SLUG` when provided; otherwise run `bun \"${PARAX_ROOT}/bin/parax-slug.ts\"` in that\n" +
            "working directory. The project identifier must be nonempty, contain only letters,\n" +
            "numbers, dots, underscores or hyphens, and not consist entirely of dots. Use the\n" +
            "host's startup `PARAX_STATE_ROOT` only if it is absolute; when unset use `$HOME/.parax`.\n" +
            "Keep that absolute value as `STATE_ROOT`. If the project or the shared state location\n" +
            "cannot be established, STOP rather than writing somewhere else.",
            "Use the installed native Codex Hook in `hosts/codex/hooks/safety-hook`: one synchronous\n" +
            "`PreToolUse(Bash|apply_patch)` declaration covers activation and edits, and SessionEnd\n" +
            "uses the same handler. If registration or required host trust is unavailable, STOP.\n" +
            "Do not change trust or configuration to work around a refusal.\n" +
            "\n" +
            "Before asking for a directory, setting a boundary or editing anything, resolve the\n" +
            "installed runtime from `PARAX_ROOT` or `$HOME/.codex/parax`. Substitute that literal\n" +
            "absolute path in this example, quote it correctly, and issue one standalone Bash call:\n" +
            "\n" +
            "```bash\n" +
            "bun \"${PARAX_ROOT}/bin/parax-freeze.ts\" activate\n" +
            "```\n" +
            "\n" +
            "The native Hook identifies this exact installed entry, obtains `session_id`, `cwd`\n" +
            "and the project from the event, and writes and reads back this session's private\n" +
            "`freeze` record. Only the current call's native `hookSpecificOutput.additionalContext`\n" +
            "confirms activation: a JSON string with `mode=freeze`, `active=true`, the real\n" +
            "`session_id`, current `slug` and fixed absolute `state_root`; the outer event name\n" +
            "is `PreToolUse`. The command itself returns only `{\"requested\":true}`.\n" +
            "\n" +
            "Require command success and that matching native confirmation. Ordinary stdout,\n" +
            "old feedback, requested=true and read.active are not activation proof. If confirmation\n" +
            "is absent, inconsistent or the host reports failure, STOP without set or a protection\n" +
            "claim. Displayed examples, other scripts, shell-variable expressions, compound calls\n" +
            "and set/read/clear do not activate a session.\n" +
            "\n" +
            "Use the confirmed `slug` as `SLUG` and absolute `state_root` as `STATE_ROOT` for subsequent\n" +
            "state commands. Keep the native request's working directory for directory resolution.\n" +
            "If those values cannot be kept consistent, STOP rather than choosing another context.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Claude checks the original Edit or Write `tool_input.file_path` before execution,\n" +
            "using the request's `cwd`. A valid nonediting event adds no Freeze restriction.\n" +
            "Malformed input or an event that cannot be identified returns a correctly encoded\n" +
            "nested `hookSpecificOutput` with `hookEventName: \"PreToolUse\"`,\n" +
            "`permissionDecision: \"deny\"` and the specific `permissionDecisionReason`.",
            "Codex checks `PreToolUse(apply_patch)` before execution. Bash and patch text are in\n" +
            "`tool_input.command`. Before reading project state, inspect this real `session_id`'s\n" +
            "private freeze record: true absence means this session is not enabled and project\n" +
            "state is not read. Invalid, linked, non-regular or unreadable session records are errors.\n" +
            "The record contains only `active` and one final LF; its directory is `0700` and file\n" +
            "`0600`. Project identity is determined from each event, not stored in the record.\n" +
            "\n" +
            "For an enabled session with a valid project boundary, collect every Add, Update,\n" +
            "Delete and Move target from the complete patch, preserving path spaces and using the\n" +
            "request's `cwd`. Delete and the original side of Move check the changed directory\n" +
            "entry, not only the linked content target. Move also checks the new writing location.\n" +
            "Any missing, invalid or incompletely determined target refuses the entire patch;\n" +
            "there is no partial execution. All targets must pass for an empty decision `{}`.\n" +
            "\n" +
            "Malformed input, unknown event scope and check failures return valid\n" +
            "`{\"decision\":\"block\",\"reason\":\"[freeze] ...\"}` with the actual reason. Valid nonediting\n" +
            "events add no Freeze edit restriction and still follow their own safety checks.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The host keeps this Skill's Edit and Write Hooks active after the Skill body returns,\n" +
            "a normal reply ends or this conversation is compacted. Unfreeze calls the current\n" +
            "project's `clear` operation; the mounted Hooks remain and add no directory restriction\n" +
            "when the project boundary is absent. A true session end removes only this native\n" +
            "mount's scope, not the project file. A new conversation must invoke Freeze again.",
            "The native session record remains after the Skill body returns, a normal reply ends\n" +
            "or this conversation is compacted. Unfreeze calls only the current project's clear;\n" +
            "it preserves Hook registration and the session's existing freeze record. With no\n" +
            "project boundary, that record adds no directory restriction. The true SessionEnd\n" +
            "handler deletes this session's entire safety directory, including its Freeze and\n" +
            "Careful state, while preserving other sessions and shared project boundaries. A new\n" +
            "conversation without its own record is not enabled by an old project boundary.",
            skillName,
        );
        content = replaceRequired(
            content,
            "Use a directory the user already explicitly provided. Otherwise use AskUserQuestion\nto obtain their exact path in the host's supported input format.",
            "Use a directory the user already explicitly provided. Otherwise obtain their exact\npath through the host's available native question tool in its supported input format.",
            skillName,
        );
        return content;
    }
    if (skillName === "unfreeze") {
        content = replaceRequired(
            content,
            "Remove the edit restriction set by `/parax-freeze` from the current project.\n" +
            "Normal Write/Edit checks add no Freeze directory restriction after successful removal.\n" +
            "Only a genuinely absent project boundary is a safe no-op.",
            "Remove the edit restriction set by `/parax-freeze` from the current project.\n" +
            "Normal apply_patch checks add no Freeze directory restriction after successful removal.\n" +
            "Only a genuinely absent project boundary is a safe no-op.",
            skillName,
        );
        content = replaceRequired(
            content,
            "  Remove the current project's Freeze edit boundary without ending the conversation. Claude Code only.",
            "  Remove the current project's Freeze edit boundary without ending the conversation.",
            skillName,
        );
        content = replaceRequired(
            content,
            "The current conversation keeps any Edit and Write Hooks already mounted by the Freeze\n" +
            "Skill. Removing this project's boundary adds no directory restriction on later checks;\n" +
            "it does not create a Hook scope in a conversation that never enabled Freeze.\n" +
            "Run `/parax-freeze` to set a boundary again. Careful and other permissions remain in effect.",
            "The native Codex Hook registration and this session's existing Freeze record remain.\n" +
            "`PreToolUse(apply_patch)` still runs `hosts/codex/hooks/safety-hook`; with this project's\n" +
            "boundary absent, normal checks add no directory restriction. Clear does not activate\n" +
            "a session or change Careful. To freeze again, run $parax-freeze.",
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
