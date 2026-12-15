/**
 * Shared "walk-in" customers like Cash Sale or Website Sales: one customer record used for many different people.
 * For these a new quote starts with an empty contact (not the last person's), and the contact name typed on the
 * quote goes onto the invoice as the name on that invoice ("Cash Sale — Jacob").
 */
export function isCashCustomer(name?: string | null) {
  return /\b(cash|walk[\s-]?in|counter)\b|\bweb(site)?\s*sales?\b/i.test(name || "");
}
