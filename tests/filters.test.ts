import { describe, it, expect } from "vitest";
import { toggleFilterTag, matchFilterTags } from "../src/shared/filters";
describe("filter tag semantics", () => {
  it("replaces an exclusive status rather than selecting contradictory states", () => {
    expect(
      toggleFilterTag(
        ["status:Continuing", "award:Emmy winner"],
        "status:Ended",
      ),
    ).toEqual(["award:Emmy winner", "status:Ended"]);
  });
  it("keeps multi-select awards and allows AND or OR", () => {
    const selected = toggleFilterTag(
      ["award:Emmy winner"],
      "award:Golden Globe winner",
    );
    expect(selected).toHaveLength(2);
    expect(matchFilterTags(["award:Emmy winner"], selected, "any")).toBe(true);
    expect(matchFilterTags(["award:Emmy winner"], selected, "all")).toBe(false);
    expect(matchFilterTags(selected, selected, "all")).toBe(true);
  });
  it("keeps the exclusive state constraint even in OR mode", () => {
    expect(
      matchFilterTags(
        ["status:Ended", "award:Emmy winner"],
        ["status:Continuing", "award:Emmy winner"],
        "any",
      ),
    ).toBe(false);
  });
  it("can remove a selected exclusive tag", () => {
    expect(toggleFilterTag(["status:Ended"], "status:Ended")).toEqual([]);
  });
});
