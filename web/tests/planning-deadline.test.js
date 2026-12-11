import { describe, expect, it } from "vitest";
import { kyivDateTime, kyivDeadline } from "../src/lib/dates.js";
describe("Kyiv execution deadlines", () => {
  it("round-trips local deadlines independently of the browser time zone", () => {
    expect(kyivDeadline("2026-01-12T09:00")).toBe("2026-01-12T07:00:00Z");
    expect(kyivDeadline("2026-07-12T09:00")).toBe("2026-07-12T06:00:00Z");
    expect(kyivDateTime("2026-07-12T06:00:00Z")).toBe("2026-07-12T09:00");
  });
  it("requires both parts of a Kyiv deadline", () => {
    expect(() => kyivDeadline("2026-07-12T")).toThrow("дату й час");
    expect(() => kyivDeadline("T09:00")).toThrow("дату й час");
  });
  it("asks for an unambiguous time at both DST boundaries", () => {
    expect(() => kyivDeadline("2026-03-29T03:30")).toThrow();
    expect(() => kyivDeadline("2026-10-25T03:30")).toThrow();
  });
});
