import { readFileSync } from 'fs';
import { join } from 'path';

/** The PostScript name (name table, ID 6), which iOS registers a font under. */
function postScriptName(file: string): string {
  const b = readFileSync(join(__dirname, '../assets/fonts', file));
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const rec = 12 + i * 16;
    if (b.toString('latin1', rec, rec + 4) !== 'name') continue;
    const table = b.readUInt32BE(rec + 8);
    const strings = table + b.readUInt16BE(table + 4);
    for (let n = 0; n < b.readUInt16BE(table + 2); n++) {
      const r = table + 6 + n * 12;
      if (b.readUInt16BE(r) !== 3 || b.readUInt16BE(r + 6) !== 6) continue;
      const start = strings + b.readUInt16BE(r + 10);
      return Buffer.from(b.subarray(start, start + b.readUInt16BE(r + 8))).swap16().toString('utf16le');
    }
  }
  return '';
}

it.each(['Regular', 'Medium', 'Bold', 'Black'])('Satoshi %s has its own name, so iOS keeps the weights apart', weight => {
  expect(postScriptName(`Satoshi-${weight}.ttf`)).toBe(`Satoshi-${weight}`);
});
