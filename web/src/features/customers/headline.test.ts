import { describe, expect, it } from "vitest";

import { customersHeadline } from "@/features/customers/headline";
import type { CommercialState } from "@/lib/types";

function list(...states: CommercialState[]) {
  return states.map((commercialState) => ({ commercialState }));
}

describe("customersHeadline", () => {
  it("is a sentence at zero, with no secondary fact", () => {
    expect(customersHeadline([], false)).toEqual({
      answer: "No customers yet.",
      secondary: null,
    });
    expect(customersHeadline([], true)).toEqual({
      answer: "No customers match.",
      secondary: null,
    });
  });

  it("counts one customer in the singular", () => {
    expect(customersHeadline(list("paying"), false)).toEqual({
      answer: "1 customer.",
      secondary: "1 paying, none on trial.",
    });
    expect(customersHeadline(list("trial"), true)).toEqual({
      answer: "1 customer matches.",
      secondary: "None paying, 1 on trial.",
    });
  });

  it("counts paying and trial from the list it is given", () => {
    expect(
      customersHeadline(list("paying", "paying", "trial", "signup", "lapsed"), false),
    ).toEqual({ answer: "5 customers.", secondary: "2 paying, 1 on trial." });
    expect(customersHeadline(list("trial", "trial", "paying"), true)).toEqual({
      answer: "3 customers match.",
      secondary: "1 paying, 2 on trial.",
    });
  });

  it("does not count a failed payment as paying", () => {
    expect(customersHeadline(list("grace_period", "lapsed", "signup"), false)).toEqual({
      answer: "3 customers.",
      secondary: "None paying or on trial.",
    });
  });
});
