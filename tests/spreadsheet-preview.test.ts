import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpreadsheetPreview } from '../src/admin/components/spreadsheet-preview';

test('workbook view renders actual headers once, embedded photos and bottom worksheet tabs', () => {
  const html = renderToStaticMarkup(createElement(SpreadsheetPreview, { sheets: [{name:'Products',columns:2,rows:[['Photo','SKU'],['','SKU-1']],headers:['Photo','SKU'],headerRow:0,truncated:false,images:[{row:1,column:0,width:96,height:96,src:'data:image/png;base64,AAAA'}]}] }));
  assert.match(html, /data:image\/png/);
  assert.equal((html.match(/>Photo<\/th>/g) ?? []).length,1);
  assert.doesNotMatch(html, />Photo<\/span>/);
  assert.match(html, /SKU-1/);
  assert.ok(html.indexOf('</table>') < html.indexOf('Workbook sheets'));
  assert.doesNotMatch(html, /truncated|Values only|formatting omitted/);
  assert.match(html, /overflow-auto/);
});
test('header-only view names columns and describes empty data', () => {
  const html = renderToStaticMarkup(createElement(SpreadsheetPreview,{sheets:[{name:'Products',columns:1,rows:[['Product']],headers:['Product'],headerRow:0,truncated:false}]}));
  assert.match(html, />Product<\/th>/);
  assert.match(html, /No data rows/);
});

test('worksheet gutter starts at one after promoting headers and has an empty corner', () => {
  const html = renderToStaticMarkup(createElement(SpreadsheetPreview, { sheets: [{name:'Products', columns:1, rows:[['Product'], ['Jacket'], [], ['Bottle']], headers:['Product'], headerRow:0, truncated:false}] }));
  assert.match(html, /scope="col" aria-label="Row numbers"[^>]*><\/th>/);
  assert.doesNotMatch(html, />Row<\/th>/);
  for (const number of [1,2,3]) assert.match(html, new RegExp('scope="row"[^>]*>'+number+'<\\/th>'));
  assert.doesNotMatch(html, /scope="row"[^>]*>4<\/th>/);
});

test('worksheet gutter also starts at one when there is no promoted header', () => {
  const html = renderToStaticMarkup(createElement(SpreadsheetPreview, { sheets: [{name:'Values',columns:1,rows:[['12'],['34']],truncated:false}] }));
  assert.match(html, /scope="row"[^>]*>1<\/th>/);
  assert.match(html, /scope="row"[^>]*>2<\/th>/);
  assert.match(html, />A<\/th>/);
});
