import { unzlibSync } from 'fflate';
import { ImportError } from './soup';

/** An array property: FBX stores big numeric lists (vertices, polygon indices) this way. */
export type FbxArray = Float32Array | Float64Array | Int32Array | Uint8Array;
/** A property of a node: a number, a string (`Class::Name` for objects), raw bytes, or an array. */
export type FbxValue = number | string | FbxArray;

/** One node of an FBX file: a name, its properties and its child nodes. */
export interface FbxNode {
  name: string;
  props: FbxValue[];
  children: FbxNode[];
}

export interface FbxFile {
  /** For example 7400 for FBX 7.4. 0 when the file does not say. */
  version: number;
  nodes: FbxNode[];
}

/** Nodes nested deeper than this are refused: no real file goes near it, and a hostile one could exhaust the stack. */
const MAX_DEPTH = 64;
/** The largest array (in bytes, once unpacked) accepted. */
const MAX_ARRAY_BYTES = 1 << 29;
/** Deflate cannot shrink data by more than about this much, so a bigger claim is a lie. */
const MAX_DEFLATE_RATIO = 1100;

const BINARY_MAGIC = 'Kaydara FBX Binary';

/** Reads an FBX file, binary or ASCII, into its tree of nodes. Throws `ImportError`. */
export function readFbxContainer(bytes: Uint8Array): FbxFile {
  if (startsWith(bytes, BINARY_MAGIC)) return readBinary(bytes);
  const head = new TextDecoder().decode(bytes.subarray(0, 4096));
  if (/FBXHeaderExtension|^\s*;\s*FBX/m.test(head)) return readAscii(new TextDecoder().decode(bytes));
  throw new ImportError('This is not an FBX file.');
}

const cutShort = () => new ImportError('The FBX file is cut short.');

// ------------------------------------------------------------------------------------ binary

