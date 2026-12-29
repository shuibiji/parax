/**
 * @fileoverview 按安装与升级测试共用的顺序定位浏览器
 */
import {chromium} from "playwright";
import {resolveBrowserExecutablePath} from "../../lib/browser/browser-chromium.ts";

// 优先使用生产环境选定的浏览器
export const BROWSER_EXECUTABLE = resolveBrowserExecutablePath() ?? chromium.executablePath();
