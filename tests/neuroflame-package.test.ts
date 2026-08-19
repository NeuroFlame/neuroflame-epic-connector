import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNeuroflamePackage, writeNeuroflamePackage } from "../src/neuroflamePackage.js";
import type { CohortResult } from "../src/cohortBuilder.js";

function sampleResult(): CohortResult {
  return {
    studyId: "study-1",
    included: [
      {
        localSubjectKey: "epic-secret-001",
        age: 66,
        diagnosisGroup: "case",
        covariates: { age: 66 },
        brainMeasurements: { hippocampalVolumeMm3: 3421.1 },
        measurementProvenance: "synthetic (sandbox development fallback, Section 11)",
      },
      {
        localSubjectKey: "epic-secret-002",
        age: 71,
        diagnosisGroup: "control",
        covariates: { age: 71 },
        brainMeasurements: { hippocampalVolumeMm3: 3980.0 },
        measurementProvenance: "synthetic (sandbox development fallback, Section 11)",
      },
    ],
    excluded: [
      { localSubjectKey: "epic-secret-003", reason: "age 12 below minimum 50" },
      { localSubjectKey: "epic-secret-004", reason: "age 12 below minimum 50" },
      { localSubjectKey: "epic-secret-005", reason: "did not match any configured diagnosis group" },
    ],
  };
}

describe("buildNeuroflamePackage", () => {
  it("produces a manifest with correct counts and column names", () => {
    const pkg = buildNeuroflamePackage(sampleResult());

    expect(pkg.manifest.studyId).toBe("study-1");
    expect(pkg.manifest.subjectCount).toBe(2);
    expect(pkg.manifest.covariateNames).toEqual(["age"]);
    expect(pkg.manifest.measurementNames).toEqual(["hippocampalVolumeMm3"]);
  });

  it("aggregates exclusion reasons into counts only", () => {
    const pkg = buildNeuroflamePackage(sampleResult());

    expect(pkg.manifest.exclusionSummary).toEqual({
      "age 12 below minimum 50": 2,
      "did not match any configured diagnosis group": 1,
    });
  });

  it("writes one CSV row per included subject with expected columns", () => {
    const pkg = buildNeuroflamePackage(sampleResult());
    const [header, row1, row2] = pkg.csv.trim().split("\n");

    expect(header).toBe("rowId,diagnosisGroup,age,hippocampalVolumeMm3,measurementProvenance");
    expect(row1).toContain("row-0001,case,66,3421.1");
    expect(row2).toContain("row-0002,control,71,3980");
  });

  it("never puts localSubjectKey in the manifest or CSV (Section 9)", () => {
    const pkg = buildNeuroflamePackage(sampleResult());
    const serializedPackage = JSON.stringify(pkg.manifest) + pkg.csv;

    for (const key of ["epic-secret-001", "epic-secret-002", "epic-secret-003"]) {
      expect(serializedPackage).not.toContain(key);
    }
  });

  it("keeps the localSubjectKey<->rowId mapping only in localLinkage, separate from the package", () => {
    const pkg = buildNeuroflamePackage(sampleResult());

    expect(pkg.localLinkage).toEqual([
      { rowId: "row-0001", localSubjectKey: "epic-secret-001" },
      { rowId: "row-0002", localSubjectKey: "epic-secret-002" },
    ]);
  });
});

describe("writeNeuroflamePackage", () => {
  it("writes manifest.json + cohort.csv to packageDir, and only writes linkage when a path is given", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-pkg-"));
    const packageDir = join(dir, "package");
    const linkagePath = join(dir, "local-only", "linkage.json");

    await writeNeuroflamePackage(sampleResult(), { packageDir, linkagePath });

    const packageFiles = (await readdir(packageDir)).sort();
    expect(packageFiles).toEqual(["cohort.csv", "manifest.json"]);

    const manifest = JSON.parse(await readFile(join(packageDir, "manifest.json"), "utf8"));
    expect(manifest.subjectCount).toBe(2);

    const linkage = JSON.parse(await readFile(linkagePath, "utf8"));
    expect(linkage).toHaveLength(2);
  });

  it("does not write a linkage file at all when linkagePath is omitted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nf-pkg-"));
    const packageDir = join(dir, "package");

    await writeNeuroflamePackage(sampleResult(), { packageDir });

    const packageFiles = (await readdir(packageDir)).sort();
    expect(packageFiles).toEqual(["cohort.csv", "manifest.json"]);
  });
});
