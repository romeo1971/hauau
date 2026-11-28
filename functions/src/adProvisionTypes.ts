export interface AdAsset {
  key: string;
  title: string;
  owner: string;
  video: Buffer;
  cover: Buffer;
}

export type MetaPlacement = 'facebook'|'instagram';
export type BookingChannel = MetaPlacement|'meta'|'tiktok';

export function bookingChannels(c:FirebaseFirestore.DocumentSnapshot):BookingChannel[]{
  if(c.get('facebookBudget')==null)return ['meta','tiktok'];
  const channels:BookingChannel[]=['facebook','instagram','tiktok'];
  return channels.filter(key=>c.get(key+'Budget')>0);
}
export function bookingProvider(channel:BookingChannel):'meta'|'tiktok'{
  return channel==='tiktok'?'tiktok':'meta';
}

export interface AdPlan {
  placement?: MetaPlacement;
  key: string;
  title: string;
  message: string;
  landingUrl: string;
  start: number;
  end: number;
  budgetCents: number;
  assets: AdAsset[];
}

// A provider can explicitly reject a write before creating an object.
// Timeouts and transport errors require read-back before any further creation.
export class RejectedAdWrite extends Error {}
export type ProvisionStep = (
  key: string, find: () => Promise<string | undefined>, create: () => Promise<string>
) => Promise<string>;
