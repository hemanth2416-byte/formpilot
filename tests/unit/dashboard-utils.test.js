import { describe, expect, it } from "vitest";
import {
  buildProfilePatchPayload,
  createProfileDraft
} from "../../web/src/utils/dashboard.js";

describe("buildProfilePatchPayload", () => {
  it("returns only changed scalar fields", () => {
    const originalProfile = {
      firstName: "Heman",
      lastName: "K",
      email: "heman@example.com",
      phone: "5551234567",
      currentTitle: "Engineer"
    };
    const draft = createProfileDraft(originalProfile);
    draft.phone = "5559990000";

    expect(buildProfilePatchPayload(draft, originalProfile)).toEqual({
      phone: "5559990000"
    });
  });

  it("returns changed list fields and ignores untouched ones", () => {
    const originalProfile = {
      skills: ["React", "Node.js"],
      experience: ["Built extension flows"],
      education: ["B.S. Computer Science"],
      summary: "Builder"
    };
    const draft = createProfileDraft(originalProfile);
    draft.skillsText = "React, Node.js, Playwright";
    draft.summary = "Builder";

    expect(buildProfilePatchPayload(draft, originalProfile)).toEqual({
      skills: ["React", "Node.js", "Playwright"]
    });
  });
});
