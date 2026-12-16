// SPDX-License-Identifier: EUPL-1.2
// Minimal reader for .tar.gz files (enough for GitHub source tarballs), so the starter has no dependencies.
import { gunzipSync } from "node:zlib";

/** Returns [{ path, type: "file" | "dir", data }] */
export function untar(gz) {
  const buf = gunzipSync(gz);
  const entries = [];
  let longName = null;
  for (let off = 0; off + 512 <= buf.length; ) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const str = (a, b) => header.subarray(a, b).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(str(124, 136).trim() || "0", 8);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = str(345, 500);
    let path = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      // PAX extended header: may carry a long path for the next entry.
      const m = data.toString("utf8").match(/\d+ path=([^\n]*)\n/);
      longName = m ? m[1] : null;
      continue;
    }
    if (type === "g" || type === "L") {
      if (type === "L") longName = data.toString("utf8").replace(/\0.*$/s, "");
      continue;
    }
    longName = null;
    if (type === "0" || type === "\0") entries.push({ path, type: "file", data: Buffer.from(data) });
    else if (type === "5") entries.push({ path, type: "dir" });
  }
  return entries;
}
