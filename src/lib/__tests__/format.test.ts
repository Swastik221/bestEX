import { describe, expect, it } from "vitest";
import { duration, eth, formatAtomic, shortHex, timeAgo, usdc, usdcFixed } from "../format";

describe("formatting", () => {
  it("formats atomic units exactly (no float rounding)", () => {
    expect(usdc("3943501")).toBe("3.943501");
    expect(usdc("18943")).toBe("0.018943");
    expect(usdc("19961057", 2)).toBe("19.96");
    expect(eth("1000000000000000")).toBe("0.001");
    expect(eth("22999581041792900", 4)).toBe("0.0229");
    expect(formatAtomic("1234567000000", 6)).toBe("1,234,567");
    expect(formatAtomic("-500", 3)).toBe("-0.5");
  });
  it("pads USDC to 6 decimals for aligned columns", () => {
    expect(usdcFixed("3931670")).toBe("3.931670");
    expect(usdcFixed("18943")).toBe("0.018943");
    expect(usdcFixed(null)).toBe("—");
  });
  it("renders missing values as an em dash, never zero", () => {
    expect(usdc(null)).toBe("—");
    expect(eth(undefined)).toBe("—");
  });
  it("shortens hashes and formats time", () => {
    expect(shortHex("0x58fb86a803fb14a680b0e1a66dbb4121b6320a1f5950ea9fec84fc3e4416e8ba")).toBe("0x58fb…e8ba");
    expect(timeAgo("2026-12-06T06:00:00Z", Date.parse("2026-12-06T06:02:00Z"))).toBe("2m ago");
    expect(duration("2026-12-06T06:00:00.000Z", "2026-12-06T06:00:04.500Z")).toBe("4.5 s");
  });
});
