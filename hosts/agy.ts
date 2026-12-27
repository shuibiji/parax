/**
 * @fileoverview 定义 Antigravity 插件的构建和运行时配置
 */

import {type HostConfig, RUNTIME_ASSETS} from "../scripts/host-config.ts";

// AGY 持久运行时目录
const globalRoot = ".parax/runtimes/agy";

// 原生插件同时提供 Skill、路由和 Hook
const agy: HostConfig = {
    name: "agy",
    skillPrefix: "/parax-",
    displayName: "Google Antigravity",
    cliCommand: "agy",
    defaultModel: "gemini",

    globalRoot,
    hostSubdir: ".gemini/config/plugins/parax",

    frontmatter: {
        mode: "allowlist",
        keepFields: ["name", "description"],
    },
    generation: {
        generateMetadata: false,
    },
    pathRewrites: [
        {from: "${PARAX_ROOT}", to: `\${PARAX_ROOT:-$HOME/${globalRoot}}`},
        {from: ".claude/skills", to: ".gemini/config/plugins/parax/skills"},
        {from: "CLAUDE.md", to: "AGENTS.md"},
    ],
    runtimeRoot: {
        globalSymlinks: [...RUNTIME_ASSETS],
    },
    install: {
        prefixable: true,
        globalSkillRoot: ".gemini/config/plugins/parax/skills",
        linkingStrategy: "symlink-generated",
    },
    coAuthorTrailer: "Co-Authored-By: Google Antigravity <noreply@google.com>",
};

export default agy;
