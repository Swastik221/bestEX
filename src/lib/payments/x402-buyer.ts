/**
 * x402 v2 client side (the *buyer agent* paying an execution agent's fee).
 * Signs a Hedera TransferTransaction whose payer-of-fees is the facilitator
 * (extra.feePayer); the facilitator co-signs and submits it on settle.
 *
 * Server-only: holds the buyer agent's private key. Never import from client components.
 */
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { PrivateKey, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import type { SettleResponse } from "@x402/core/types";
import { HEDERA_NETWORK } from "../hedera/constants";

export function createBuyerPaymentFetch(opts: {
  accountId: string;
  privateKeyHex: string;
  fetchImpl?: typeof fetch;
}) {
  const signer = createClientHederaSigner(
    opts.accountId,
    PrivateKey.fromStringECDSA(opts.privateKeyHex),
    { network: HEDERA_NETWORK },
  );
  const client = new x402Client().register(HEDERA_NETWORK, new ExactHederaScheme(signer));
  return wrapFetchWithPayment(opts.fetchImpl ?? fetch, client);
}

export function readSettlementHeader(res: Response): SettleResponse | null {
  const header = res.headers.get("PAYMENT-RESPONSE");
  return header ? (decodePaymentResponseHeader(header) as SettleResponse) : null;
}
