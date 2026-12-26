// Exact JS port of XelionCore's CDataReader SHN parser (pkg/data/shn/shn.go)
import fs from 'node:fs';

export function decryptInPlace(buf) {
  const len = buf.length;
  if (len === 0) return;
  let ecx = len - 1;
  let key = len & 0xff;
  let al = key;
  while (ecx >= 0) {
    buf[ecx] ^= al;
    al = ((ecx & 0xff) * 11) & 0xff;
    const dl = ((ecx & 0x0f) + 0x55) & 0xff;
    al ^= dl;
    al ^= key;
    al ^= 0xaa;
    key = al;
    ecx--;
  }
}

function readCString(buf, start, end) {
  let stop = start;
  while (stop < end && buf[stop] !== 0) stop++;
  return buf.subarray(start, stop).toString('latin1').trim();
}

export function readSHN(filePath) {
  const raw = Buffer.from(fs.readFileSync(filePath));
  if (raw.length < 52) throw new Error(`SHN too small: ${filePath}`);

  const dataMode = raw.readUInt32LE(28);
  if (dataMode === 1) {
    decryptInPlace(raw.subarray(36));
  }

  const recordCount = raw.readUInt32LE(40);
  const rowSize = raw.readUInt32LE(44);
  const colCount = raw.readUInt32LE(48);

  const columns = [];
  let off = 52;
  let hasVarStr = false;
  for (let i = 0; i < colCount; i++) {
    const name = readCString(raw, off, off + 48);
    const type = raw.readUInt32LE(off + 48);
    const size = raw.readUInt32LE(off + 52);
    if (type === 26) hasVarStr = true;
    columns.push({ name, type, size });
    off += 56;
  }

  const rows = [];
  let rowOff = off;
  for (let r = 0; r < recordCount; r++) {
    if (rowOff + 2 > raw.length) break;
    const stepLen = hasVarStr ? raw.readUInt16LE(rowOff) : rowSize;
    if (stepLen < 2 || rowOff + stepLen > raw.length) break;

    const rowBuf = raw.subarray(rowOff, rowOff + stepLen);
    const obj = {};
    let cellOff = 2; // first 2 bytes are row_len
    for (const col of columns) {
      let cellEnd;
      if (col.type === 26) {
        // null-terminated variable string
        let p = cellOff;
        while (p < rowBuf.length && rowBuf[p] !== 0) p++;
        obj[col.name] = rowBuf.subarray(cellOff, p).toString('latin1');
        cellOff = p + 1;
        continue;
      }
      cellEnd = Math.min(cellOff + col.size, rowBuf.length);
      const len = cellEnd - cellOff;
      if (col.type === 1 || col.type === 12) {
        obj[col.name] = len >= 1 ? rowBuf.readUInt8(cellOff) : 0;
      } else if (col.type === 2 || col.type === 13) {
        obj[col.name] = len >= 2 ? rowBuf.readUInt16LE(cellOff) : 0;
      } else if (col.type === 3 || col.type === 11 || col.type === 14) {
        obj[col.name] = len >= 4 ? rowBuf.readUInt32LE(cellOff) : 0;
      } else if (col.type === 4 || col.type === 15) {
        obj[col.name] = len >= 8 ? Number(rowBuf.readBigUInt64LE(cellOff)) : 0;
      } else if (col.type === 5) {
        obj[col.name] = len >= 4 ? rowBuf.readFloatLE(cellOff) : 0;
      } else {
        obj[col.name] = readCString(rowBuf, cellOff, cellEnd);
      }
      cellOff += col.size;
    }
    rows.push(obj);
    rowOff += stepLen;
  }

  return { columns, rows };
}
