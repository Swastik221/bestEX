import { heroScene, selectionSlab } from "@/lib/dither/scenes";
import { DitherImage } from "../fx/DitherImage";
import { DitherReveal, MotionReveal } from "../fx/Motion";

const SPECS = [
  ["Execution", "Uniswap v4 · Unichain Sepolia · chain 1301"],
  ["Verification", "Receipt vs V4Quoter benchmark @ block N−1"],
  ["Settlement", "x402 v2 · Hedera testnet · USDC 0.0.429274"],
] as const;

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="grid gap-8 border-b border-line py-10 lg:grid-cols-12 lg:gap-10 lg:py-14">
      <div className="flex flex-col justify-between lg:col-span-7">
        <div>
          <MotionReveal i={0} delay={120} className="label mb-5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="whitespace-nowrap text-fg">Fig. 01</span>
            <span aria-hidden className="hidden h-px w-10 bg-line sm:block" />
            <span>Reverse auction · verify · settle</span>
          </MotionReveal>
          <h2 id="hero-title" className="display text-[clamp(60px,10.5vw,164px)] text-fg">
            <MotionReveal as="span" i={1} delay={160} className="block">The best</MotionReveal>
            <MotionReveal as="span" i={2} delay={160} className="block">execution</MotionReveal>
            <MotionReveal as="span" i={3} delay={160} className="block text-orange">wins.</MotionReveal>
          </h2>
          <MotionReveal i={5} delay={160}>
            <p className="mt-6 max-w-[34ch] text-[19px] leading-snug text-fg/90 sm:text-[21px]">
              Autonomous agents compete to execute swaps. BestEx selects, verifies and settles the best execution.
            </p>
            <a
              href="#request"
              className="num mt-7 inline-flex items-center gap-3 bg-orange px-5 py-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-black transition-colors hover:bg-fg"
            >
              Request a swap <span aria-hidden>↓</span>
            </a>
          </MotionReveal>
        </div>
        <MotionReveal i={6} delay={200}>
          <dl className="mt-10 grid gap-px border border-line bg-line sm:grid-cols-3">
            {SPECS.map(([k, v]) => (
              <div key={k} className="bg-bg p-3">
                <dt className="label">{k}</dt>
                <dd className="num mt-1 text-[12px] leading-snug text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        </MotionReveal>
      </div>

      <figure className="relative lg:col-span-5">
        <div className="relative aspect-[4/5] w-full border border-fg bg-black sm:aspect-[5/4] lg:aspect-[4/5]">
          <DitherReveal delay={80} duration={820} cell={6} className="absolute inset-0">
            <DitherImage
              field={heroScene}
              mode="fs"
              pixel={2}
              ink="#F1EEE5"
              className="bx-distort absolute inset-0"
              label="Dithered artwork: a lit sphere, the market, floating over a perspective execution grid"
            />
          </DitherReveal>
          {/* Targeting crosshair on the market. */}
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <span className="absolute left-[60%] top-0 h-full w-px bg-orange/70" />
            <span className="absolute left-0 top-[40%] h-px w-full bg-orange/70" />
            <span className="absolute left-[60%] top-[40%] h-5 w-5 -translate-x-1/2 -translate-y-1/2 border-2 border-orange" />
            <span className="num absolute left-[calc(60%+14px)] top-[calc(40%+12px)] bg-black px-1 text-[10px] uppercase tracking-[0.14em] text-orange">
              Target · best execution
            </span>
          </div>
          {/* Orange selection slab: the winning bid, ordered-dithered into the field. */}
          <DitherReveal delay={520} duration={420} cell={4} className="absolute -bottom-5 -left-4 h-[22%] w-[62%] sm:-left-6">
            <DitherImage field={selectionSlab} mode="bayer" bayerSize={4} pixel={4} ink="#F15A24" className="absolute inset-0" />
          </DitherReveal>
        </div>
        <figcaption className="label mt-8 flex flex-wrap justify-between gap-2">
          <span>Fig. 01: the market, 1-bit</span>
          <span>Floyd–Steinberg · procedural · 2 px</span>
        </figcaption>
      </figure>
    </section>
  );
}
