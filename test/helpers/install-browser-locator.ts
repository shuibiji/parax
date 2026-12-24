/**
 * @fileoverview 按安装与升级测试共用的顺序定位浏览器
 */
import {chromium} from "playwright";

// 先取显式配置，再找系统浏览器，最后用 Playwright 自带路径
export const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
