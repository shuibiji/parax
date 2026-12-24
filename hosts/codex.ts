/**
 * @fileoverview 定义 OpenAI Codex CLI 宿主配置
 */

import {CODEX_METADATA_FILE, type HostConfig, RUNTIME_ASSETS} from "../scripts/host-config.ts";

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
        metadataFormat: CODEX_METADATA_FILE,
    },

    pathRewrites: [
        {from: "${PARAX_ROOT}", to: "${PARAX_ROOT:-$HOME/.codex/parax}"},
        {from: ".claude/skills", to: ".agents/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],
    toolRewrites: {},

    runtimeRoot: {
        // 安装时将声明的运行时资源复制到持久目录
        globalSymlinks: [...RUNTIME_ASSETS],
    },

    install: {
        prefixable: true,
        globalSkillRoot: ".codex/skills",
        linkingStrategy: "symlink-generated",
    },

    coAuthorTrailer: "Co-Authored-By: OpenAI Codex <noreply@openai.com>",
};

export default codex;
