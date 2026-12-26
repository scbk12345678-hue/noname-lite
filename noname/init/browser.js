import { __vitePreload } from "../../_virtual/preload-helper.js";
import { FileSystem } from "../library/fs/index.js";
import { installLegacyFileSystemAPI } from "../library/fs/legacy.js";
import { FileSystemErrorCode, FileSystemError } from "../library/fs/errors.js";
async function browserReady({ lib, game }) {
  lib.path = (await __vitePreload(async () => {
    const { default: __vite_default__ } = await import("../../node_modules/.pnpm/path-browserify-esm@1.0.6/node_modules/path-browserify-esm/index.esm.js");
    return { default: __vite_default__ };
  }, true ? [] : void 0, import.meta.url)).default;
  const staticManifest = await loadStaticManifest();
  const adpt = staticManifest ? new StaticAdapter(staticManifest) : new BrowserAdapter();
  const fs = new FileSystem(adpt);
  if (!staticManifest) {
    try {
      await fs.stat("noname.js");
    } catch (e) {
      console.error("文件读写函数初始化失败:", e);
      return;
    }
  }
  lib.fs = fs;
  installLegacyFileSystemAPI(game, fs);
  game.export = function(data, name) {
    if (typeof data === "string") {
      data = new Blob([data], { type: "text/plain" });
    }
    let fileNameToSaveAs = name || "noname";
    fileNameToSaveAs = fileNameToSaveAs.replace(/\\|\/|:|\?|"|\*|<|>|\|/g, "-");
    const downloadLink = document.createElement("a");
    downloadLink.download = fileNameToSaveAs;
    downloadLink.innerHTML = "Download File";
    downloadLink.href = window.URL.createObjectURL(data);
    downloadLink.click();
  };
  game.exit = function() {
    window.onbeforeunload = null;
    window.close();
  };
  game.open = function(url) {
    window.open(url);
  };
}
class BrowserAdapter {
  /**
   * @param {string} path
   * @param {OpenOptions} [options]
   * @returns {Promise<FileHandle>}
   */
  async open(path, options = {}) {
    assertValidPath(path);
    const append = options.append === true;
    const writable = options.write === true || append;
    const readable = options.read ?? !writable;
    if (!readable && !writable) {
      throw createFileSystemError(FileSystemErrorCode.IoError, path, "open requires read or write access");
    }
    if ((options.create || options.createNew || options.truncate) && !writable) {
      throw createFileSystemError(FileSystemErrorCode.IoError, path, "create, createNew and truncate require write access");
    }
    const info = await this.stat(path);
    if (options.createNew && info !== null) {
      throw createFileSystemError(FileSystemErrorCode.AlreadyExists, path, "Path already exists");
    }
    if (info !== null && info.type !== "file") {
      throw createFileSystemError(FileSystemErrorCode.NotFile, path, "Path is not a file");
    }
    if (info === null) {
      if (!options.create && !options.createNew) {
        throw createFileSystemError(FileSystemErrorCode.NotFound, path, "File does not exist");
      }
      await this.write(path, new Uint8Array());
    } else if (options.truncate) {
      await this.write(path, new Uint8Array());
    }
    return new BrowserFileHandle(this, path, readable, writable, append);
  }
  /**
   * @param {string} path
   * @returns {Promise<Uint8Array>}
   */
  async read(path) {
    assertValidPath(path);
    const data = await requestBackend("/readFile", path, { fileName: path });
    try {
      if (isByteArray(data)) {
        return new Uint8Array(data);
      }
      if (typeof data === "string") {
        if (typeof Uint8Array.fromBase64 === "function") {
          return Uint8Array.fromBase64(data);
        }
        const decoded = atob(data);
        return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
      }
    } catch (error) {
      throw toFileSystemError(error, path);
    }
    throw createFileSystemError(FileSystemErrorCode.IoError, path, "Invalid readFile response data");
  }
  /**
   * @param {string} path
   * @param {Uint8Array} data
   * @returns {Promise<void>}
   */
  async write(path, data) {
    assertValidPath(path);
    assertUint8Array(data, path);
    await requestBackend("/writeFile", path, void 0, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, data: Array.from(data) })
    });
  }
  /**
   * @param {string} path
   * @returns {Promise<FileInfo | null>}
   */
  async stat(path) {
    assertValidPath(path);
    const type = await requestBackend("/checkFile", path, { fileName: path });
    if (type === "file" || type === "directory") {
      return { type };
    }
    return null;
  }
  /**
   * @param {string} path
   * @returns {Promise<import("@/library/fs").DirEntry[]>}
   */
  async list(path) {
    assertValidPath(path);
    const data = await requestBackend("/getFileList", path, { dir: path });
    if (!isStringArray(data?.folders) || !isStringArray(data?.files)) {
      throw createFileSystemError(FileSystemErrorCode.IoError, path, "Invalid getFileList response data");
    }
    return [...data.folders.map((name) => ({ name, type: "directory" })), ...data.files.map((name) => ({ name, type: "file" }))];
  }
  /**
   * @param {string} path
   * @param {import("@/library/fs").CreateDirOptions} [options]
   * @returns {Promise<void>}
   */
  async createDir(path, options = {}) {
    assertValidPath(path);
    if (!options.recursive) {
      const info = await this.stat(path);
      if (info !== null) {
        throw createFileSystemError(FileSystemErrorCode.AlreadyExists, path, "Path already exists");
      }
      const parentPath = getParentPath(path);
      const parentInfo = await this.stat(parentPath);
      if (parentInfo === null) {
        throw createFileSystemError(FileSystemErrorCode.NotFound, parentPath, "Parent directory does not exist");
      }
      if (parentInfo.type !== "directory") {
        throw createFileSystemError(FileSystemErrorCode.NotDirectory, parentPath, "Parent path is not a directory");
      }
    }
    await requestBackend("/createDir", path, { dir: path });
  }
  /**
   * @param {string} path
   * @param {import("@/library/fs").RemoveOptions} [options]
   * @returns {Promise<void>}
   */
  async remove(path, options = {}) {
    assertValidPath(path);
    const info = await this.stat(path);
    if (info === null) {
      throw createFileSystemError(FileSystemErrorCode.NotFound, path, "Path does not exist");
    }
    if (info.type === "file") {
      await requestBackend("/removeFile", path, { fileName: path });
      return;
    }
    if (!options.recursive && (await this.list(path)).length > 0) {
      throw createFileSystemError(FileSystemErrorCode.IoError, path, "Directory is not empty");
    }
    await requestBackend("/removeDir", path, { dir: path });
  }
}
class BrowserFileHandle {
  constructor(adapter, path, readable, writable, append) {
    this.adapter = adapter;
    this.path = path;
    this.readable = readable;
    this.writable = writable;
    this.append = append;
    this.closed = false;
  }
  async readAll() {
    this.assertOpen();
    if (!this.readable) {
      throw createFileSystemError(FileSystemErrorCode.IoError, this.path, "File is not open for reading");
    }
    return this.adapter.read(this.path);
  }
  async write(data) {
    this.assertWritable();
    assertUint8Array(data, this.path);
    if (!this.append) {
      await this.adapter.write(this.path, data);
      return;
    }
    const current = await this.adapter.read(this.path);
    const combined = new Uint8Array(current.length + data.length);
    combined.set(current);
    combined.set(data, current.length);
    await this.adapter.write(this.path, combined);
  }
  async stat() {
    this.assertOpen();
    const info = await this.adapter.stat(this.path);
    if (info === null) {
      throw createFileSystemError(FileSystemErrorCode.NotFound, this.path, "File does not exist");
    }
    return info;
  }
  async truncate(size = 0) {
    this.assertWritable();
    if (!Number.isSafeInteger(size) || size < 0) {
      throw createFileSystemError(FileSystemErrorCode.InvalidPath, this.path, "truncate size must be a non-negative safe integer");
    }
    const current = await this.adapter.read(this.path);
    if (current.length === size) return;
    try {
      const resized = new Uint8Array(size);
      resized.set(current.subarray(0, size));
      await this.adapter.write(this.path, resized);
    } catch (error) {
      throw toFileSystemError(error, this.path);
    }
  }
  async close() {
    this.closed = true;
  }
  assertOpen() {
    if (this.closed) {
      throw createFileSystemError(FileSystemErrorCode.IoError, this.path, "File handle is closed");
    }
  }
  assertWritable() {
    this.assertOpen();
    if (!this.writable) {
      throw createFileSystemError(FileSystemErrorCode.IoError, this.path, "File is not open for writing");
    }
  }
}
async function requestBackend(route, path, query, init) {
  const queryString = query ? `?${new URLSearchParams(query)}` : "";
  let response;
  try {
    response = await fetch(`${route}${queryString}`, init);
  } catch (error) {
    throw toFileSystemError(error, path);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    const detail = describeBackendResponse(response);
    throw createFileSystemError(FileSystemErrorCode.IoError, path, `Backend returned invalid JSON (${detail})`);
  }
  if (!result || typeof result !== "object" || typeof result.success !== "boolean") {
    throw createFileSystemError(FileSystemErrorCode.IoError, path, "Backend returned an invalid response");
  }
  if (!response.ok || !result.success) {
    const message = result.errorMsg || `Backend request failed with HTTP ${response.status}`;
    throw toFileSystemError(new Error(String(message)), path);
  }
  return result.data;
}
function describeBackendResponse(response) {
  const status = Number.isInteger(response.status) ? response.status : 0;
  const rawContentType = response.headers?.get?.("content-type") ?? "";
  const mediaType = rawContentType.split(";", 1)[0].trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mediaType) ? `HTTP ${status}, Content-Type: ${mediaType}` : `HTTP ${status}`;
}
function assertValidPath(path) {
  if (typeof path !== "string" || path.includes("\0")) {
    throw createFileSystemError(FileSystemErrorCode.InvalidPath, String(path), "Path must be a string without null bytes");
  }
}
function getParentPath(path) {
  const normalized = path.replace(/[\\/]+$/, "");
  const separatorIndex = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return separatorIndex < 0 ? "." : normalized.slice(0, separatorIndex) || ".";
}
function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
function isByteArray(value) {
  return Array.isArray(value) && value.every((item) => Number.isInteger(item) && item >= 0 && item <= 255);
}
function assertUint8Array(data, path) {
  if (!(data instanceof Uint8Array)) {
    throw createFileSystemError(FileSystemErrorCode.IoError, path, "write data must be a Uint8Array");
  }
}
function createFileSystemError(code, path, message, cause) {
  return new FileSystemError(code, path, {
    cause: cause ?? new Error(message),
    detail: message
  });
}
function toFileSystemError(error, path) {
  if (error instanceof FileSystemError) return error;
  const message = error instanceof Error ? error.message : String(error);
  let code = FileSystemErrorCode.IoError;
  if (/\bENOENT\b|not found|不存在/i.test(message)) {
    code = FileSystemErrorCode.NotFound;
  } else if (/\bEEXIST\b|already exists|已存在/i.test(message)) {
    code = FileSystemErrorCode.AlreadyExists;
  } else if (/\bENOTDIR\b|not a directory|不是文件夹|不是目录/i.test(message)) {
    code = FileSystemErrorCode.NotDirectory;
  } else if (/\bEISDIR\b|not a file|不是文件|不能删除文件夹/i.test(message)) {
    code = FileSystemErrorCode.NotFile;
  } else if (/\b(?:EACCES|EPERM|EROFS)\b|permission denied|无权限|拒绝访问/i.test(message)) {
    code = FileSystemErrorCode.PermissionDenied;
  } else if (/\b(?:EINVAL|ENAMETOOLONG)\b|invalid path|只能访问/i.test(message)) {
    code = FileSystemErrorCode.InvalidPath;
  }
  return new FileSystemError(code, path, {
    cause: error instanceof Error ? error : new Error(message)
  });
}

