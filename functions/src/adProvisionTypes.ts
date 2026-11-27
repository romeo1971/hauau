export interface AdAsset {
  key: string;
  title: string;
  owner: string;
  video: Buffer;
  cover: Buffer;
}

export interface AdPlan {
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
