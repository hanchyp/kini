import { encodeAbiParameters, keccak256, stringToBytes, toHex, type Address, type Hex } from "viem";

/** Mirrors KiniPool.ACTION_*: an EIP-3009 authorization is bound to one of these actions. */
export const ACTION_DEPOSIT = keccak256(stringToBytes("KINI_DEPOSIT"));
export const ACTION_COLLATERAL = keccak256(stringToBytes("KINI_COLLATERAL"));
export const ACTION_REPAY = keccak256(stringToBytes("KINI_REPAY"));

/** Mirrors KiniPool.authorizationNonce: keccak256(abi.encode(pool, action, salt)). */
export function authorizationNonce(pool: Address, action: Hex, salt: Hex): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "bytes32" }, { type: "bytes32" }], [pool, action, salt]),
  );
}

/** Nonce a buyer signs for `repayWithAuthorization(id, ...)`, including autopay. */
export function repayNonce(pool: Address, invoiceId: bigint): Hex {
  return authorizationNonce(pool, ACTION_REPAY, toHex(invoiceId, { size: 32 }));
}

/** Fresh 32-byte salt for deposit and collateral authorizations. */
export function randomSalt(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}
