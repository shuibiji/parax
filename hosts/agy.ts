/**
 * @fileoverview 定义 Antigravity 插件的构建和运行时配置
 */

import type {HostConfig} from "../scripts/host-config.ts";

// 原生插件同时提供 Skill、路由和 Hook
const agy: HostConfig = {
    name: "agy",
    skillPrefix: "/parax-",
    displayName: "Google Antigravity",
    cliCommand: "agy",
    defaultModel: "gemini",

    globalRoot: ".parax/agy-runtime",
    hostSubdir: ".gemini/config/plugins/parax",

    frontmatter: {
        mode: "allowlist",
        keepFields: ["name", "description"],
    },
    generation: {
        generateMetadata: false,
    },
    pathRewrites: [
        {from: "${PARAX_ROOT}", to: "${PARAX_ROOT:-$HOME/.parax/agy-runtime}"},
        {from: ".claude/skills", to: ".gemini/config/plugins/parax/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],
    toolRewrites: {},
    runtimeRoot: {
        globalSymlinks: ["assets", "bin", "hosts", "lib", "docs", "scripts", "skills", "package.json", "PARAX.md", "CHANGELOG.md"],
    },
    install: {
        prefixable: true,
        globalSkillRoot: ".gemini/config/plugins/parax/skills",
        linkingStrategy: "symlink-generated",
    },
    coAuthorTrailer: "Co-Authored-By: Google Antigravity <noreply@google.com>",
};

export default agy;