function readBinary(bytes: Uint8Array): FbxFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 27) throw cutShort();
  const version = view.getUint32(23, true);
  const wide = version >= 7500; // 64-bit offsets and counts from FBX 7.5
  const recordSize = wide ? 25 : 13;
  const nodes: FbxNode[] = [];
  let pos = 27;

  const word = (at: number): number => {
    if (!wide) return view.getUint32(at, true);
    const v = view.getBigUint64(at, true);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ImportError('The FBX file has a number that is too large.');
    return Number(v);
  };

  const readArray = (type: string, at: number): [FbxArray, number] => {
    if (at + 12 > bytes.length) throw cutShort();
    const length = view.getUint32(at, true);
    const encoding = view.getUint32(at + 4, true);
    const stored = view.getUint32(at + 8, true);
    const size = { f: 4, d: 8, l: 8, i: 4, b: 1 }[type]!;
    const raw = length * size;
    if (raw > MAX_ARRAY_BYTES)
      throw new ImportError('The FBX file has an array that claims to be larger tha Boxelino can read.');
    const dataAt = at + 12;
    const dataLength = encoding === 1 ? stored : raw;
    if (encoding !== 0 && encoding !== 1)
      throw new ImportError('The FBX file has an array in a form Boxelino cannot read.');
    if (dataAt + dataLength > bytes.length) throw cutShort();
    let data: Uint8Array;
    if (encoding === 1) {
      if (raw > stored * MAX_DEFLATE_RATIO + 64)
        throw new ImportError('The FBX file has an array that claims to be larger than its data can be.');
      try {
        data = unzlibSync(bytes.subarray(dataAt, dataAt + stored), { out: new Uint8Array(raw) });
      } catch {
        throw new ImportError('The FBX file has an array that cannot be decompressed.');
      }
      if (data.length !== raw) throw new ImportError('The FBX file has an array that cannot be decompressed.');
    } else {
      data = bytes.subarray(dataAt, dataAt + raw);
    }
    // A copy of exactly these bytes, so the typed array is aligned whatever the file's own offset.
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    let array: FbxArray;
    if (type === 'f') array = new Float32Array(buffer);
    else if (type === 'd') array = new Float64Array(buffer);
    else if (type === 'i') array = new Int32Array(buffer);
    else if (type === 'b') array = new Uint8Array(buffer);
    else {
      const longs = new BigInt64Array(buffer);
      array = new Float64Array(length);
      for (let k = 0; k < length; k++) array[k] = Number(longs[k]!);
    }
    return [array, dataAt + dataLength];
  };

  const readProperty = (at: number, limit: number): [FbxValue, number] => {
    if (at >= limit) throw cutShort();
    const type = String.fromCharCode(bytes[at]!);
    const data = at + 1;
    const need = (n: number) => {
      if (data + n > limit) throw cutShort();
    };
    switch (type) {
      case 'Y':
        need(2);
        return [view.getInt16(data, true), data + 2];
      case 'C':
        need(1);
        return [bytes[data]!, data + 1];
      case 'I':
        need(4);
        return [view.getInt32(data, true), data + 4];
      case 'F':
        need(4);
        return [view.getFloat32(data, true), data + 4];
      case 'D':
        need(8);
        return [view.getFloat64(data, true), data + 8];
      case 'L': {
        need(8);
        const v = view.getBigInt64(data, true);
        if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER))
          throw new ImportError('The FBX file has a number that is too large.');
        return [Number(v), data + 8];
      }
      case 'S':
      case 'R': {
        need(4);
        const length = view.getUint32(data, true);
        if (data + 4 + length > limit) throw cutShort();
        const raw = bytes.subarray(data + 4, data + 4 + length);
        if (type === 'R') return [raw.slice(), data + 4 + length];
        return [objectName(new TextDecoder().decode(raw)), data + 4 + length];
      }
      case 'f':
      case 'd':
      case 'l':
      case 'i':
      case 'b':
        return readArray(type, data);
      default:
        throw new ImportError('The FBX file has a property of a kind Boxelino does not know.');
    }
  };

  /** The node at `at`, or null for the empty record that ends a list. Sets `pos` after it. */
  const readNode = (at: number, depth: number): FbxNode | null => {
    if (depth > MAX_DEPTH) throw new ImportError('The FBX file has nodes nested too deeply.');
    if (at + recordSize > bytes.length) throw cutShort();
    const end = word(at);
    const propertyCount = word(at + (wide ? 8 : 4));
    const propertyBytes = word(at + (wide ? 16 : 8));
    const nameLength = bytes[at + recordSize - 1]!;
    if (end === 0) {
      pos = at + recordSize;
      return null;
    }
    const nameAt = at + recordSize;
    const propsAt = nameAt + nameLength;
    const childrenAt = propsAt + propertyBytes;
    if (end > bytes.length) throw cutShort();
    if (childrenAt > end || propertyCount > propertyBytes)
      throw new ImportError('The FBX file is damaged: a node has a length that does not fit.');
    const node: FbxNode = {
      name: new TextDecoder().decode(bytes.subarray(nameAt, propsAt)),
      props: [],
      children: [],
    };
    let cursor = propsAt;
    for (let k = 0; k < propertyCount; k++) {
      const [value, next] = readProperty(cursor, childrenAt);
      node.props.push(value);
      cursor = next;
    }
    cursor = childrenAt;
    while (cursor < end) {
      const child = readNode(cursor, depth + 1);
      cursor = pos;
      if (!child) break;
      node.children.push(child);
    }
    pos = end;
    return node;
  };

  while (pos + recordSize <= bytes.length) {
    const node = readNode(pos, 0);
    if (!node) break;
    nodes.push(node);
  }
  return { version, nodes };
}

/** `Cube\0\x01Model` (how binary FBX writes an object's name and class) as `Model::Cube` (how ASCII FBX does). */
function objectName(text: string): string {
  const split = text.indexOf('\u0000\u0001');
  return split < 0 ? text : `${text.slice(split + 2)}::${text.slice(0, split)}`;
}

// ------------------------------------------------------------------------------------- ASCII

