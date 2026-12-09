import { strict as assert } from "node:assert";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { parseCsv, readSpreadsheet, columnLetter } from "../src/admin/lib/preview-spreadsheet";

test("CSV preserves quoted separators, multiline values and empty cells as text", () => {
  const sheet = parseCsv('\uFEFFname;note;value\r\nAlice;"line 1\nline 2";"=HYPERLINK(""evil"")"\r\nBob;;');
  assert.deepEqual(sheet.rows, [["name", "note", "value"], ["Alice", "line 1\nline 2", '=HYPERLINK("evil")'], ["Bob", "", ""]]);
  assert.equal(columnLetter(0), "A");
  assert.equal(columnLetter(26), "AA");
});
test("CSV enforces display bounds and rejects malformed quotes", () => {
  const sheet = parseCsv(Array.from({ length: 510 }, (_, i) => `${i},b`).join('\n'));
  assert.equal(sheet.rows.length, 500);
  assert.equal(sheet.truncated, true);
  assert.throws(() => parseCsv('a,"unterminated'), /CSV/);
});
test("XLSX preserves sheets and blank row positions and shows cached formula results only", async () => {
  const workbook = new ExcelJS.Workbook();
  const first = workbook.addWorksheet("First");
  first.getCell("B3").value = { formula: "1+1", result: 2 };
  first.getCell("C3").value = { text: "link label", hyperlink: "https://example.com" };
  workbook.addWorksheet("Empty");
  const data = await workbook.xlsx.writeBuffer();
  const sheets = await readSpreadsheet(new Uint8Array(data), "xlsx");
  assert.equal(sheets.length, 2);
  assert.deepEqual(sheets[0].rows, [["", "", ""], ["", "", ""], ["", "2", "link label"]]);
  assert.deepEqual(sheets[1].rows, []);
});

test("XLSX preview refuses archives declaring excessive expansion before parsing", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Sheet").getCell("A1").value = "example";
  const data = new Uint8Array(await workbook.xlsx.writeBuffer());
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let offset = 0; offset < data.length - 46; offset++) {
    if (view.getUint32(offset, true) === 0x02014b50) { view.setUint32(offset + 24, 100 * 1024 * 1024, true); break; }
  }
  await assert.rejects(() => readSpreadsheet(data, "xlsx"), /expanded|expansion/);
});

test('CSV header convention retains source rows and declines ambiguous headers', () => {
  const sheet = parseCsv('Name,Price\nShirt,12.5');
  assert.deepEqual(sheet.headers, ['Name','Price']);
  assert.equal(sheet.headerRow, 0);
  assert.equal(sheet.rows.length, 2);
  assert.equal(parseCsv('A,A\nx,y').headerRow, undefined);
  assert.equal(parseCsv(',B\nx,y').headerRow, undefined);
  assert.equal(parseCsv('Name,Price\n').truncated, false);
});
test('XLSX reader displays embedded PNG, workbook headers, sizes and numeric format', async () => {
  const workbook = new ExcelJS.Workbook();
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=';
  for (const name of ['Spring','Summer']) {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = [{header:'Photo',width:20},{header:'Price',width:16,style:{numFmt:'$0.00'}}];
    sheet.getRow(1).font = {bold:true};
    for (let row = 2; row <= 4; row++) {
      sheet.getCell(row,2).value = 12.5;
      sheet.getRow(row).height = 84;
      const imageId = workbook.addImage({base64:pixel,extension:'png'});
      sheet.addImage(imageId,{tl:{col:0,row:row-1},ext:{width:96,height:96}});
    }
  }
  const sheets = await readSpreadsheet(new Uint8Array(await workbook.xlsx.writeBuffer()), 'xlsx');
  assert.equal(sheets.length, 2);
  for (const sheet of sheets) {
    assert.deepEqual(sheet.headers,['Photo','Price']);
    assert.equal(sheet.rows[1][1], '$12.50');
    assert.equal(sheet.images?.length,3);
    assert.equal(sheet.images?.[0].row,1);
    assert.ok(sheet.images?.[0].src?.startsWith('data:image/png;base64,'));
    assert.equal(sheet.widths?.[0],140);
    assert.equal(sheet.rowHeights?.[1],112);
    assert.equal(sheet.truncated,false);
  }
});
test('unsupported embedded bytes never become an image source; formulas without cache stay blank', async () => {
  const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Safe');
  sheet.addRow(['Photo','Value']); sheet.getCell('B2').value = {formula:'HYPERLINK("https://example.com")'};
  const imageId = workbook.addImage({base64:'data:image/png;base64,AAAA',extension:'png'});
  sheet.addImage(imageId,{tl:{col:0,row:1},ext:{width:96,height:96}});
  const [result] = await readSpreadsheet(new Uint8Array(await workbook.xlsx.writeBuffer()),'xlsx');
  assert.equal(result.rows[1][1],'');
  assert.equal(result.images?.[0].src,undefined);
  assert.equal(result.images?.[0].unsupported,true);
});
test('CSV reports actual text truncation including escaped quotes', () => {
  assert.equal(parseCsv('Title\n' + 'x'.repeat(10000)).truncated, false);
  assert.equal(parseCsv('Title\n' + 'x'.repeat(10001)).truncated, true);
  const sheet = parseCsv('Title\n"' + '""'.repeat(10001) + '"');
  assert.equal(sheet.truncated, true);
  assert.equal(sheet.rows[1][0].length, 10000);
});

test('XLSX preview caps cumulative declared image pixels before passing sources to the browser', async () => {
  const workbook = new ExcelJS.Workbook();
  // Deliberately oversized declared PNG dimensions exercise preflight, not browser decoding.
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=', 'base64');
  pixel.writeUInt32BE(4000, 16); pixel.writeUInt32BE(4000, 20);
  for (const name of ['First', 'Second', 'Third']) {
    const sheet = workbook.addWorksheet(name); sheet.addRow(['Photo']); sheet.addRow(['']);
    const id = workbook.addImage({buffer:pixel as never,extension:'png'});
    sheet.addImage(id,{tl:{col:0,row:1},ext:{width:96,height:96}});
  }
  const sheets = await readSpreadsheet(new Uint8Array(await workbook.xlsx.writeBuffer()), 'xlsx');
  assert.equal(sheets.filter(sheet=>sheet.images?.[0].src).length, 2);
  assert.equal(sheets[2].images?.[0].src, undefined);
  assert.equal(sheets[2].images?.[0].unsupported, true);
});
