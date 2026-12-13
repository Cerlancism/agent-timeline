// Small read-only helpers over directory and file handles, shared by the harness-neutral directory
// layer (localfs.mjs) and each harness's discovery (claude-fs.mjs, codex-fs.mjs). The handles are
// the browser's File System Access handles or the Node stand-ins in server.mjs.

/** [name, handle] pairs of a directory, or none when it cannot be read. */
export async function entries(dir) {
  const out = [];
  try {
    for await (const [name, handle] of dir.entries()) out.push([name, handle]);
  } catch {
    /* unreadable directory */
  }
  return out;
}

/** The file behind a handle with its size and modification time. */
export async function fileInfo(handle) {
  const f = await handle.getFile();
  return { file: f, size: f.size, mtime: f.lastModified };
}

// ---- Dropped entries -------------------------------------------------------
// A directory dropped on the page also arrives as a legacy File and Directory Entries entry, which
// Chromium does not check against the File System Access blocklist that now refuses hidden
// directories under the home directory, such as ~/.claude and ~/.codex. These wrappers give such an
// entry the read-only handle shape the directory layer uses. They cannot be stored, so a directory
// added this way lasts until the page is reloaded; `transient` marks them.

const call = (fn) => new Promise((resolve, reject) => fn(resolve, reject));

/** Wrap a dropped FileSystemEntry as a read-only directory or file handle. */
export function entryHandle(entry) {
  return entry.isDirectory ? new EntryDirectoryHandle(entry) : new EntryFileHandle(entry);
}

class EntryFileHandle {
  constructor(entry) {
    this.kind = 'file';
    this.name = entry.name;
    this.entry = entry;
  }
  getFile() {
    return call((ok, fail) => this.entry.file(ok, fail)); // a fresh snapshot each time, so live checks see growth
  }
}

class EntryDirectoryHandle {
  constructor(entry) {
    this.kind = 'directory';
    this.name = entry.name;
    this.entry = entry;
    this.transient = true;
  }
  async *entries() {
    const reader = this.entry.createReader();
    for (;;) {
      const batch = await call((ok, fail) => reader.readEntries(ok, fail)); // batches until an empty one
      if (!batch.length) return;
      for (const e of batch) yield [e.name, entryHandle(e)];
    }
  }
  async *values() {
    for await (const [, handle] of this.entries()) yield handle;
  }
  async getDirectoryHandle(name) {
    return new EntryDirectoryHandle(await call((ok, fail) => this.entry.getDirectory(name, {}, ok, fail)));
  }
  async getFileHandle(name) {
    return new EntryFileHandle(await call((ok, fail) => this.entry.getFile(name, {}, ok, fail)));
  }
  async isSameEntry(other) {
    return other instanceof EntryDirectoryHandle && other.entry.filesystem.name === this.entry.filesystem.name
      && other.entry.fullPath === this.entry.fullPath;
  }
  async queryPermission() {
    return 'granted'; // dropping the directory granted reading it for this page
  }
  async requestPermission() {
    return 'granted';
  }
}