function readAscii(text: string): FbxFile {
  let at = 0;
  const end = text.length;

  const skipSpace = (newlines: boolean) => {
    while (at < end) {
      const c = text.charCodeAt(at);
      if (c === 59) {
        // `;` starts a comment that runs to the end of the line
        while (at < end && text.charCodeAt(at) !== 10) at++;
      } else if (c === 10 || c === 13) {
        if (!newlines) return;
        at++;
      } else if (c === 32 || c === 9) at++;
      else return;
    }
  };

  /** One value of a property list: a number, a quoted string, or a bare word (such as `T`). */
  const readValue = (): FbxValue | null => {
    const c = text[at];
    if (c === '"') {
      const close = text.indexOf('"', at + 1);
      if (close < 0) throw new ImportError('The FBX file has a string that is not closed.');
      const value = text.slice(at + 1, close);
      at = close + 1;
      return value;
    }
    let stop = at;
    while (stop < end && !/[\s,{}"]/.test(text[stop]!)) stop++;
    if (stop === at) return null;
    const word = text.slice(at, stop);
    at = stop;
    const number = Number(word);
    return Number.isFinite(number) ? number : word;
  };

  const readNodes = (depth: number, until: '}' | null): FbxNode[] => {
    if (depth > MAX_DEPTH) throw new ImportError('The FBX file has nodes nested too deeply.');
    const nodes: FbxNode[] = [];
    for (;;) {
      skipSpace(true);
      if (at >= end) {
        if (until) throw cutShort();
        return nodes;
      }
      if (text[at] === '}') {
        if (!until) throw new ImportError('The FBX file has a closing brace with no opening one.');
        at++;
        return nodes;
      }
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(at, at + 64));
      if (!match || text[at + match[0].length] !== ':')
        throw new ImportError(
          `The FBX file has something that is not a node, near “${text.slice(at, at + 20).trim()}”.`,
        );
      const name = match[0];
      at += match[0].length + 1;
      const node: FbxNode = { name, props: [], children: [] };
      let sizeMarker = false;
      for (;;) {
        skipSpace(false);
        if (text[at] === '*') {
          // `*24 {` announces an array of 24 values in the `a:` node below
          sizeMarker = true;
          at++;
          while (at < end && /[0-9]/.test(text[at]!)) at++;
          continue;
        }
        if (text[at] === '{' || at >= end || text[at] === '\n' || text[at] === '\r' || text[at] === '}') break;
        const value = readValue();
        if (value === null) throw new ImportError('The FBX file has a value Boxelino cannot read.');
        node.props.push(value);
        skipSpace(false);
        if (text[at] === ',') {
          at++;
          skipSpace(true); // a list may go on to the next line after a comma
        }
      }
      if (text[at] === '{') {
        at++;
        node.children = readNodes(depth + 1, '}');
      }
      // `Vertices: *24 { a: ... }` is how ASCII writes an array property; binary has the array as the property.
      const only = node.children.length === 1 ? node.children[0]! : null;
      if (sizeMarker && only && only.name === 'a') {
        node.props = [Float64Array.from(only.props.map((v) => (typeof v === 'number' ? v : Number.NaN)))];
        node.children = [];
      } else if (sizeMarker && !node.children.length) {
        node.props = [new Float64Array(0)];
      }
      nodes.push(node);
    }
  };

  const nodes = readNodes(0, null);
  return { version: asciiVersion(text, nodes), nodes };
}

function asciiVersion(text: string, nodes: FbxNode[]): number {
  const header = nodes.find((n) => n.name === 'FBXHeaderExtension');
  const declared = header?.children.find((n) => n.name === 'FBXVersion')?.props[0];
  if (typeof declared === 'number') return declared;
  const comment = /;\s*FBX\s+(\d+)\.(\d+)\.(\d+)/.exec(text.slice(0, 4096));
  return comment ? Number(comment[1]) * 1000 + Number(comment[2]) * 100 + Number(comment[3]) : 0;
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}
