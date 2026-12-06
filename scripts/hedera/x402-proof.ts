/**
 * Milestone proof: one genuine x402 v2 USDC payment on Hedera testnet,
 * buyer agent -> execution agent 1, settled by the public facilitator.
 *
 *   pnpm hedera:proof            (default fee 0.01 USDC; override with PROOF_AMOUNT_USDC)
 *
 * It exercises the real HTTP 402 wire flow end to end — the resource handler is
 * the same one the Next.js API route mounts; only the transport is in-process.
 * Success is declared ONLY after the mirror node shows a SUCCESS CRYPTOTRANSFER
 * moving exactly the fee from buyer to agent. A proof JSON (no secrets) is
 * written to proofs/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { loadEnv, requireEnv } from "../lib/env-file";
import {
  HEDERA_NETWORK,
  HEDERA_USDC_TOKEN_ID,
  atomicToUsdc,
  facilitatorUrl,
  usdcToAtomic,
} from "../../src/lib/hedera/constants";
import { getTokenBalance, verifySettlementOnLedger } from "../../src/lib/hedera/mirror";
import { handlePaidRequest, type SettlementRecord } from "../../src/lib/payments/x402-resource";
import { createBuyerPaymentFetch, readSettlementHeader } from "../../src/lib/payments/x402-buyer";

loadEnv();

function step(n: number, msg: string) {
  console.log(`\n[${n}] ${msg}`);
}

async function main() {
  const buyerId = requireEnv("HEDERA_BUYER_ID");
  const buyerKey = requireEnv("HEDERA_BUYER_KEY");
  const agentId = requireEnv("HEDERA_AGENT_1_ID");
  const amountAtomic = usdcToAtomic(process.env.PROOF_AMOUNT_USDC ?? "0.01");
  const jobId = `proof-${Date.now()}`;
  const url = `http://localhost/api/agents/agent-1/jobs/${jobId}/settle`;

  step(1, "Preflight balances via mirror node");
  const buyerUsdc = await getTokenBalance(buyerId, HEDERA_USDC_TOKEN_ID);
  const agentUsdcBefore = await getTokenBalance(agentId, HEDERA_USDC_TOKEN_ID);
  console.log(`  buyer ${buyerId}: ${buyerUsdc === null ? "NOT associated" : `${atomicToUsdc(buyerUsdc)} USDC`}`);
  console.log(`  agent ${agentId}: ${agentUsdcBefore === null ? "NOT associated" : `${atomicToUsdc(agentUsdcBefore)} USDC`}`);
  if (buyerUsdc === null || agentUsdcBefore === null) throw new Error("Run pnpm hedera:provision first");
  if (buyerUsdc < BigInt(amountAtomic)) {
    throw new Error(
      `Buyer has ${atomicToUsdc(buyerUsdc)} USDC, needs ${atomicToUsdc(amountAtomic)}. ` +
        `Fund ${buyerId} at https://faucet.circle.com (Hedera Testnet).`,
    );
  }

  let serverSideRecord: SettlementRecord | null = null;
  const handler = (req: Request) =>
    handlePaidRequest(
      req,
      {
        payTo: agentId,
        amountAtomic,
        resource: { url, description: "BestEx execution fee (x402 proof)", mimeType: "application/json" },
      },
      {
        fulfil: async ({ payer }) => ({ jobId, payer, note: "proof run: no swap attached" }),
        onSettled: async (record) => {
          serverSideRecord = record;
        },
        onFailed: async (f) => console.log(`  server: payment failure at ${f.stage} (${f.fault}): ${f.reason}`),
      },
    );
  const inProcessFetch: typeof fetch = async (input, init) =>
    handler(new Request(input instanceof Request ? input : String(input), init));

  step(2, `Unpaid request -> expect HTTP 402 (facilitator ${facilitatorUrl()})`);
  const unpaid = await inProcessFetch(url, { method: "POST" });
  const prHeader = unpaid.headers.get("PAYMENT-REQUIRED");
  console.log(`  status ${unpaid.status}, PAYMENT-REQUIRED header ${prHeader ? "present" : "MISSING"}`);
  if (unpaid.status !== 402 || !prHeader) throw new Error("Expected a 402 with PAYMENT-REQUIRED");
  const required = decodePaymentRequiredHeader(prHeader);
  const req0 = required.accepts[0];
  console.log(
    `  x402Version=${required.x402Version} scheme=${req0.scheme} network=${req0.network} ` +
      `asset=${req0.asset} amount=${req0.amount} payTo=${req0.payTo} feePayer=${String(req0.extra?.feePayer)}`,
  );
  if (req0.network !== HEDERA_NETWORK) throw new Error(`Unexpected network ${req0.network}`);

  step(3, "Buyer agent signs payment and retries with PAYMENT-SIGNATURE");
  const payFetch = createBuyerPaymentFetch({ accountId: buyerId, privateKeyHex: buyerKey, fetchImpl: inProcessFetch });
  const paid = await payFetch(url, { method: "POST" });
  const settle = readSettlementHeader(paid);
  const body = await paid.json();
  console.log(`  status ${paid.status}`);
  if (paid.status !== 200 || !settle?.success) {
    throw new Error(`Payment not settled: ${JSON.stringify(body)}`);
  }
  console.log(`  facilitator settle: success=${settle.success} tx=${settle.transaction} payer=${settle.payer}`);
  if (!serverSideRecord) throw new Error("Server did not record settlement");

  step(4, "Independent ledger confirmation via mirror node");
  const check = await verifySettlementOnLedger({
    transactionId: settle.transaction,
    tokenId: HEDERA_USDC_TOKEN_ID,
    payer: buyerId,
    payTo: agentId,
    amountAtomic,
  });
  console.log(`  result=${check.transaction.result} consensus=${check.transaction.consensus_timestamp}`);
  console.log(`  fee charged to facilitator: ${check.transaction.charged_tx_fee / 1e8} HBAR`);
  if (!check.ok) throw new Error(`Ledger check failed: ${check.reasons.join("; ")}`);

  const proof = {
    kind: "bestex.hedera-x402-proof",
    createdAt: new Date().toISOString(),
    x402Version: required.x402Version,
    scheme: req0.scheme,
    network: req0.network,
    facilitator: facilitatorUrl(),
    facilitatorFeePayer: req0.extra?.feePayer ?? null,
    asset: HEDERA_USDC_TOKEN_ID,
    amountAtomic,
    amountUsdc: atomicToUsdc(amountAtomic),
    payer: buyerId,
    payTo: agentId,
    transactionId: settle.transaction,
    consensusTimestamp: check.transaction.consensus_timestamp,
    ledgerResult: check.transaction.result,
    hashscanUrl: check.hashscanUrl,
  };
  mkdirSync("proofs", { recursive: true });
  const file = `proofs/hedera-x402-${proof.consensusTimestamp}.json`;
  writeFileSync(file, JSON.stringify(proof, null, 2) + "\n");

  console.log("\nGENUINE SETTLEMENT CONFIRMED ON LEDGER");
  console.log(`  tx id     ${proof.transactionId}`);
  console.log(`  hashscan  ${proof.hashscanUrl}`);
  console.log(`  proof     ${file}`);
}

main().catch((err) => {
  console.error(`\n[hedera:proof] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
