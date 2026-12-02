import {HttpsError} from 'firebase-functions/v2/https';

// Older ownerStorage documents have only paidUntil. Once a gift is issued,
// paidUntil remains the effective deadline for all existing Premium readers.
export function billingUntil(data?: FirebaseFirestore.DocumentData) {
  return Number(data?.billingUntil ?? data?.paidUntil ?? 0);
}

export const premiumGiftUnits = ['months', 'weeks', 'days'] as const;
type GiftUnit = typeof premiumGiftUnits[number];
const limits = {months: 12, weeks: 24, days: 31};

export function premiumGiftFields(data: Partial<Record<GiftUnit, unknown>>) {
  const fields: Partial<Record<GiftUnit, unknown>> = {};
  for (const unit of premiumGiftUnits) {
    if (data[unit] !== undefined) fields[unit] = data[unit];
  }
  return fields;
}

export function premiumGiftPeriod(data: FirebaseFirestore.DocumentData | undefined, count: number, now: number, unit: GiftUnit = 'months') {
  if (!Number.isSafeInteger(count) || count < 1 || count > limits[unit]) {
    throw new HttpsError('invalid-argument', 'Ungültige Laufzeit für das Premium-Geschenk.');
  }
  const start = Math.max(now, data?.paidUntil ?? 0);
  const date = new Date(start);
  if (unit === 'months') {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + count + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  } else {
    date.setUTCDate(date.getUTCDate() + count * (unit === 'weeks' ? 7 : 1));
  }
  const giftUntil = date.getTime();
  if (!Number.isFinite(giftUntil) || date.getUTCFullYear() > 9999) {
    throw new HttpsError('invalid-argument', 'Die Laufzeit liegt außerhalb des gültigen Datumsbereichs.');
  }
  return {
    start,
    entitlement: {
      plan: data?.plan === 'year' ? 'year' : 'month',
      billingUntil: billingUntil(data),
      giftUntil, paidUntil: giftUntil,
      publicationEpoch: (data?.paidUntil ?? 0) >= now ? data?.publicationEpoch ?? 0 : now,
    },
  };
}
