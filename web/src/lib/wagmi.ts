import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import type { Chain } from "viem";
import { createConfig, http, type Transport } from "wagmi";
import { devConnector, devRoles } from "./devAccounts";
import { networks, walletConnectProjectId } from "./env";

const appName = "Kini";

// With a WalletConnect project id: extension wallets + QR for mobile wallets.
// Without one: any injected browser wallet (MetaMask, Rabby, …) still works.
const walletConnectors = connectorsForWallets(
  walletConnectProjectId
    ? [
        { groupName: "Popular", wallets: [metaMaskWallet, rabbyWallet, walletConnectWallet] },
        { groupName: "More", wallets: [injectedWallet] },
      ]
    : [{ groupName: "Browser wallet", wallets: [injectedWallet] }],
  { appName, projectId: walletConnectProjectId ?? "not-set" },
);

const chains = networks.map((n) => n.chain) as [Chain, ...Chain[]];

// Dev accounts exist only when a local network is configured, and only sign on those chains.
const localChains = networks.filter((n) => n.local).map((n) => n.chain);
const devConnectors = localChains.length ? devRoles.map((r) => devConnector(r.role, localChains)) : [];

export const wagmiConfig = createConfig({
  chains,
  connectors: [...walletConnectors, ...devConnectors],
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])) as Record<number, Transport>,
  ssr: true,
});
