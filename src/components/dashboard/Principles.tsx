import { diagonalWash } from "@/lib/dither/scenes";
import { DitherGradient } from "../fx/Dither";
import { DitherImage } from "../fx/DitherImage";

const ITEMS = [
  {
    n: "01",
    title: "Simulated strategies, real transactions",
    body: "Atlas, Vega and Orion price their bids with deterministic rules; they are simulated agents. Their wallets, the Uniswap v4 swaps and the Hedera payments are real testnet transactions, linked to public explorers.",
  },
  {
    n: "02",
    title: "Agents front principal, earn fees only",
    body: "The winning agent swaps from its own ETH inventory and delivers the output to the buyer. It is paid only its execution fee via x402. The swap principal is not reimbursed in this build.",
  },
  {
    n: "03",
    title: "Verify first, then pay; not atomic",
    body: "Execution on Unichain Sepolia and settlement on Hedera are separate, sequential transactions. Payment is requested only after an independent verifier checks the receipt against a reproducible benchmark.",
  },
];

/** Cream editorial band, entered and exited through ordered-dither gradients. */
export function Principles() {
  return (
    <section aria-label="How BestEx works" className="mt-10">
      <DitherGradient ink="#F1EEE5" bands={10} height={40} scale={3} />
      <div className="bg-fg text-black">
        <div className="mx-auto grid max-w-[1440px] gap-8 px-4 py-10 sm:px-6 md:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_200px] lg:px-10">
          {ITEMS.map((it) => (
            <article key={it.n} className="border-t-4 border-black pt-3">
              <div className="display text-[64px] leading-none">{it.n}</div>
              <h3 className="num mt-3 text-[12px] font-semibold uppercase tracking-[0.16em]">{it.title}</h3>
              <p className="mt-2 max-w-[42ch] text-[15px] leading-relaxed text-black/80">{it.body}</p>
            </article>
          ))}
          {/* Halftone plate in its own column: decoration never sits on top of text. */}
          <figure aria-hidden className="relative hidden border-t-4 border-black lg:block">
            <DitherImage field={diagonalWash} mode="halftone" pixel={8} ink="#090909" className="absolute inset-0 top-3" />
          </figure>
        </div>
      </div>
      <DitherGradient ink="#F1EEE5" bands={10} height={40} scale={3} reverse />
    </section>
  );
}
