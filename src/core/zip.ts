/** Reads one file out of a zip archive, stored or deflated, as the browser and Node can both inflate it. */

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

/** Whether the bytes start like a zip archive. */
export const isZip = (b: Uint8Array) => b.length >= 4 && u32(b, 0) === 0x04034b50;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The contents of the file at `path` in the archive, or null if it has none. Throws if the archive can't be read. */
export async function unzip(b: Uint8Array, path: string): Promise<Uint8Array | null> {
  // The end of the central directory is the last record, after a comment of up to 64 KB.
  let end = -1;
  for (let at = b.length - 22; at >= Math.max(0, b.length - 22 - 0xffff); at--) {
    if (u32(b, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = u16(b, end + 10);
  let at = u32(b, end + 16);
  for (let n = 0; n < count; n++) {
    if (u32(b, at) !== 0x02014b50) throw new Error('bad directory');
    const method = u16(b, at + 10);
    const size = u32(b, at + 20);
    const nameLen = u16(b, at + 28);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
    const local = u32(b, at + 42);
    at += 46 + nameLen + u16(b, at + 30) + u16(b, at + 32);
    if (name !== path) continue;
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const data = b.subarray(start, start + size);
    if (method === 0) return data;
    if (method === 8) return inflate(data);
    throw new Error(`compression ${method}`);
  }
  return null;
}
