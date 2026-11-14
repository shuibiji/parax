/**
 * @fileoverview 定义 OpenAI Codex CLI 宿主配置
 */

import type {HostConfig} from "../scripts/host-config.ts";

// Codex Skill 生成安装和运行时配置
const codex: HostConfig = {
    name: "codex",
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
        // 跳过会在 Codex 内递归调用 Codex 的 Skill
        skipSkills: ["codex"],
    },

    pathRewrites: [
        {from: "${PARAX_ROOT}", to: "${PARAX_ROOT:-$HOME/.codex/parax}"},
        {from: ".claude/skills", to: ".agents/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],
    toolRewrites: {},
    // Codex 宿主不生成调用 Codex 的代码评审对抗步骤
    suppressedResolvers: ["REVIEW_ADVERSARIAL_STEP"],

    runtimeRoot: {
        // 安装时将声明的运行时资源复制到持久目录
        globalSymlinks: ["assets", "bin", "hosts", "lib", "locales", "docs", "scripts", "skills", "package.json", "PARAX.md", "CHANGELOG.md"],
    },

    install: {
        prefixable: true,
        globalSkillRoot: ".codex/skills",
        linkingStrategy: "symlink-generated",
    },

    coAuthorTrailer: "Co-Authored-By: OpenAI Codex <noreply@openai.com>",
};

export default codex;
