// 纯静态部署：浏览器端直接复用 browser.js 的初始化逻辑（不提供 Electron preload）。
export { default } from "./init/browser.js";
