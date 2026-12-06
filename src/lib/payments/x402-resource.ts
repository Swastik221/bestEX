/**
 * x402 v2 resource-server side (the *seller* — an execution agent charging its fee).
 *
 * Framework-agnostic: takes a Web `Request`, returns a Web `Response`, so the
 * same code runs inside a Next.js route handler and inside the standalone
 * proof script. Wire format (from @x402/core@2.33.0):
 *   - unpaid      -> 402 + `PAYMENT-REQUIRED` header (base64 JSON PaymentRequired)
 *   - paid retry  -> client sends `PAYMENT-SIGNATURE` header (base64 JSON PaymentPayload)
 *   - facilitator -> POST {url}/verify and {url}/settle with
 *                    { x402Version, paymentPayload, paymentRequirements }
 *   - success     -> 200 + `PAYMENT-RESPONSE` header (base64 JSON SettleResponse)
 *
 * Server-only: never import from client components.
 */
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  ResourceInfo,
  SettleResponse,
  VerifyResponse,
} from "@x402/core/types";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { HEDERA_NETWORK, HEDERA_USDC_TOKEN_ID, facilitatorUrl } from "../hedera/constants";

let serverPromise: Promise<x402ResourceServer> | null = null;

/** Lazily builds the resource server; `initialize()` fetches the facilitator's /supported (feePayer). */
export function getResourceServer(): Promise<x402ResourceServer> {
  if (!serverPromise) {
    serverPromise = (async () => {
      const server = new x402ResourceServer(
        new HTTPFacilitatorClient({ url: facilitatorUrl() }),
      ).register(HEDERA_NETWORK, new ExactHederaScheme());
      await server.initialize();
      return server;
    })().catch((err) => {
      serverPromise = null; // allow retry after a transient facilitator outage
      throw err;
    });
  }
  return serverPromise;
}

export type PaidResourceSpec = {
  /** Hedera account id (0.0.x) that receives the fee. */
  payTo: string;
  /** Fee in atomic units of `asset` (USDC has 6 decimals). */
  amountAtomic: string;
  asset?: string;
  resource: ResourceInfo;
  maxTimeoutSeconds?: number;
};

export type SettlementRecord = {
  transactionId: string;
  network: string;
  payer: string;
  payTo: string;
  asset: string;
  amountAtomic: string;
  facilitator: string;
  settledAt: string;
};

export type PaymentFailure = {
  stage: "verify" | "fulfil" | "settle";
  reason: string;
  /** infra = facilitator/network problem; payer = invalid or underfunded payment. Never the agent's fault. */
  fault: "infra" | "payer";
};

export type PaidRequestHooks<T> = {
  /** Runs after the payment is verified and before it is settled. Throw to refuse service (no settlement). */
  fulfil: (ctx: { payer: string | undefined; requirements: PaymentRequirements }) => Promise<T>;
  /** Called only after the facilitator reports a successful settlement. */
  onSettled?: (record: SettlementRecord, result: T) => Promise<void>;
  onFailed?: (failure: PaymentFailure) => Promise<void>;
};

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export async function buildRequirements(spec: PaidResourceSpec): Promise<PaymentRequirements[]> {
  const server = await getResourceServer();
  return server.buildPaymentRequirements({
    scheme: "exact",
    network: HEDERA_NETWORK,
    payTo: spec.payTo,
    price: { asset: spec.asset ?? HEDERA_USDC_TOKEN_ID, amount: spec.amountAtomic },
    maxTimeoutSeconds: spec.maxTimeoutSeconds ?? 120,
  });
}

async function paymentRequired(
  spec: PaidResourceSpec,
  requirements: PaymentRequirements[],
  error?: string,
): Promise<Response> {
  const server = await getResourceServer();
  const body: PaymentRequired = await server.createPaymentRequiredResponse(
    requirements,
    spec.resource,
    error,
  );
  return json(402, body, { "PAYMENT-REQUIRED": encodePaymentRequiredHeader(body) });
}

export async function handlePaidRequest<T>(
  request: Request,
  spec: PaidResourceSpec,
  hooks: PaidRequestHooks<T>,
): Promise<Response> {
  const server = await getResourceServer();
  const requirements = await buildRequirements(spec);

  const header = request.headers.get("PAYMENT-SIGNATURE");
  if (!header) return paymentRequired(spec, requirements);

  let payload: PaymentPayload;
  try {
    payload = decodePaymentSignatureHeader(header);
  } catch {
    return json(400, { error: "Malformed PAYMENT-SIGNATURE header" });
  }

  const matching = server.findMatchingRequirements(requirements, payload);
  if (!matching) {
    return paymentRequired(spec, requirements, "Payment does not match the advertised requirements");
  }

  let verify: VerifyResponse;
  try {
    verify = await server.verifyPayment(payload, matching);
  } catch (err) {
    const failure: PaymentFailure = {
      stage: "verify",
      reason: err instanceof Error ? err.message : String(err),
      fault: "infra",
    };
    await hooks.onFailed?.(failure);
    return json(502, { error: "Facilitator verify failed", ...failure });
  }
  if (!verify.isValid) {
    const failure: PaymentFailure = {
      stage: "verify",
      reason: `${verify.invalidReason ?? "invalid"}${verify.invalidMessage ? `: ${verify.invalidMessage}` : ""}`,
      fault: "payer",
    };
    await hooks.onFailed?.(failure);
    return paymentRequired(spec, requirements, failure.reason);
  }

  let result: T;
  try {
    result = await hooks.fulfil({ payer: verify.payer, requirements: matching });
  } catch (err) {
    // Verified but not settled: the buyer is not charged.
    return json(409, {
      error: "Resource refused after verification; payment was NOT settled",
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  let settle: SettleResponse;
  try {
    settle = await server.settlePayment(payload, matching);
  } catch (err) {
    const failure: PaymentFailure = {
      stage: "settle",
      reason: err instanceof Error ? err.message : String(err),
      fault: "infra",
    };
    await hooks.onFailed?.(failure);
    return json(502, { error: "Facilitator settle failed", ...failure });
  }
  if (!settle.success) {
    const failure: PaymentFailure = {
      stage: "settle",
      reason: `${settle.errorReason ?? "settle failed"}${settle.errorMessage ? `: ${settle.errorMessage}` : ""}`,
      fault: settle.errorReason?.includes("insufficient") ? "payer" : "infra",
    };
    await hooks.onFailed?.(failure);
    return json(402, { error: "Settlement failed", ...failure }, {
      "PAYMENT-RESPONSE": encodePaymentResponseHeader(settle),
    });
  }

  const record: SettlementRecord = {
    transactionId: settle.transaction,
    network: settle.network,
    payer: settle.payer ?? verify.payer ?? "unknown",
    payTo: matching.payTo,
    asset: matching.asset,
    amountAtomic: matching.amount,
    facilitator: facilitatorUrl(),
    settledAt: new Date().toISOString(),
  };
  await hooks.onSettled?.(record, result);
  return json(200, { result, settlement: record }, {
    "PAYMENT-RESPONSE": encodePaymentResponseHeader(settle),
  });
}
