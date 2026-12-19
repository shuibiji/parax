/**
 * @fileoverview 定义 OpenAI Codex CLI 宿主配置
 */

import {isAbsolute, join, resolve} from "node:path";
import {hostConfigRoot} from "../lib/routing-write.ts";
import type {HostConfig} from "../scripts/host-config.ts";

// Codex Skill 生成安装和运行时配置
const codex: HostConfig = {
    name: "codex",
    skillPrefix: "$parax-",
    displayName: "OpenAI Codex CLI",
    cliCommand: "codex",
    cliAliases: [],
    defaultModel: "gpt",

    globalRoot: ".codex/parax",
    hostSubdir: ".agents",

    frontmatter: {
        mode: "allowlist",
        keepFields: ["name", "description"],
        descriptionLimit: 1024,
        descriptionLimitBehavior: "error",
    },

    generation: {
        generateMetadata: true,
        metadataFormat: "openai.yaml",
    },

    pathRewrites: [
        {from: "${PARAX_ROOT}", to: "${PARAX_ROOT:-$HOME/.codex/parax}"},
        {from: ".claude/skills", to: ".agents/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],
    toolRewrites: {},

    runtimeRoot: {
        // 安装时将声明的运行时资源复制到持久目录
        globalSymlinks: ["assets", "bin", "hosts", "lib", "docs", "scripts", "skills", "package.json", "PARAX.md", "CHANGELOG.md"],
    },

    install: {
        prefixable: true,
        globalSkillRoot: ".codex/skills",
        linkingStrategy: "symlink-generated",
    },

    coAuthorTrailer: "Co-Authored-By: OpenAI Codex <noreply@openai.com>",
};

/**
 * 优先使用显式技能目录，否则在 Codex 配置目录下发现技能
 * @param home 已解析的 Codex 配置目录，探测时按需读取
 */
export function codexSkillsRoot(home?: string): string {
    const root = process.env.PARAX_SKILLS_ROOT?.trim() || join(home ?? hostConfigRoot("codex"), "skills");
    if (!isAbsolute(root)) {
        throw new Error(`PARAX_SKILLS_ROOT must be an absolute path: ${root}`);
    }
    return resolve(root);
}

export default codex;
