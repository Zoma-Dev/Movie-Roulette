import { describe, expect, it, vi } from "vitest";
import { getRatingColor } from "../src/ui/resultCard";
import { bindSegmentSelection } from "../src/ui/wheelView";

describe("getRatingColor", () => {
  it.each([
    [0, "#f87171"], [3.99, "#f87171"], [4, "#fb923c"], [5.49, "#fb923c"],
    ["5,5", "#facc15"], [6.49, "#facc15"], [6.5, "#a3e635"], [7.49, "#a3e635"],
    [" 7.5 ", "#4ade80"], [10, "#4ade80"],
  ])("maps %s to %s", (value, color) => {
    expect(getRatingColor(value)).toBe(color);
  });

  it.each([null, undefined, "", " ", "7/10", "7.4.3", NaN, Infinity, -1, 10.1])(
    "rejects %s", value => expect(getRatingColor(value)).toBeNull(),
  );
});

it("selects a clicked segment only while the wheel is stationary", () => {
  const segment = new EventTarget();
  let spinning = false;
  const select = vi.fn();
  bindSegmentSelection(segment, () => spinning, select);
  segment.dispatchEvent(new Event("click"));
  expect(select).toHaveBeenCalledTimes(1);
  spinning = true;
  segment.dispatchEvent(new Event("click"));
  expect(select).toHaveBeenCalledTimes(1);
});
