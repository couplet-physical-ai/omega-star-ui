// The teardown check (setup.ts) sees a timer editor code started and left pending, and forgets it once cleared.
import "./setup";
import { expect, it } from "vitest";
import { leakedTimers } from "./timers";
import { markActive, markGone } from "../impl/carets";

it("reports a pending editor timer by the line that started it, and nothing once it is cleared", () => {
  leakedTimers();
  markActive(7);
  markGone(7);
  expect(leakedTimers()).toEqual([]);
  markActive(7);
  expect(leakedTimers()).toEqual([expect.stringMatching(/src[\\/]docs[\\/]editor[\\/]impl[\\/]carets\.ts:\d+$/)]);
  markGone(7);
});
