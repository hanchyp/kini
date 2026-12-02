import { createConnector } from "wagmi";
import {
  createWalletClient,
  http,
  numberToHex,
  SwitchChainError,
  type Address,
  type Chain,
  type Hex,
  type TypedDataDefinition,
} from "viem";
import { devAccount } from "./devKeys";

/**
 * One-click dev accounts for the LOCAL fork / anvil only, so the three Kini roles can be shown
 * side by side without three browser wallets.
 *
 * They are anvil's public default accounts (see devKeys.ts): anyone can derive these keys.
 * The connector refuses every chain that is not local, so it can never sign on Aevum testnet.
 */
export type DevRole = "lp" | "buyer" | "supplier" | "buyer2";

export const devRoles: { role: DevRole; index: number; name: string; title: string }[] = [
  { role: "lp", index: 1, name: "Lina", title: "Funder (LP)" },
  { role: "buyer", index: 2, name: "Acme Corp", title: "Buyer" },
  { role: "supplier", index: 3, name: "Studio Nara", title: "Supplier" },
  { role: "buyer2", index: 4, name: "Shady Co", title: "Buyer (defaults)" },
];

export const devConnectorId = (role: DevRole) => `kini-dev-${role}`;

/** Remembers the last dev role so wagmi's own reconnect restores it after a reload. */
const ROLE_KEY = "kini:dev-role";
function savedRole(): string | null {
  try {
    return typeof window === "undefined" ? null : localStorage.getItem(ROLE_KEY);
  } catch {
    return null;
  }
}
function saveRole(role: DevRole | null) {
  try {
    if (role) localStorage.setItem(ROLE_KEY, role);
    else localStorage.removeItem(ROLE_KEY);
  } catch {
    // Storage blocked: the role is simply not remembered.
  }
}

/** Name of a dev account by address, for labels in tables ("Acme Corp" instead of 0x3C44…). */
export function devName(address: string | undefined): string | undefined {
  if (!address) return undefined;
  const lower = address.toLowerCase();
  return devRoles.find((r) => devAccount(r.index).address.toLowerCase() === lower)?.name;
}

/** JSON-RPC typed data arrives with numbers as strings; viem's signer wants bigint for uints. */
function reviveTypedData(raw: unknown): TypedDataDefinition {
  const data = (typeof raw === "string" ? JSON.parse(raw) : raw) as {
    domain: Record<string, unknown>;
    types: Record<string, { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, unknown>;
  };
  const types = { ...data.types };
  delete types.EIP712Domain;
  const revive = (typeName: string, value: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const field of types[typeName] ?? []) {
      const v = value[field.name];
      if (/^u?int\d*$/.test(field.type)) out[field.name] = BigInt(v as string);
      else if (types[field.type]) out[field.name] = revive(field.type, v as Record<string, unknown>);
      else out[field.name] = v;
    }
    return out;
  };
  const domain = { ...data.domain };
  if (domain.chainId !== undefined) domain.chainId = Number(domain.chainId);
  return {
    domain,
    types,
    primaryType: data.primaryType,
    message: revive(data.primaryType, data.message),
  } as unknown as TypedDataDefinition;
}

export function devConnector(role: DevRole, localChains: Chain[]) {
  const info = devRoles.find((r) => r.role === role)!;
  const account = devAccount(info.index);
  let chainId = localChains[0]!.id;
  let connected = false;

  const chainById = (id: number) => localChains.find((c) => c.id === id);

  return createConnector((config) => ({
    id: devConnectorId(role),
    name: `${info.name} · ${info.title}`,
    type: "kiniDev",
    async setup() {},
    async connect(params?: { chainId?: number }) {
      if (params?.chainId && chainById(params.chainId)) chainId = params.chainId;
      connected = true;
      saveRole(role);
      // wagmi's connect() return type depends on generics; the runtime shape is accounts + chainId.
      return { accounts: [account.address] as readonly Address[], chainId } as never;
    },
    async disconnect() {
      connected = false;
      if (savedRole() === role) saveRole(null);
    },
    async getAccounts() {
      return connected ? [account.address] : [];
    },
    async getChainId() {
      return chainId;
    },
    async isAuthorized() {
      return savedRole() === role;
    },
    async switchChain({ chainId: next }: { chainId: number }) {
      const chain = chainById(next);
      if (!chain) throw new SwitchChainError(new Error("Dev accounts only work on the local fork or anvil."));
      chainId = next;
      config.emitter.emit("change", { chainId: next });
      return chain;
    },
    onAccountsChanged() {},
    onChainChanged(id: string) {
      config.emitter.emit("change", { chainId: Number(id) });
    },
    onDisconnect() {
      connected = false;
      config.emitter.emit("disconnect");
    },
    async getProvider() {
      const request = async ({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> => {
        const chain = chainById(chainId);
        if (!chain) throw new Error("Dev accounts only work on the local fork or anvil.");
        const wallet = createWalletClient({ account, chain, transport: http(chain.rpcUrls.default.http[0]) });
        switch (method) {
          case "eth_accounts":
          case "eth_requestAccounts":
            return connected || method === "eth_requestAccounts" ? [account.address] : [];
          case "eth_chainId":
            return numberToHex(chainId);
          case "eth_signTypedData_v4":
            return account.signTypedData(reviveTypedData(params?.[1]));
          case "personal_sign":
            return account.signMessage({ message: { raw: params?.[0] as Hex } });
          case "eth_sendTransaction": {
            const tx = params?.[0] as { to?: Address; data?: Hex; value?: Hex; gas?: Hex };
            return wallet.sendTransaction({
              to: tx.to,
              data: tx.data,
              value: tx.value ? BigInt(tx.value) : undefined,
              gas: tx.gas ? BigInt(tx.gas) : undefined,
              type: "legacy",
            });
          }
          case "wallet_switchEthereumChain": {
            const next = Number((params?.[0] as { chainId: Hex }).chainId);
            if (!chainById(next)) throw new SwitchChainError(new Error("Dev accounts only work locally."));
            chainId = next;
            config.emitter.emit("change", { chainId: next });
            return null;
          }
          case "wallet_addEthereumChain":
          case "wallet_watchAsset":
            return true;
          default:
            return wallet.request({ method, params } as never);
        }
      };
      return { request, on() {}, removeListener() {} };
    },
  }));
}
