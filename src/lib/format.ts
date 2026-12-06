/** Client-safe formatting and explorer links (no server imports, no viem). */

export function formatAtomic(
  value: string | bigint | null | undefined,
  decimals: number,
  maxFrac = decimals,
  { pad = false }: { pad?: boolean } = {},
): string {
  if (value === null || value === undefined || value === "") return "—";
  const v = BigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(decimals, "0").slice(0, maxFrac);
  if (!pad) frac = frac.replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${w}${frac ? `.${frac}` : ""}`;
}

export const usdc = (atomic: string | bigint | null | undefined, maxFrac = 6) => formatAtomic(atomic, 6, maxFrac);
/** Fixed 6-decimal USDC for aligned numeric columns. */
export const usdcFixed = (atomic: string | bigint | null | undefined) => formatAtomic(atomic, 6, 6, { pad: true });
export const eth = (wei: string | bigint | null | undefined, maxFrac = 6) => formatAtomic(wei, 18, maxFrac);

export function shortHex(value: string | null | undefined, head = 6, tail = 4): string {
  if (!value) return "—";
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function timeAgo(iso: string | null | undefined, now: number): string {
  if (!iso || !now) return "—";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

export function duration(fromIso: string, toIso: string): string {
  const ms = Date.parse(toIso) - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 0) return "";
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}

export function clockTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toISOString().slice(11, 19) + " UTC";
}

export const links = {
  unichainTx: (hash: string) => `https://sepolia.uniscan.xyz/tx/${hash}`,
  unichainAddress: (addr: string) => `https://sepolia.uniscan.xyz/address/${addr}`,
  hashscanTx: (consensusTimestamp: string) => `https://hashscan.io/testnet/transaction/${consensusTimestamp}`,
  hashscanAccount: (id: string) => `https://hashscan.io/testnet/account/${id}`,
};
