/**
 * A card's name when none was given: the bank its statement names ("TD card"), or "My card" when the
 * statement didn't say. The name can be changed later in Settings › Cards.
 */
export function cardName(given: string, bankName: string | undefined): string {
  const name = given.trim();
  if (name) return name;
  const bank = (bankName ?? '').trim();
  return bank && bank.toLowerCase() !== 'unknown' ? `${bank} card` : 'My card';
}
