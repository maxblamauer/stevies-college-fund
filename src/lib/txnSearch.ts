/** Search in Transactions: by store name, the statement's own line, category, cardholder or amount */
export function matchesSearch(
  t: { description: string; category: string; cardholder?: string; amount: number },
  query: string,
  tidyName: string,
): boolean {
  const q = query.trim().toLowerCase().replace(/[$,]/g, '');
  if (!q) return true;
  return [t.description, tidyName, t.category, t.cardholder ?? '', t.amount.toFixed(2)]
    .some((v) => v.toLowerCase().includes(q));
}
