/**
 * Core provider interfaces for the NeuroFLAME Epic connector.
 *
 * Design reference: NeuroFLAME_Epic_Integration_Pilot.docx, Section 5
 * ("Proposed NeuroFLAME Architecture").
 *
 * Clinical retrieval and imaging retrieval are deliberately separate
 * interfaces. A NeuroFLAME client wires one ClinicalProvider and one
 * ImagingProvider together (via a CohortBuilder) without either side
 * knowing the other's implementation. This keeps the analysis layer
 * independent of Epic-specific details, and lets an institution swap in
 * Oracle Health/Cerner, a research warehouse, or a synthetic provider
 * without touching cohort/analysis code (Section 17).
 *
 * Intended to run in the Electron main process (or a small local
 * backend service NeuroFLAME's main process talks to) -- not the
 * renderer -- since it handles OAuth2 client credentials / private
 * keys. The renderer should only ever see analysis-ready output.
 */

/** The three imaging information tiers from Section 3 of the pilot doc. */
export enum ImagingLevel {
  Metadata = "metadata", // Level 1: imaging/radiology info only
  StructuredMeasurement = "structured_measurement", // Level 2
  RawMri = "raw_mri", // Level 3: requires local processing
}

/**
 * Subject-level clinical data pulled from the Clinical Provider.
 *
 * `localSubjectKey` is the connector-internal linkage id (Section 9)
 * and is never propagated past cohort construction. `identifiers`
 * (e.g. Epic patient id) exist only for local linkage/validation and
 * must not appear in the analysis-ready dataset (Section 9).
 */
export interface ClinicalRecord {
  localSubjectKey: string;
  identifiers: Record<string, string>; // e.g. { epicPatientId: "..." }
  dateOfBirth?: string; // ISO date; transformed to age locally, never exported (Section 7)
  diagnoses: FhirResourceLike[]; // raw ICD/SNOMED-coded Condition resources
  encounters: FhirResourceLike[];
  observations: FhirResourceLike[];
  raw?: Record<string, unknown>; // unmapped source payload, for debugging only
}

/** A discovered imaging study, before any measurement has been obtained. */
export interface ImagingStudyReference {
  localSubjectKey: string;
  studyId: string;
  modality?: string;
  studyDate?: string; // ISO date
  availableLevels: ImagingLevel[];
  raw?: Record<string, unknown>;
}

/**
 * A derived/retrieved brain measurement, tagged with the tier it came
 * from so the CohortBuilder can honor the acquisition hierarchy
 * (Section 4: structured measurement > research db > local processing).
 */
export interface BrainMeasurement {
  localSubjectKey: string;
  studyId: string;
  sourceLevel: ImagingLevel;
  measurements: Record<string, number>; // e.g. { hippocampalVolumeMm3: 3421.0 }
  provenance?: string; // human-readable note on how this was obtained
}

/** Minimal shape for an unparsed FHIR resource -- avoids a hard dependency on a full FHIR type package. */
export type FhirResourceLike = Record<string, unknown> & { resourceType?: string };

/**
 * Answers: "what clinical information can I retrieve for this cohort
 * query?" Interpretation of that information (inclusion/exclusion,
 * disease status) is the CohortBuilder's job, not the provider's
 * (Section 6).
 */
export interface ClinicalProvider {
  /** Establish backend authentication (Phase 1). */
  authenticate(): Promise<void>;

  /**
   * Coarse search only (e.g. by Condition code, birthdate range). Returns
   * localSubjectKeys. Fine-grained inclusion/exclusion belongs in the
   * study definition, not here (Section 6).
   */
  findCandidateSubjects(criteria: Record<string, string>): Promise<string[]>;

  getClinicalRecord(localSubjectKey: string): Promise<ClinicalRecord>;
}

/**
 * Answers: "what imaging/brain-measurement information is available for
 * this subject, and at what tier?" Implementations should prefer the
 * lowest-effort tier that satisfies the study's requirements (Section
 * 4's acquisition hierarchy), and may combine multiple sources
 * (structured measurement store + PACS fallback).
 */
export interface ImagingProvider {
  findImagingStudies(localSubjectKey: string): Promise<ImagingStudyReference[]>;

  /**
   * Obtain the required measurements for a study, using the simplest
   * available source (Section 4). Should throw MeasurementUnavailable
   * if no supported mechanism can produce them.
   */
  getBrainMeasurements(
    localSubjectKey: string,
    studyId: string,
    requiredMeasurements: string[]
  ): Promise<BrainMeasurement>;
}

/** Thrown when no configured source can produce a required measurement. */
export class MeasurementUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MeasurementUnavailable";
  }
}

/** Local transform helper (Section 7): derive age from DOB so DOB never has to leave the connector. */
export function ageAt(dateOfBirthIso: string, asOfIso: string): number {
  const dob = new Date(dateOfBirthIso);
  const asOf = new Date(asOfIso);
  let years = asOf.getUTCFullYear() - dob.getUTCFullYear();
  const monthDayNotYetReached =
    asOf.getUTCMonth() < dob.getUTCMonth() ||
    (asOf.getUTCMonth() === dob.getUTCMonth() && asOf.getUTCDate() < dob.getUTCDate());
  if (monthDayNotYetReached) years -= 1;
  return years;
}
