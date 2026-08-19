import { describe, expect, it } from "vitest";
import { SyntheticImagingProvider } from "../src/providers/syntheticImaging.js";
import { ageAt } from "../src/interfaces.js";

describe("SyntheticImagingProvider", () => {
  const provider = new SyntheticImagingProvider({
    supportedMeasurements: ["hippocampalVolumeMm3"],
    seed: "test-seed",
  });

  it("finds one synthetic study per subject", async () => {
    const studies = await provider.findImagingStudies("subject-001");
    expect(studies).toHaveLength(1);
    expect(studies[0].localSubjectKey).toBe("subject-001");
  });

  it("returns deterministic measurements for the same inputs", async () => {
    const studies = await provider.findImagingStudies("subject-001");
    const first = await provider.getBrainMeasurements("subject-001", studies[0].studyId, [
      "hippocampalVolumeMm3",
    ]);
    const second = await provider.getBrainMeasurements("subject-001", studies[0].studyId, [
      "hippocampalVolumeMm3",
    ]);
    expect(first.measurements.hippocampalVolumeMm3).toBe(second.measurements.hippocampalVolumeMm3);
  });

  it("rejects unsupported measurements", async () => {
    await expect(
      provider.getBrainMeasurements("subject-001", "study-1", ["unsupportedMeasure"])
    ).rejects.toThrow(/not configured to produce/);
  });
});

describe("ageAt", () => {
  it("derives age from date of birth without exposing DOB downstream (Section 7)", () => {
    expect(ageAt("1990-06-15", "2026-06-14")).toBe(35);
    expect(ageAt("1990-06-15", "2026-06-15")).toBe(36);
  });
});
