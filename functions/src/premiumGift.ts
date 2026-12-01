import {HttpsError} from 'firebase-functions/v2/https';

// Older ownerStorage documents have only paidUntil. Once a gift is issued,
// paidUntil remains the effective deadline for all existing Premium readers.
export function billingUntil(data?: FirebaseFirestore.DocumentData) {
  return Number(data?.billingUntil ?? data?.paidUntil ?? 0);
}

export function premiumGiftPeriod(data: FirebaseFirestore.DocumentData | undefined, months: number, now: number) {
  if (!Number.isSafeInteger(months) || months < 1) {
    throw new HttpsError('invalid-argument', 'Bitte eine positive ganze Monatsanzahl eingeben.');
  }
  const start = Math.max(now, data?.paidUntil ?? 0);
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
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
