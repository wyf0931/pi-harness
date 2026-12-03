import { parse } from 'csv-parse/browser/esm/sync'

const maxRows = 100
const maxColumns = 50

export default function ArtifactCsv({ text }: { text: string }) {
  let records: string[][]
  try {
    records = parse(text, { bom: true, relax_column_count: true, skip_empty_lines: true, to: maxRows + 2 })
  } catch {
    return <><p className="control-muted">The CSV could not be parsed. Showing the source text.</p>
      <pre className="skill-preview">{text}</pre></>
  }
  const [headers, ...rows] = records
  if (!headers) return <p className="control-muted">This CSV is empty.</p>
  const columns = Math.min(maxColumns, Math.max(headers.length, ...rows.map(row => row.length)))
  const indexes = Array.from({ length: columns }, (_, index) => index)
  return <>
    {(rows.length > maxRows || records.some(row => row.length > maxColumns)) &&
      <p className="control-muted">Showing up to {maxRows} rows and {maxColumns} columns.</p>}
    <table className="table artifact-csv" aria-label="CSV preview">
      <thead><tr>{indexes.map(index => <th scope="col" key={index}>{headers[index] || 'Column ' + (index + 1)}</th>)}</tr></thead>
      <tbody>{rows.slice(0, maxRows).map((row, index) => <tr key={index}>
        {indexes.map(column => <td key={column}>{row[column]}</td>)}
      </tr>)}</tbody>
    </table>
  </>
}
