const { once } = require("node:events");

const esc = (value) => String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const files = {
  "[Content_Types].xml": `${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  "_rels/.rels": `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `${header}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Audit events" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
};

const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

async function writeText(stream, data) {
  if (!stream.write(data)) await once(stream, "drain");
}

// The XLSX package uses stored ZIP entries and data descriptors so the
// worksheet can be written as rows arrive, without buffering the export.
async function writeXlsx(stream, rows) {
  const directory = [];
  let offset = 0;
  async function write(data) {
    await writeText(stream, data);
    offset += data.length;
    if (offset > 0xffffffff) throw new Error("Export exceeds ZIP size limit");
  }

  async function entry(filename, contents) {
    const name = Buffer.from(filename);
    const start = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 6);
    local.writeUInt16LE(name.length, 26);
    await write(local);
    await write(name);

    let crc = 0xffffffff;
    let length = 0;
    for await (const chunk of contents) {
      const data = Buffer.from(chunk);
      for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
      length += data.length;
      await write(data);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(length, 8);
    descriptor.writeUInt32LE(length, 12);
    await write(descriptor);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(length, 20);
    central.writeUInt32LE(length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(start, 42);
    directory.push(central, name);
  }

  for (const [name, xml] of Object.entries(files)) await entry(name, [xml]);
  async function* worksheet() {
    yield `${header}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`;
    for await (const row of rows) {
      yield `<row>${row.map((value) => `<c t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`).join("")}</row>`;
    }
    yield "</sheetData></worksheet>";
  }
  await entry("xl/worksheets/sheet1.xml", worksheet());

  const start = offset;
  for (const part of directory) await write(part);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(offset - start, 12);
  end.writeUInt32LE(start, 16);
  await write(end);
}

module.exports = { writeXlsx, writeText };
