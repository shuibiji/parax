/**
 * @fileoverview 定义 OpenAI Codex CLI 宿主配置
 */

import {CODEX_METADATA_FILE, type HostConfig, RUNTIME_ASSETS} from "../scripts/host-config.ts";

// Codex 持久运行时目录
const globalRoot = ".parax/runtimes/codex";

// Codex Skill 生成安装和运行时配置
const codex: HostConfig = {
    name: "codex",
    skillPrefix: "$parax-",
    displayName: "OpenAI Codex CLI",
    cliCommand: "codex",
    defaultModel: "gpt",

    globalRoot,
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
        {from: "${PARAX_ROOT}", to: `\${PARAX_ROOT:-$HOME/${globalRoot}}`},
        {from: ".claude/skills", to: ".agents/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],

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
