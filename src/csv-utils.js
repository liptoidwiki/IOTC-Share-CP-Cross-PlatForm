function csvCell(value) {
  let text = String(value ?? '');
  // Prefix formula-like values to prevent spreadsheet formula injection.
  if (/^\s*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
function toCsv(columns, records) {
  const rows = [columns, ...records.map(record => columns.map(key => record?.[key] ?? ''))];
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
module.exports = { csvCell, toCsv };