/** 纯静态托管（GitHub Pages）使用的只读文件系统适配器，基于构建时生成的文件清单。 */
async function loadStaticManifest() {
  try {
    const url = new URL("./game/static-fs.json", document.baseURI).href;
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || !Array.isArray(json.files)) return null;
    return json;
  } catch {
    return null;
  }
}
class StaticAdapter {
  constructor(manifest) {
    this.children = /* @__PURE__ */ new Map();
    const add = (parent, name, type) => {
      let arr = this.children.get(parent);
      if (!arr) {
        arr = [];
        this.children.set(parent, arr);
      }
      if (!arr.some((e) => e.name === name)) arr.push({ name, type });
    };
    for (const f of manifest.files) {
      const segs = String(f).split("/").filter(Boolean);
      let parent = "";
      for (let i = 0; i < segs.length; i++) {
        const last = i === segs.length - 1;
        add(parent, segs[i], last ? "file" : "directory");
        parent = parent ? parent + "/" + segs[i] : segs[i];
      }
    }
  }
  normalize(path) {
    return String(path).replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "").split("/").filter((s) => s !== "" && s !== ".").join("/");
  }
  lookup(path) {
    const p = this.normalize(path);
    if (p === "") return { name: "", type: "directory" };
    const segs = p.split("/");
    const parent = segs.slice(0, -1).join("/");
    const name = segs[segs.length - 1];
    const arr = this.children.get(parent);
    return arr ? arr.find((e) => e.name === name) || null : null;
  }
  async stat(path) {
    assertValidPath(path);
    const hit = this.lookup(path);
    return hit ? { type: hit.type } : null;
  }
  async list(path) {
    assertValidPath(path);
    const p = this.normalize(path);
    const hit = p === "" ? { type: "directory" } : this.lookup(p);
    if (!hit || hit.type !== "directory") {
      throw createFileSystemError(FileSystemErrorCode.NotFound, path, "Directory does not exist");
    }
    return (this.children.get(p) || []).map((e) => ({ name: e.name, type: e.type }));
  }
  async read(path) {
    assertValidPath(path);
    const hit = this.lookup(path);
    if (!hit || hit.type !== "file") {
      throw createFileSystemError(FileSystemErrorCode.NotFound, path, "File does not exist");
    }
    const p = this.normalize(path);
    const url = new URL(p.split("/").map(encodeURIComponent).join("/"), document.baseURI).href;
    const res = await fetch(url);
    if (!res.ok) {
      throw createFileSystemError(FileSystemErrorCode.IoError, path, "Failed to fetch static file: HTTP " + res.status);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  async open(path, options = {}) {
    const writable = options.write === true || options.append === true;
    if (writable || options.create || options.createNew || options.truncate) {
      throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
    }
    const info = await this.stat(path);
    if (!info || info.type !== "file") {
      throw createFileSystemError(FileSystemErrorCode.NotFound, path, "File does not exist");
    }
    return {
      readAll: async () => this.read(path),
      stat: async () => this.stat(path),
      write: async () => {
        throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
      },
      truncate: async () => {
        throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
      },
      close: async () => {}
    };
  }
  async write(path) {
    throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
  }
  async createDir(path) {
    throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
  }
  async remove(path) {
    throw createFileSystemError(FileSystemErrorCode.PermissionDenied, path, "Static deployment is read-only");
  }
}

export {
  browserReady as default
};
