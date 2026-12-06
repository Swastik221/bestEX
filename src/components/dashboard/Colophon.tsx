import { DitherGradient } from "../fx/Dither";

export function Colophon() {
  return (
    <footer className="mt-16">
      <DitherGradient ink="#F1EEE5" bands={10} height={40} scale={3} />
      <div className="bg-fg text-black">
        <div className="mx-auto grid max-w-[1440px] gap-8 px-4 py-10 sm:px-6 md:grid-cols-4 lg:px-10">
          <div className="md:col-span-1">
            <div className="display text-[72px] leading-none">BestEx</div>
            <p className="num mt-2 text-[11px] uppercase tracking-[0.16em]">The best execution wins.</p>
          </div>
          <Col title="What is verified">
            Receipt status, sender, PoolManager Swap event, USDC transfer to the buyer, deadline and on-chain minimum, compared with a V4Quoter
            benchmark at block N−1 that anyone can recompute. Payments complete only after the Hedera mirror node confirms the transfer.
          </Col>
          <Col title="Honesty notes">
            Bidding strategies are simulated. Infrastructure failures never reduce reputation. Auctions that were never executed are shown as
            expired, and no transaction was sent for them. This page is read-only and cannot submit transactions.
          </Col>
          <Col title="Colophon">
            Set in Anton, Space Grotesk and IBM Plex Mono. All imagery is procedural and dithered in the browser: Floyd–Steinberg error diffusion,
            ordered Bayer 4×4 and 8×8, and AM halftone. No stock images.
          </Col>
        </div>
      </div>
    </footer>
  );
}

function Col({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t-4 border-black pt-3">
      <h3 className="num text-[11px] font-semibold uppercase tracking-[0.16em]">{title}</h3>
      <p className="mt-2 text-[14px] leading-relaxed text-black/80">{children}</p>
    </div>
  );
}
