/**
 * Reader/extractor for Cossacks GSC archives (GSCfmt).
 * Based on GSCarch.cpp from cossacks-revamp-2017 (GSC Game World engine).
 */
import fs from 'fs';
import path from 'path';

const HDR_SIZE = 14;
const ENTRY_SIZE = 81;

function decryptBuffer(buf, cryptKey) {
  const key = (~((cryptKey >> 8) & 0xff)) & 0xff;
  const out = Buffer.from(buf);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = ((~out[i]) & 0xff) ^ key;
  }
  return out;
}

function readHeader(buf) {
  const magic = buf.subarray(0, 6).toString('ascii');
  if (magic !== 'GSCfmt') {
    throw new Error(`Not a GSC archive (magic: ${magic})`);
  }
  return {
    version: buf.readUInt16LE(6),
    cryptKey: buf.readUInt16LE(8),
    entries: buf.readUInt32LE(10),
  };
}

function readEntry(buf, index, dataStart) {
  const o = HDR_SIZE + index * ENTRY_SIZE;
  const name = buf.subarray(o + 4, o + 68).toString('latin1').replace(/\0/g, '');
  const offset = (~buf.readUInt32LE(o + 68)) >>> 0;
  const size = buf.readUInt32LE(o + 72);
  const flags = buf[o + 80];
  return { index, name, offset, size, flags, dataStart: dataStart + offset };
}

export function listGscArchive(filePath) {
  const buf = fs.readFileSync(filePath);
  const header = readHeader(buf);
  const dataStart = HDR_SIZE + header.entries * ENTRY_SIZE;
  const files = [];
  for (let i = 0; i < header.entries; i += 1) {
    const entry = readEntry(buf, i, dataStart);
    if (entry.name) files.push(entry);
  }
  return { header, dataStart, files, buf };
}

export function extractGscArchive(filePath, outDir, options = {}) {
  const {
    filter = null,
    decryptScheme = 'auto',
    onProgress = null,
  } = options;

  const { header, files, buf } = listGscArchive(filePath);
  let decryptKey = header.cryptKey;
  if (decryptScheme === 'scheme01') decryptKey = 0x4eba;
  if (decryptScheme === 'default') decryptKey = 0x78cd;

  fs.mkdirSync(outDir, { recursive: true });

  let extracted = 0;
  let skipped = 0;
  const manifest = [];

  for (const entry of files) {
    if (filter && !filter(entry.name)) {
      skipped += 1;
      continue;
    }

    let data = buf.subarray(entry.dataStart, entry.dataStart + entry.size);
    if (entry.flags) {
      data = decryptBuffer(data, decryptKey);
    }

    const safeName = entry.name.replace(/\\/g, '+');
    const dest = path.join(outDir, safeName);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);

    manifest.push({ name: entry.name, file: safeName, size: entry.size, encrypted: !!entry.flags });
    extracted += 1;
    if (onProgress && extracted % 100 === 0) {
      onProgress({ extracted, total: files.length, last: entry.name });
    }
  }

  fs.writeFileSync(path.join(outDir, '_manifest.json'), JSON.stringify({
    source: filePath,
    entries: header.entries,
    extracted,
    skipped,
    cryptKey: header.cryptKey,
    files: manifest,
  }, null, 2));

  return { header, extracted, skipped, total: files.length };
}
