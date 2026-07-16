/**
 * @fileoverview claude 宿主配置(基准宿主)。
 *
 * parax 在 Claude 上以插件形态运行(CLAUDE_PLUGIN_ROOT 由 Claude Code 提供),
 * 另有 setup.ts 的 symlink 安装路。基准宿主的内容变换全部恒等:不抹解析器、
 * 不改路径、不改工具名——保证产物与单宿主时代完全一致。
 */
import type {HostConfig} from "../scripts/host-config.ts";

const claude: HostConfig = {
    name: "claude",
    displayName: "Claude Code",
    cliCommand: "claude",
    cliAliases: [],

    globalRoot: ".claude/skills",
    localSkillRoot: ".claude/skills",
    hostSubdir: ".claude",
    usesEnvVars: false,

    frontmatter: {
        // 恒等:parax 的 frontmatter 本来就是给 Claude 写的,不剥不加。
        mode: "denylist",
        stripFields: [],
        descriptionLimit: null,
    },

    generation: {
        generateMetadata: false,
        skipSkills: [],
    },

    pathRewrites: [],
    toolRewrites: {},
    suppressedResolvers: [],

    runtimeRoot: {
        // 插件路径下运行时资产由 CLAUDE_PLUGIN_ROOT 解析,symlink 安装不搬运行时
        // 资产(bin 调用仍指向源仓库)。显式空名单。
        globalSymlinks: [],
    },

    install: {
        prefixable: true,
        linkingStrategy: "real-dir-symlink",
    },

    coAuthorTrailer: "Co-Authored-By: Claude <noreply@anthropic.com>",
};

export default claude;
