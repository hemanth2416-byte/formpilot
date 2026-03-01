/**
 * sprint17-matcher.test.js
 *
 * Tests for Sprint 17 matcher.js additions:
 *   - addressLine1/2 extra keywords ("address 1", "address 2", "apartment")
 *   - postalCode extra keywords ("post code", "zip code", "postal")
 *   - phoneType new key
 */

import { describe, it, expect } from "vitest";
import { heuristicMatch } from "../../src/shared/matcher.js";

function makeField(overrides) {
  return {
    labelText:     "",
    placeholder:   "",
    name:          "",
    id:            "",
    type:          "text",
    tag:           "input",
    autocomplete:  "",
    signatureText: "",
    ...overrides,
  };
}

describe("matcher — Sprint 17 address/zip keyword expansions", () => {
  it("matches 'address 1' label to address1", () => {
    const f = makeField({ labelText: "Address 1", signatureText: "address 1" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("address1");
  });

  it("matches 'address 2' label to address2", () => {
    const f = makeField({ labelText: "Address 2", signatureText: "address 2" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("address2");
  });

  it("matches 'apartment' label to address2", () => {
    const f = makeField({ labelText: "Apartment / Suite", signatureText: "apartment suite" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("address2");
  });

  it("matches 'post code' label to postalCode", () => {
    const f = makeField({ labelText: "Post Code", signatureText: "post code" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("postalCode");
  });

  it("matches 'zip code' label to postalCode", () => {
    const f = makeField({ labelText: "Zip Code", signatureText: "zip code" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("postalCode");
  });
});

describe("matcher — Sprint 17 phoneType key", () => {
  it("matches 'phone type' label to phoneType", () => {
    const f = makeField({ labelText: "Phone Type", signatureText: "phone type" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("phoneType");
  });

  it("matches 'phone device type' label to phoneType", () => {
    const f = makeField({ labelText: "Phone Device Type", signatureText: "phone device type" });
    const { profileKey } = heuristicMatch(f);
    expect(profileKey).toBe("phoneType");
  });
});
