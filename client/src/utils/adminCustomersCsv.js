/** CSV helpers for admin customer export (QA-05). Mirrors server escaping. */

export function escapeCsvCell(value) {
  if (value == null) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function customersToCsvRows(customers) {
  const header = ['ID', 'Name', 'Email', 'Phone', 'Orders', 'Total Spent (paid)', 'Last Order', 'Joined'];
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const c of customers || []) {
    lines.push([
      c.id,
      c.name,
      c.email,
      c.phone,
      c.orderCount,
      c.totalSpent,
      c.lastOrderAt ? new Date(c.lastOrderAt).toISOString() : '',
      c.createdAt ? new Date(c.createdAt).toISOString() : '',
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}
