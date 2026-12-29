/** A spreadsheet-ready CSV of purchases: what the person sees, one row each. */
export interface CsvTxn {
  transDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
  cardholder: string;
  category: string;
  confirmed: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number;
  reimbursePending?: boolean;
  note?: string;
  tags?: string[];
}

const HEADER = ['Date', 'Store', 'Original description', 'Amount', 'Category', 'Cardholder', 'Status', 'Confirmed', 'Tags', 'Note'];

/** Quote a cell when it needs it, and defuse cells a spreadsheet would run as a formula. */
export function csvCell(value: string): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function statusOf(t: CsvTxn): string {
  if (t.reimbursePending) return 'Owed back';
  if (t.reimbursed) return 'Paid back';
  if (t.partialPayAmount != null) return 'Split';
  return '';
}

export function toCsv(txns: CsvTxn[], nameOf: (description: string) => string = (d) => d): string {
  const rows = txns.map((t) => [
    t.transDate,
    nameOf(t.description),
    t.description,
    (t.isCredit ? -t.amount : t.amount).toFixed(2),
    t.category,
    t.cardholder || '',
    statusOf(t),
    t.confirmed ? 'Yes' : 'No',
    (t.tags ?? []).join(', '),
    t.note ?? '',
  ]);
  return [HEADER, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** A file name from what's in view, e.g. "spending-2026.csv" or "spending-dec-2026.csv". */
export function csvFileName(label: string): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `spending${slug ? `-${slug}` : ''}.csv`;
}

export function downloadCsv(csv: string, fileName: string): void {
  // The BOM lets Excel read accents correctly
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
