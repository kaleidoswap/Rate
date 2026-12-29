// In-memory expo-file-system for the browser preview. Files live for the tab's
// lifetime; nothing is written to disk.
const files = new Map(); // uri -> string | Uint8Array
const dirs = new Set(['file:///document/', 'file:///cache/', 'file:///bundle/']);

const uriOf = (part) => (typeof part === 'string' ? part : part && part.uri) || '';
const join = (parts) => {
  const joined = parts.map(uriOf).filter(Boolean)
    .map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, ''))).join('/');
  return /^[a-z]+:/.test(joined) ? joined : `file:///${joined.replace(/^\/+/, '')}`;
};
const toBytes = (v) => (typeof v === 'string' ? new TextEncoder().encode(v) : v ?? new Uint8Array());
const toText = (v) => (typeof v === 'string' ? v : new TextDecoder().decode(v ?? new Uint8Array()));

class File {
  constructor(...parts) { this.uri = join(parts); }
  get name() { return this.uri.split('/').pop(); }
  get extension() { const m = /\.[^./]+$/.exec(this.name); return m ? m[0] : ''; }
  get exists() { return files.has(this.uri); }
  get size() { return this.exists ? toBytes(files.get(this.uri)).length : 0; }
  get parentDirectory() { return new Directory(this.uri.replace(/[^/]+$/, '')); }
  get md5() { return null; }
  get modificationTime() { return Date.now(); }
  create() { if (!this.exists) files.set(this.uri, ''); }
  write(content) { files.set(this.uri, content); }
  delete() { files.delete(this.uri); }
  textSync() { return toText(files.get(this.uri)); }
  async text() { return this.textSync(); }
  bytesSync() { return toBytes(files.get(this.uri)); }
  async bytes() { return this.bytesSync(); }
  base64Sync() { let s = ''; for (const b of this.bytesSync()) s += String.fromCharCode(b); return btoa(s); }
  async base64() {
    if (this.exists) return this.base64Sync();
    // Bundled assets resolve to http(s) URLs in the browser.
    const buf = new Uint8Array(await (await fetch(this.uri)).arrayBuffer());
    let s = ''; for (const b of buf) s += String.fromCharCode(b); return btoa(s);
  }
  info() { return { exists: this.exists, uri: this.uri, size: this.size }; }
  copy(to) { files.set(uriOf(to), files.get(this.uri)); }
  move(to) { this.copy(to); files.delete(this.uri); this.uri = uriOf(to); }
  static async downloadFileAsync(url, to) {
    const target = to instanceof Directory ? new File(to, url.split('/').pop()) : to;
    target.write(new Uint8Array(await (await fetch(url)).arrayBuffer()));
    return target;
  }
}

class Directory {
  constructor(...parts) { this.uri = join(parts).replace(/\/*$/, '/'); }
  get name() { return this.uri.replace(/\/$/, '').split('/').pop(); }
  get exists() { return dirs.has(this.uri); }
  get parentDirectory() { return new Directory(this.uri.replace(/[^/]+\/$/, '')); }
  get size() { return 0; }
  create() { dirs.add(this.uri); }
  delete() {
    dirs.delete(this.uri);
    for (const key of [...files.keys()]) if (key.startsWith(this.uri)) files.delete(key);
    for (const key of [...dirs]) if (key.startsWith(this.uri)) dirs.delete(key);
  }
  list() {
    const direct = (key) => key.startsWith(this.uri) && key !== this.uri && !key.slice(this.uri.length).replace(/\/$/, '').includes('/');
    return [
      ...[...dirs].filter(direct).map((uri) => new Directory(uri)),
      ...[...files.keys()].filter(direct).map((uri) => new File(uri)),
    ];
  }
  info() { return { exists: this.exists, uri: this.uri }; }
  createFile(name) { const f = new File(this, name); f.create(); return f; }
  createDirectory(name) { const d = new Directory(this, name); d.create(); return d; }
}

const Paths = {
  get document() { return new Directory('file:///document/'); },
  get cache() { return new Directory('file:///cache/'); },
  get bundle() { return new Directory('file:///bundle/'); },
  get availableDiskSpace() { return 64 * 1024 ** 3; },
  get totalDiskSpace() { return 128 * 1024 ** 3; },
  join: (...parts) => join(parts),
  basename: (p) => uriOf(p).replace(/\/$/, '').split('/').pop(),
  dirname: (p) => uriOf(p).replace(/[^/]+\/?$/, ''),
  extname: (p) => { const m = /\.[^./]+$/.exec(uriOf(p)); return m ? m[0] : ''; },
  info: (uri) => ({ exists: files.has(uri) || dirs.has(uri.replace(/\/*$/, '/')), isDirectory: dirs.has(uri.replace(/\/*$/, '/')) }),
};

// Legacy API (expo-file-system/legacy), used by the model downloader.
const legacy = {
  documentDirectory: 'file:///document/',
  cacheDirectory: 'file:///cache/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  getInfoAsync: async (uri) => ({ exists: files.has(uri) || dirs.has(uri.replace(/\/*$/, '/')), uri, size: files.has(uri) ? toBytes(files.get(uri)).length : 0, isDirectory: dirs.has(uri.replace(/\/*$/, '/')) }),
  readAsStringAsync: async (uri) => toText(files.get(uri)),
  writeAsStringAsync: async (uri, content) => { files.set(uri, content); },
  deleteAsync: async (uri) => { files.delete(uri); dirs.delete(uri.replace(/\/*$/, '/')); },
  makeDirectoryAsync: async (uri) => { dirs.add(uri.replace(/\/*$/, '/')); },
  readDirectoryAsync: async (uri) => new Directory(uri).list().map((e) => e.name),
  moveAsync: async ({ from, to }) => { files.set(to, files.get(from)); files.delete(from); },
  copyAsync: async ({ from, to }) => { files.set(to, files.get(from)); },
  getFreeDiskStorageAsync: async () => Paths.availableDiskSpace,
  getTotalDiskCapacityAsync: async () => Paths.totalDiskSpace,
  downloadAsync: async (url, uri) => { await File.downloadFileAsync(url, new File(uri)); return { uri, status: 200 }; },
  createDownloadResumable: (url, uri) => ({
    downloadAsync: () => legacy.downloadAsync(url, uri), pauseAsync: async () => ({}), resumeAsync: () => legacy.downloadAsync(url, uri), cancelAsync: async () => {}, savable: () => ({ url, fileUri: uri }),
  }),
};

module.exports = { __esModule: true, File, Directory, Paths, ...legacy };
