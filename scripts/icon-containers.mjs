// The two icon file formats of the desktop installers. Both are a header and a list of PNG images.

/** A Windows `.ico` of square PNGs, each `{ size, data }` with `size` at most 256. */
export function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(size % 256, entry); // 0 stands for 256
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4); // colour planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

/** A macOS `.icns` of PNGs, each `{ type, data }` with a four-letter entry type. */
export function icns(entries) {
  const chunks = entries.map(({ type, data }) => chunk(type, data));
  return chunk('icns', Buffer.concat(chunks));
}

/** An `.icns` block: its type, its length counting these eight bytes, then its contents. */
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(8 + data.length, 4);
  return Buffer.concat([head, data]);
}
