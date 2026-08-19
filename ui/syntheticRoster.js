/**
 * Bundled synthetic patient roster for the cohort-builder demo UI.
 *
 * Deliberately not real Epic sandbox data (per the README's Section
 * 10-11 finding, the public sandbox doesn't reliably expose the data
 * this demo needs anyway) -- just enough spread across age and
 * diagnosis to make cohort filtering visibly do something when driven
 * from the UI. Shape matches ClinicalRecord exactly, so this is a
 * drop-in stand-in for a real ClinicalProvider's records, same as
 * SyntheticImagingProvider stands in on the imaging side.
 */

const ICD10 = "http://hl7.org/fhir/sid/icd-10-cm";

/** Codes offered in the UI's diagnosis-group / exclusion builders. */
export const DIAGNOSIS_CATALOG = [
  { code: "F32.1", label: "Major depressive disorder, moderate (F32.1)" },
  { code: "F41.1", label: "Generalized anxiety disorder (F41.1)" },
  { code: "G30.9", label: "Alzheimer's disease, unspecified (G30.9)" },
  { code: "F10.20", label: "Alcohol dependence, uncomplicated (F10.20)" },
  { code: "Z00.00", label: "General exam, no abnormal findings (Z00.00)" },
];

/** Measurement names SyntheticImagingProvider is configured to produce for this demo. */
export const MEASUREMENT_CATALOG = [
  { name: "hippocampalVolumeMm3", label: "Hippocampal volume (mm³)" },
  { name: "corticalThicknessMm", label: "Cortical thickness (mm)" },
  { name: "totalBrainVolumeMm3", label: "Total brain volume (mm³)" },
];

const condition = (code) => ({
  resourceType: "Condition",
  code: { coding: [{ system: ICD10, code }] },
});

function record(localSubjectKey, epicPatientId, dateOfBirth, codes) {
  return {
    localSubjectKey,
    identifiers: { epicPatientId },
    dateOfBirth,
    diagnoses: codes.map(condition),
    encounters: [],
    observations: [],
  };
}

/** 10 subjects, spread across age and diagnosis so filters visibly change the cohort. */
export const SYNTHETIC_ROSTER = [
  record("subj-001", "epic-a1", "1980-03-14", ["F32.1"]),
  record("subj-002", "epic-a2", "2015-06-01", ["F32.1"]), // too young for most adult studies
  record("subj-003", "epic-a3", "1975-11-02", ["Z00.00"]), // no diagnosis-group match
  record("subj-004", "epic-a4", "1990-01-20", ["G30.9"]),
  record("subj-005", "epic-a5", "1955-07-08", ["G30.9"]),
  record("subj-006", "epic-a6", "1988-09-30", ["F41.1", "F10.20"]), // matches a group but also an exclusion code
  record("subj-007", "epic-a7", "1968-04-12", ["F41.1"]),
  { ...record("subj-008", "epic-a8", undefined, ["G30.9"]) }, // no DOB -- exercises the "DOB unavailable" exclusion
  record("subj-009", "epic-a9", "1999-12-25", ["F32.1"]),
  record("subj-010", "epic-a10", "1932-05-19", ["F32.1"]), // very old -- exercises an age max
];

export const SYNTHETIC_ICD10_SYSTEM = ICD10;
