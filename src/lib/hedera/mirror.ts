/**
 * Read-only Hedera Mirror Node client. Used to independently confirm that an
 * x402 settlement actually reached consensus with the expected transfers —
 * we never trust the facilitator's `success: true` on its own.
 */
import { HASHSCAN_BASE_URL, HEDERA_MIRROR_NODE_URL } from "./constants";

export type MirrorTokenTransfer = {
  token_id: string;
  account: string;
  amount: number;
  is_approval: boolean;
};

export type MirrorTransaction = {
  transaction_id: string;
  consensus_timestamp: string;
  name: string;
  result: string;
  charged_tx_fee: number;
  memo_base64?: string;
  token_transfers: MirrorTokenTransfer[];
  transfers: { account: string; amount: number }[];
};

async function getJson<T>(path: string): Promise<{ status: number; body: T | null }> {
  const res = await fetch(`${HEDERA_MIRROR_NODE_URL}${path}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 404) return { status: 404, body: null };
  if (!res.ok) throw new Error(`Mirror node ${path} -> HTTP ${res.status}`);
  return { status: res.status, body: (await res.json()) as T };
}

/**
 * SDK/facilitator ids look like `0.0.123@1796529856.802892286`;
 * the mirror node wants `0.0.123-1796529856-802892286`.
 */
export function toMirrorTransactionId(txId: string): string {
  const sdkForm = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(txId.trim());
  if (sdkForm) return `${sdkForm[1]}-${sdkForm[2]}-${sdkForm[3]}`;
  if (/^\d+\.\d+\.\d+-\d+-\d+$/.test(txId.trim())) return txId.trim();
  throw new Error(`Unrecognised Hedera transaction id format: ${txId}`);
}

export function hashscanTransactionUrl(consensusTimestamp: string): string {
  return `${HASHSCAN_BASE_URL}/transaction/${consensusTimestamp}`;
}

export function hashscanAccountUrl(accountId: string): string {
  return `${HASHSCAN_BASE_URL}/account/${accountId}`;
}

export async function getAccount(idOrEvmAddress: string) {
  const { body } = await getJson<{
    account: string;
    evm_address: string;
    balance: { balance: number; tokens: { token_id: string; balance: number }[] };
    key: { _type: string; key: string } | null;
  }>(`/api/v1/accounts/${idOrEvmAddress}`);
  return body;
}

/** Returns the token balance in atomic units, or null if the account is not associated. */
export async function getTokenBalance(accountId: string, tokenId: string): Promise<bigint | null> {
  const { body } = await getJson<{ tokens: { token_id: string; balance: number }[] }>(
    `/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`,
  );
  const row = body?.tokens.find((t) => t.token_id === tokenId);
  return row ? BigInt(row.balance) : null;
}

/** Polls until the transaction appears on the mirror node (it lags consensus by a few seconds). */
export async function waitForTransaction(
  txId: string,
  { timeoutMs = 30_000, pollMs = 1_500 } = {},
): Promise<MirrorTransaction> {
  const mirrorId = toMirrorTransactionId(txId);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { body } = await getJson<{ transactions: MirrorTransaction[] }>(
      `/api/v1/transactions/${mirrorId}`,
    );
    // The first entry is the parent transaction; children (if any) follow.
    const parent = body?.transactions?.[0];
    if (parent) return parent;
    if (Date.now() > deadline) {
      throw new Error(`Transaction ${mirrorId} not visible on mirror node after ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export type SettlementCheck = {
  ok: boolean;
  reasons: string[];
  transaction: MirrorTransaction;
  hashscanUrl: string;
};

/**
 * Independently checks a settlement on the ledger: SUCCESS, and exactly
 * `amountAtomic` of `tokenId` moved from `payer` to `payTo`.
 */
export async function verifySettlementOnLedger(params: {
  transactionId: string;
  tokenId: string;
  payer: string;
  payTo: string;
  amountAtomic: string;
}): Promise<SettlementCheck> {
  const tx = await waitForTransaction(params.transactionId);
  const reasons: string[] = [];
  if (tx.result !== "SUCCESS") reasons.push(`ledger result is ${tx.result}`);
  if (tx.name !== "CRYPTOTRANSFER") reasons.push(`unexpected transaction type ${tx.name}`);

  const legs = tx.token_transfers.filter((t) => t.token_id === params.tokenId);
  const debit = legs.find((t) => t.account === params.payer);
  const credit = legs.find((t) => t.account === params.payTo);
  const expected = BigInt(params.amountAtomic);
  if (!debit || BigInt(debit.amount) !== -expected) {
    reasons.push(`payer ${params.payer} debit ${debit?.amount ?? "missing"} != -${expected}`);
  }
  if (!credit || BigInt(credit.amount) !== expected) {
    reasons.push(`payTo ${params.payTo} credit ${credit?.amount ?? "missing"} != ${expected}`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    transaction: tx,
    hashscanUrl: hashscanTransactionUrl(tx.consensus_timestamp),
  };
}
