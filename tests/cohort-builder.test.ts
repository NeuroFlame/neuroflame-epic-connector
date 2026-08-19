import { describe, expect, it } from "vitest";
import { CohortBuilder } from "../src/cohortBuilder.js";
import type { ClinicalRecord } from "../src/interfaces.js";
import type { StudyDefinition } from "../src/studyDefinition.js";
import { FakeClinicalProvider, FakeImagingProvider } from "./fakes.js";

const ICD10 = "http://hl7.org/fhir/sid/icd-10-cm";

function condition(system: string, code: string) {
  return { resourceType: "Condition", code: { coding: [{ system, code }] } };
}

function baseRecord(overrides: Partial<ClinicalRecord>): ClinicalRecord {
  return {
    localSubjectKey: "s1",
    identifiers: {},
    diagnoses: [],
    encounters: [],
    observations: [],
    ...overrides,
  };
}

function baseStudy(overrides: Partial<StudyDefinition> = {}): StudyDefinition {
  return {
    id: "study-1",
    candidateSearchCriteria: {},
    diagnosisGroups: [{ name: "case", matchAnyCode: [{ system: ICD10, code: "G30" }] }],
    imaging: { requiredMeasurements: ["hippocampalVolumeMm3"] },
    asOfDate: "2026-01-01",
    ...overrides,
  };
}

describe("CohortBuilder", () => {
  it("includes a subject matching diagnosis group, age range, and imaging", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(
      baseRecord({
        localSubjectKey: "s1",
        dateOfBirth: "1960-01-01",
        diagnoses: [condition(ICD10, "G30")],
      })
    );
    const study = baseStudy({ ageRange: { min: 50, max: 90 } });
    const builder = new CohortBuilder(clinical, [new FakeImagingProvider("supply")], study);

    const result = await builder.build();

    expect(result.excluded).toHaveLength(0);
    expect(result.included).toHaveLength(1);
    expect(result.included[0]).toMatchObject({
      localSubjectKey: "s1",
      age: 66,
      diagnosisGroup: "case",
      brainMeasurements: { hippocampalVolumeMm3: 1234.5 },
    });
  });

  it("excludes a subject outside the age range", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(
      baseRecord({ localSubjectKey: "s1", dateOfBirth: "2020-01-01", diagnoses: [condition(ICD10, "G30")] })
    );
    const study = baseStudy({ ageRange: { min: 50 } });
    const builder = new CohortBuilder(clinical, [new FakeImagingProvider("supply")], study);

    const result = await builder.build();

    expect(result.included).toHaveLength(0);
    expect(result.excluded[0].reason).toMatch(/below minimum/);
  });

  it("excludes a subject matching an exclusion code even if it matches a diagnosis group", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(
      baseRecord({
        localSubjectKey: "s1",
        diagnoses: [condition(ICD10, "G30"), condition(ICD10, "F03")],
      })
    );
    const study = baseStudy({ exclusionCodes: [{ system: ICD10, code: "F03" }] });
    const builder = new CohortBuilder(clinical, [new FakeImagingProvider("supply")], study);

    const result = await builder.build();

    expect(result.included).toHaveLength(0);
    expect(result.excluded[0].reason).toMatch(/exclusion diagnosis/);
  });

  it("excludes a subject matching no diagnosis group", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(baseRecord({ localSubjectKey: "s1", diagnoses: [condition(ICD10, "Z00")] }));
    const study = baseStudy();
    const builder = new CohortBuilder(clinical, [new FakeImagingProvider("supply")], study);

    const result = await builder.build();

    expect(result.included).toHaveLength(0);
    expect(result.excluded[0].reason).toMatch(/did not match any configured diagnosis group/);
  });

  it("falls through to the next ImagingProvider in priority order (Section 4 hierarchy)", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(baseRecord({ localSubjectKey: "s1", diagnoses: [condition(ICD10, "G30")] }));
    const study = baseStudy();
    const unavailable = new FakeImagingProvider("unavailable");
    const fallback = new FakeImagingProvider("supply", { hippocampalVolumeMm3: 4200 });
    const builder = new CohortBuilder(clinical, [unavailable, fallback], study);

    const result = await builder.build();

    expect(result.included).toHaveLength(1);
    expect(result.included[0].brainMeasurements.hippocampalVolumeMm3).toBe(4200);
  });

  it("excludes a subject when no ImagingProvider in the chain can supply required measurements", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(baseRecord({ localSubjectKey: "s1", diagnoses: [condition(ICD10, "G30")] }));
    const study = baseStudy();
    const builder = new CohortBuilder(
      clinical,
      [new FakeImagingProvider("unavailable"), new FakeImagingProvider("unavailable")],
      study
    );

    const result = await builder.build();

    expect(result.included).toHaveLength(0);
    expect(result.excluded[0].reason).toMatch(/no configured imaging provider/);
  });

  it("never includes date of birth or raw identifiers in analysis-ready output (Section 7, Section 9)", async () => {
    const clinical = new FakeClinicalProvider();
    clinical.addRecord(
      baseRecord({
        localSubjectKey: "s1",
        dateOfBirth: "1960-01-01",
        identifiers: { epicPatientId: "epic-abc-123" },
        diagnoses: [condition(ICD10, "G30")],
      })
    );
    const builder = new CohortBuilder(clinical, [new FakeImagingProvider("supply")], baseStudy());

    const result = await builder.build();
    const subject = result.included[0];

    expect(JSON.stringify(subject)).not.toContain("1960-01-01");
    expect(JSON.stringify(subject)).not.toContain("epic-abc-123");
  });
});
