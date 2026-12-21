import { normalizeNotificationLocale } from './notifications/presentation-locale.js';
/** Only presentation metadata. Never use an operator's language for another recipient. */
export function customerEmailLocale(value: unknown): 'en' | 'de' {
  return normalizeNotificationLocale(value);
}
/** Preserve the original English argument list for existing callers and test contracts. */
export function emailLocaleArgs(value: unknown): [] | ['de'] {
  return customerEmailLocale(value) === 'de' ? ['de'] : [];
}
export function emailLocaleFields(value: unknown): { locale?: 'de' } {
  return customerEmailLocale(value) === 'de' ? { locale: 'de' } : {};
}
/** Header is supplied by the visitor's own form, not by an operator sending to someone else. */
export function visitorEmailLocale(value: unknown): 'en' | 'de' {
  return customerEmailLocale(typeof value === 'string' ? value.split(',')[0]?.split(';')[0]?.trim() : undefined);
}

import type { Prisma } from '@prisma/client';
/** Unknown invitations use English. A unique verified mailbox holder supplies their own saved preference. */
export async function verifiedRecipientEmailLocaleArgs(
  client: Pick<Prisma.TransactionClient, 'user'>,
  email: string,
): Promise<[] | ['de']> {
  const recipients = await client.user.findMany({
    where: { email: { equals: email.trim(), mode: 'insensitive' }, emailVerifiedAt: { not: null } },
    select: { locale: true },
    take: 2,
  });
  return recipients.length === 1 ? emailLocaleArgs(recipients[0]?.locale) : [];
}
