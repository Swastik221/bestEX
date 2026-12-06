"use client";

/**
 * Buyer-facing "New swap request" form. Submits to the existing operator-gated
 * POST /api/jobs, which creates the job and runs the real reverse auction.
 * Nothing is simulated: success is shown only for a 201 with a real job id.
 */
import { useState, type ReactNode } from "react";
import type { JobDetail } from "@/lib/jobs/view";
import { createSubmitGuard, createSwapRequest } from "@/lib/jobs/client";
import { DEFAULTS, validateSwapRequest, type SwapRequestField } from "@/lib/jobs/request-schema";
import { usdcFixed } from "@/lib/format";
import { Stamp, agentName } from "./ui";

type Fields = Record<SwapRequestField, string>;

const INITIAL: Fields = {
  tokenIn: DEFAULTS.tokenIn,
  tokenOut: DEFAULTS.tokenOut,
  amountInEth: DEFAULTS.amountInEth,
  recipient: "",
  maxFeeUsdc: DEFAULTS.maxFeeUsdc,
  maxSlippageBps: DEFAULTS.maxSlippageBps,
};

export function CreateSwapRequest({
  demoBuyerAddress,
  token,
  onTokenChange,
  onCreated,
}: {
  demoBuyerAddress: string | null;
  token: string;
  onTokenChange: (t: string) => void;
  onCreated: (jobId: string) => void;
}) {
  const [fields, setFields] = useState<Fields>(INITIAL);
  const [errors, setErrors] = useState<Partial<Record<SwapRequestField, string>>>({});
  const [apiError, setApiError] = useState<{ message: string; jobId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<JobDetail | null>(null);
  const [guard] = useState(() => createSubmitGuard());

  const set = (k: SwapRequestField) => (v: string) => {
    setFields((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function submit() {
    setApiError(null);
    const check = validateSwapRequest(fields, { requireRecipient: true });
    if (!check.ok) {
      setErrors(check.fieldErrors);
      return;
    }
    await guard(async () => {
      setSubmitting(true);
      setCreated(null);
      try {
        const res = await createSwapRequest<JobDetail>(fields, { token: token.trim() || undefined });
        if (res.ok) {
          setCreated(res.detail);
          onCreated(res.jobId);
        } else {
          if (res.fieldErrors) setErrors(res.fieldErrors);
          setApiError({ message: res.message, jobId: res.jobId });
          if (res.jobId) onCreated(res.jobId);
        }
      } finally {
        setSubmitting(false);
      }
    });
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-12">
      <form
        noValidate
        aria-describedby="request-note"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="border border-line p-4 sm:p-6"
      >
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <Field label="Input token" error={errors.tokenIn} hint="ETH → USDC only in this build">
            <select value={fields.tokenIn} onChange={(e) => set("tokenIn")(e.target.value)} className={inputCls(!!errors.tokenIn)} aria-invalid={!!errors.tokenIn}>
              <option value="ETH">ETH · native, Unichain Sepolia</option>
            </select>
          </Field>
          <Field label="Output token" error={errors.tokenOut}>
            <select value={fields.tokenOut} onChange={(e) => set("tokenOut")(e.target.value)} className={inputCls(!!errors.tokenOut)}>
              <option value="USDC">USDC · Circle, Unichain Sepolia</option>
            </select>
          </Field>
          <Field label="Amount to swap (ETH)" error={errors.amountInEth} hint="Max 0.01 ETH · agents front this from their own inventory">
            <input inputMode="decimal" autoComplete="off" value={fields.amountInEth} onChange={(e) => set("amountInEth")(e.target.value)} className={inputCls(!!errors.amountInEth)} aria-invalid={!!errors.amountInEth} />
          </Field>
          <Field label="Max execution fee (USDC)" error={errors.maxFeeUsdc} hint="Bids above this are ineligible · max 1 USDC">
            <input inputMode="decimal" autoComplete="off" value={fields.maxFeeUsdc} onChange={(e) => set("maxFeeUsdc")(e.target.value)} className={inputCls(!!errors.maxFeeUsdc)} aria-invalid={!!errors.maxFeeUsdc} />
          </Field>
          <Field label="Max slippage (bps)" error={errors.maxSlippageBps} hint="1–300 · 100 bps = 1% vs benchmark">
            <input inputMode="numeric" autoComplete="off" value={fields.maxSlippageBps} onChange={(e) => set("maxSlippageBps")(e.target.value)} className={inputCls(!!errors.maxSlippageBps)} aria-invalid={!!errors.maxSlippageBps} />
          </Field>
          <Field label="Operator token" hint="Live execution is operator-only. Kept in this tab's memory only.">
            <input type="password" autoComplete="off" value={token} onChange={(e) => onTokenChange(e.target.value)} className={inputCls(false)} placeholder="required on the public deployment" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Buyer wallet (receives USDC)" error={errors.recipient}>
              <input autoComplete="off" spellCheck={false} placeholder="0x…" value={fields.recipient} onChange={(e) => set("recipient")(e.target.value)} className={inputCls(!!errors.recipient)} aria-invalid={!!errors.recipient} />
            </Field>
            {demoBuyerAddress && (
              <button type="button" onClick={() => set("recipient")(demoBuyerAddress)} className="label mt-2 underline decoration-line underline-offset-4 hover:text-orange">
                Use the BestEx demo buyer wallet
              </button>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-line pt-5">
          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="num inline-flex items-center gap-2 bg-orange px-5 py-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-black transition-opacity disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? "Running auction…" : "Submit request → run auction"}
          </button>
          <p id="request-note" className="label max-w-[48ch] normal-case tracking-[0.04em]">
            Submitting creates a job and runs the reverse auction (read-only: quotes and agent inventory). No funds move until an operator
            authorizes execution.
          </p>
        </div>

        {apiError && (
          <div role="alert" className="num mt-5 border border-fg bg-fg px-3 py-2 text-[12.5px] text-black">
            <strong>Request not completed.</strong> {apiError.message}
            {apiError.jobId && <> Job #{apiError.jobId.slice(0, 8)} was recorded as failed; see the ledger.</>}
          </div>
        )}
      </form>

      <aside aria-live="polite" className="min-w-0">
        {created ? <Created detail={created} /> : <HowItRuns />}
      </aside>
    </div>
  );
}

function Created({ detail }: { detail: JobDetail }) {
  const ranked = detail.bids.filter((b) => b.eligible).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const declined = detail.events.filter((e) => e.kind === "bid_declined").length;
  const top = ranked[0];
  return (
    <div className="border border-orange p-4 sm:p-6">
      <Stamp tone="orange">Request created</Stamp>
      <div className="label mt-4">Job id</div>
      <div className="num mt-1 break-all text-[15px] text-fg">{detail.job.id}</div>
      <dl className="mt-4 space-y-2 text-[13px]">
        <Row k="State">{detail.job.state === "BIDDING" ? "Auction complete · awaiting authorization" : detail.display.label}</Row>
        <Row k="Benchmark">{usdcFixed(detail.job.benchmarkQuoteOut)} USDC</Row>
        <Row k="Bids">
          {ranked.length} eligible{declined ? ` · ${declined} declined` : ""}
        </Row>
        {top && (
          <Row k="Best bid">
            {agentName(top.agentId)} · fee {usdcFixed(top.feeAtomic)} · min {usdcFixed(top.minAmountOut)}
          </Row>
        )}
      </dl>
      <a href="#jobs" className="label mt-5 inline-block text-fg underline decoration-orange underline-offset-4">
        Follow this job in the ledger ↓
      </a>
    </div>
  );
}

const STEPS = [
  ["Request created", "Validated server-side and recorded as a job."],
  ["Agents bid", "Atlas, Vega and Orion quote fee, guaranteed minimum and reliability."],
  ["Winner selected", "The top-ranked eligible bid; the buyer cannot pick the agent."],
  ["Swap executed", "The winner swaps on Uniswap v4, Unichain Sepolia (operator-authorized)."],
  ["Verified", "Receipt checked against a V4Quoter benchmark at block N−1."],
  ["Fee settled", "The buyer agent pays the fee via x402 on Hedera; ledger-confirmed."],
  ["Completed or failed", "With the reason and who was at fault."],
] as const;

function HowItRuns() {
  return (
    <ol className="border-t-4 border-fg">
      {STEPS.map(([t, d], i) => (
        <li key={t} className="grid grid-cols-[36px_1fr] gap-3 border-b border-line py-3">
          <span className="display text-[24px] text-muted">{String(i + 1).padStart(2, "0")}</span>
          <span>
            <span className="num block text-[11px] font-semibold uppercase tracking-[0.14em] text-fg">{t}</span>
            <span className="text-[13px] text-muted">{d}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line/70 pb-2">
      <dt className="label">{k}</dt>
      <dd className="num text-right text-fg">{children}</dd>
    </div>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="label mb-1.5 block text-fg">{label}</span>
      {children}
      {error ? (
        <span role="alert" className="num mt-1.5 block text-[11.5px] text-orange">✕ {error}</span>
      ) : hint ? (
        <span className="label mt-1.5 block normal-case tracking-[0.03em]">{hint}</span>
      ) : null}
    </label>
  );
}

function inputCls(invalid: boolean) {
  return `num w-full appearance-none border bg-black px-3 py-2.5 text-[14px] text-fg outline-none transition-colors placeholder:text-muted/60 focus:border-orange ${
    invalid ? "border-orange" : "border-line"
  }`;
}
