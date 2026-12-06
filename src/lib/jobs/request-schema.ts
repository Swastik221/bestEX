/**
 * Swap request validation shared by the browser form and POST /api/jobs.
 * Client-safe: no server imports. The server re-validates every request;
 * the form uses the same rules only to show errors early.
 *
 * Supported today: ETH → USDC on the Uniswap v4 ETH/USDC pool (Unichain Sepolia).
 */
import { isAddress, type Address } from "viem";

export const SUPPORTED_PAIRS = [{ tokenIn: "ETH", tokenOut: "USDC" }] as const;
/** Mirrors MAX_AMOUNT_IN_WEI and MAX_SLIPPAGE_BPS in the orchestrator (asserted equal in tests). */
export const LIMITS = {
  maxAmountWei: 10n ** 16n, // 0.01 ETH
  maxFeeAtomic: 1_000_000n, // 1 USDC
  minSlippageBps: 1,
  maxSlippageBps: 300,
} as const;

export const DEFAULTS = { tokenIn: "ETH", tokenOut: "USDC", amountInEth: "0.001", maxFeeUsdc: "0.05", maxSlippageBps: "100" } as const;

export type SwapRequestRaw = {
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountInEth?: unknown;
  recipient?: unknown;
  maxFeeUsdc?: unknown;
  maxSlippageBps?: unknown;
};

export type SwapRequestField = "tokenIn" | "tokenOut" | "amountInEth" | "recipient" | "maxFeeUsdc" | "maxSlippageBps";

export type ValidSwapRequest = {
  tokenIn: "ETH";
  tokenOut: "USDC";
  amountInWei: bigint;
  maxFeeAtomic: bigint;
  maxSlippageBps: number;
  /** null only when the caller allowed a server-side default recipient. */
  recipient: Address | null;
};

export type ValidationResult =
  | { ok: true; value: ValidSwapRequest }
  | { ok: false; fieldErrors: Partial<Record<SwapRequestField, string>> };

/** Exact decimal → atomic units. Returns null for anything that is not a plain non-negative decimal. */
export function parseUnitsStrict(value: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > decimals) return null;
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");

export function validateSwapRequest(raw: SwapRequestRaw, opts: { requireRecipient: boolean }): ValidationResult {
  const errors: Partial<Record<SwapRequestField, string>> = {};

  const tokenIn = str(raw.tokenIn) || DEFAULTS.tokenIn;
  const tokenOut = str(raw.tokenOut) || DEFAULTS.tokenOut;
  if (!SUPPORTED_PAIRS.some((p) => p.tokenIn === tokenIn && p.tokenOut === tokenOut)) {
    errors.tokenIn = `Unsupported pair ${tokenIn} → ${tokenOut}. This build supports ETH → USDC only.`;
  }

  const amountStr = str(raw.amountInEth);
  const amountWei = amountStr ? parseUnitsStrict(amountStr, 18) : null;
  if (!amountStr) errors.amountInEth = "Enter an amount to swap.";
  else if (amountWei === null) errors.amountInEth = "Enter a plain decimal amount, e.g. 0.001 (max 18 decimals).";
  else if (amountWei <= 0n) errors.amountInEth = "Amount must be greater than 0.";
  else if (amountWei > LIMITS.maxAmountWei) errors.amountInEth = "Amount must be at most 0.01 ETH (testnet inventory limit).";

  const feeStr = str(raw.maxFeeUsdc);
  const feeAtomic = feeStr ? parseUnitsStrict(feeStr, 6) : null;
  if (!feeStr) errors.maxFeeUsdc = "Enter a maximum execution fee.";
  else if (feeAtomic === null) errors.maxFeeUsdc = "Enter a plain decimal fee, e.g. 0.05 (max 6 decimals).";
  else if (feeAtomic <= 0n) errors.maxFeeUsdc = "Maximum fee must be greater than 0.";
  else if (feeAtomic > LIMITS.maxFeeAtomic) errors.maxFeeUsdc = "Maximum fee must be at most 1 USDC.";

  const slipStr = str(raw.maxSlippageBps);
  const slip = /^\d+$/.test(slipStr) ? Number(slipStr) : NaN;
  if (!slipStr) errors.maxSlippageBps = "Enter a maximum slippage in basis points.";
  else if (!Number.isInteger(slip)) errors.maxSlippageBps = "Slippage must be a whole number of basis points.";
  else if (slip < LIMITS.minSlippageBps || slip > LIMITS.maxSlippageBps) errors.maxSlippageBps = "Slippage must be between 1 and 300 bps (0.01%–3%).";

  const recipientStr = str(raw.recipient);
  let recipient: Address | null = null;
  if (!recipientStr) {
    if (opts.requireRecipient) errors.recipient = "Enter the wallet address that should receive the USDC.";
  } else if (!isAddress(recipientStr, { strict: false })) {
    errors.recipient = "Enter a valid 0x-prefixed 20-byte EVM address.";
  } else {
    recipient = recipientStr as Address;
  }

  if (Object.keys(errors).length) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: { tokenIn: "ETH", tokenOut: "USDC", amountInWei: amountWei!, maxFeeAtomic: feeAtomic!, maxSlippageBps: slip, recipient },
  };
}
