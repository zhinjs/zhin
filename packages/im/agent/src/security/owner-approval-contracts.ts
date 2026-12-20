import type { DeliveryTarget } from '@zhin.js/kernel';

/** Existing Owner-wide policy, anchored to the non-reusable logical account identity. */
export interface OwnerApprovalAddress {
  readonly endpoint: DeliveryTarget['endpoint'];
  readonly ownerId: string;
}
