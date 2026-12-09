import { Tabs } from "@medusajs/ui";
import { useState } from "react";
import { columnLetter, type PreviewSheet } from "../lib/preview-spreadsheet";

/** Read-only workbook view. The display gutter counts visible rows; image anchors retain worksheet indexes. */
export function SpreadsheetPreview({ sheets }: { sheets: PreviewSheet[] }) {
  const [active, setActive] = useState("0");
  if (!sheets.length) return <div className="text-ui-fg-subtle p-4 text-sm">No worksheets.</div>;
  return <Tabs value={Number(active) < sheets.length ? active : "0"} onValueChange={setActive} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    {sheets.map((sheet, index) => <Tabs.Content key={index} value={String(index)} tabIndex={0} aria-label={`${sheet.name}, read-only worksheet`} className="m-0 min-h-0 min-w-0 flex-1 overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-border-interactive">
      {String(index) === (Number(active) < sheets.length ? active : "0") && <><table className="text-ui-fg-base w-max min-w-full border-collapse text-sm" aria-label={sheet.name}>
        <colgroup><col style={{ width: 48 }} />{Array.from({ length: sheet.columns }, (_, col) => <col key={col} style={{ width: sheet.widths?.[col] ?? 144 }} />)}</colgroup>
        <thead className="bg-ui-bg-subtle sticky top-0 z-20"><tr><th scope="col" aria-label="Row numbers" className="border-ui-border-base bg-ui-bg-subtle sticky left-0 z-30 min-w-12 border px-3 py-2 text-right font-medium" />{Array.from({ length: sheet.columns }, (_, col) => <th key={col} scope="col" className="border-ui-border-base border px-3 py-2 text-left font-medium" style={{ minWidth: sheet.widths?.[col] ?? 144 }}>{sheet.headers?.[col] ?? columnLetter(col)}</th>)}</tr></thead>
        <tbody>{sheet.rows.map((row, rowIndex) => {
          if (rowIndex === sheet.headerRow) return null;
          const displayRow = rowIndex + 1 - (sheet.headerRow !== undefined && rowIndex > sheet.headerRow ? 1 : 0);
          return <tr key={rowIndex} style={{ height: sheet.rowHeights?.[rowIndex] }}>
          <th scope="row" className="border-ui-border-base bg-ui-bg-subtle text-ui-fg-subtle sticky left-0 z-10 border px-3 py-2 text-right align-middle font-normal tabular-nums">{displayRow}</th>
          {Array.from({ length: sheet.columns }, (_, col) => {
            const style = sheet.styles?.[`${rowIndex}:${col}`];
            const images = sheet.images?.filter(image => image.row === rowIndex && image.column === col) ?? [];
            return <td key={col} className="border-ui-border-base border px-3 py-2 align-middle" style={{ backgroundColor: style?.background, color: style?.color, fontWeight: style?.bold ? 600 : undefined, textAlign: style?.numeric ? "right" : undefined, maxWidth: 480 }}>
              {images.map((image, imageIndex) => image.src ? <img key={imageIndex} src={image.src} alt={`${sheet.headers?.[col] ?? 'Worksheet image'}, row ${displayRow}`} width={image.width} height={image.height} className="max-w-full object-contain" style={{ width: image.width, height: image.height }} /> : <span key={imageIndex} className="text-ui-fg-muted text-xs">Image unavailable</span>)}
              {row[col] && <span className="whitespace-pre-wrap break-words">{row[col]}</span>}
            </td>;
          })}
        </tr>;
        })}</tbody>
      </table>
      {sheet.rows.length === (sheet.headerRow === 0 ? 1 : 0) && <div className="text-ui-fg-subtle p-4 text-sm">No data rows.</div>}
      {sheet.truncated && <div role="status" className="text-ui-fg-subtle p-3 text-xs">This preview is truncated. Download the workbook to see all content.</div>}
    </>}</Tabs.Content>)}
    <div className="border-ui-border-base bg-ui-bg-subtle shrink-0 overflow-x-auto border-t px-3">
      <Tabs.List aria-label="Workbook sheets" className="w-max min-w-full justify-start gap-0 rounded-none bg-transparent p-0 shadow-none">
        {sheets.map((sheet, index) => <Tabs.Trigger key={index} value={String(index)} className="border-ui-border-base rounded-none border-x border-transparent px-4 py-2 shadow-none data-[state=active]:border-ui-border-base data-[state=active]:bg-ui-bg-base data-[state=active]:shadow-none">{sheet.name}</Tabs.Trigger>)}
      </Tabs.List>
    </div>
  </Tabs>;
}
