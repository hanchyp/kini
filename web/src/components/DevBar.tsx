"use client";

import { useState } from "react";
import { useAccount, useConnect, useConnectors, useDisconnect } from "wagmi";
import { devConnectorId, devRoles, type DevRole } from "@/lib/devAccounts";
import { devAccount } from "@/lib/devKeys";
import { formatUsd } from "@kini/core";
import { useKini, useTokenBalance } from "@/lib/kini";
import { useNetwork } from "@/lib/network";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Local fork only: switch between the demo roles in one click, top up tUSD8 and move chain time
 * forward (due dates and the grace period are minutes long with the demo parameters).
 */
export function DevBar() {
  const { net } = useNetwork();
  const { chainId } = useKini();
  const { address, connector } = useAccount();
  const connectors = useConnectors();
  const { connectAsync } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const queryClient = useQueryClient();
  const balance = useTokenBalance(address);
  const [msg, setMsg] = useState<string | null>(null);

  const activeRole = devRoles.find((r) => connector?.id === devConnectorId(r.role))?.role;

  async function become(role: DevRole) {
    const target = connectors.find((c) => c.id === devConnectorId(role));
    if (!target) return;
    try {
      if (connector) await disconnectAsync();
      await connectAsync({ connector: target, chainId });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not switch account.");
    }
  }

  async function dev(body: Record<string, unknown>, ok: (r: Record<string, string>) => string) {
    setMsg(null);
    const res = await fetch("/api/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId, ...body }) });
    const data = (await res.json()) as Record<string, string>;
    setMsg(res.ok ? ok(data) : (data.error ?? "Failed."));
    await queryClient.invalidateQueries();
  }

  if (!net.local) return null;

  return (
    <div className="devbar" role="region" aria-label="Local demo tools">
      <div className="shell">
        <span className="devbar-label">Demo accounts · local fork</span>
        <div className="devbar-roles">
          {devRoles.map((r) => (
            <button
              key={r.role}
              type="button"
              className="devbar-role"
              aria-pressed={activeRole === r.role}
              title={devAccount(r.index).address}
              onClick={() => void become(r.role)}
            >
              <strong>{r.name}</strong>
              <span>{r.title}</span>
            </button>
          ))}
        </div>
        <div className="devbar-tools">
          {address && (
            <>
              <span className="mono">{balance.data !== undefined ? `${formatUsd(balance.data)} tUSD8` : "…"}</span>
              <button type="button" className="btn small secondary" onClick={() => void dev({ action: "fund", address }, (r) => `Balance: ${formatUsd(BigInt(r.balance))} tUSD8`)}>
                +1,000 tUSD8
              </button>
            </>
          )}
          <button type="button" className="btn small ghost" onClick={() => void dev({ action: "time", seconds: 90 }, () => "Moved time forward 90 s")}>
            +90 s
          </button>
          <button type="button" className="btn small ghost" onClick={() => void dev({ action: "time", seconds: 86_400 }, () => "Moved time forward 1 day")}>
            +1 day
          </button>
        </div>
        {msg && <span className="devbar-msg">{msg}</span>}
      </div>
    </div>
  );
}
