const needsQuotes = /[",\r\n]/;
// spreadsheets treat these as start of a formula
const formulaStart = /^[=+\-@\t\r]/;

const toCell = (value) => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (formulaStart.test(text)) text = `'${text}`;
  return needsQuotes.test(text) ? `"${text.replaceAll("\"", "\"\"")}"` : text;
};

// columns is [{ key, header }]
const toCsv = (columns, rows) =>
  [
    columns.map((column) => toCell(column.header)),
    ...rows.map((row) => columns.map((column) => toCell(row[column.key]))),
  ]
    .map((cells) => cells.join(","))
    .join("\r\n");

module.exports = { toCsv };
