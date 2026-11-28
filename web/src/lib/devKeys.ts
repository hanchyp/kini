import { mnemonicToAccount, type HDAccount } from "viem/accounts";

/**
 * anvil's public default mnemonic. Every key derived from it is public, so these accounts are only
 * ever used on the local fork / anvil. Server routes and the dev connector both refuse other chains.
 */
export const DEV_MNEMONIC = "test test test test test test test test test test test junk";

/** anvil account #9 signs quotes on local chains when UNDERWRITER_PRIVATE_KEY is not set. */
export const DEV_UNDERWRITER_INDEX = 9;

export function devAccount(index: number): HDAccount {
  return mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index });
}
