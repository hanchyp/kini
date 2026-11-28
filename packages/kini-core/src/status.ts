/** Mirrors KiniPool.Status (the enum's uint8 value). */
export const InvoiceStatus = {
  None: 0,
  Created: 1,
  Approved: 2,
  Financed: 3,
  Repaid: 4,
  Defaulted: 5,
  Cancelled: 6,
} as const;

export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const statusLabel: Record<InvoiceStatus, string> = {
  0: "Unknown",
  1: "Waiting for buyer approval",
  2: "Ready to cash out",
  3: "Financed",
  4: "Paid",
  5: "Defaulted",
  6: "Cancelled",
};
