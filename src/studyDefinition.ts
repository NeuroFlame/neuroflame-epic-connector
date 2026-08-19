/**
 * Study definition types (Section 6: "Study-Driven Cohort Construction").
 *
 * "The Epic connector should retrieve information; the study definition
 * should determine how that information is interpreted." This file is
 * the interpretation layer — it never talks to Epic directly.
 *
 * Diagnosis/coding mappings are deliberately data, not code (Section 7:
 * "These mappings should be configurable rather than hard-coded").
 */

export interface CodeableCriterion {
  /** e.g. "http://hl7.org/fhir/sid/icd-10-cm" or "http://snomed.info/sct" */
  system: string;
  code: string;
}

/**
 * One analytical group a subject can be sorted into based on matching
 * diagnosis codes -- e.g. "case" vs "control" (Section 7: "diagnoses can
 * be evaluated locally against study-defined ICD or SNOMED criteria to
 * derive disease status or analytical groups").
 */
export interface DiagnosisGroupDefinition {
  name: string;
  matchAnyCode: CodeableCriterion[];
}

export interface ImagingRequirements {
  /** e.g. "MR". Leave undefined to accept any modality. */
  modality?: string;
  /** Names the ImagingProvider(s) must be able to supply, e.g. ["hippocampalVolumeMm3"]. */
  requiredMeasurements: string[];
}

/**
 * A single study's cohort criteria (Section 6's examples: qualifying
 * diagnosis, age range, availability of a brain MRI, required imaging
 * sequences, specified exclusions, completeness of required covariates).
 */
export interface StudyDefinition {
  id: string;

  /** Coarse search criteria passed straight through to ClinicalProvider.findCandidateSubjects. */
  candidateSearchCriteria: Record<string, string>;

  ageRange?: { min?: number; max?: number };

  /** A subject must match at least one group to be included; the matched group name becomes their diagnosisGroup. */
  diagnosisGroups: DiagnosisGroupDefinition[];

  /** A subject matching any of these is excluded outright, regardless of diagnosisGroups (Section 6: "specified exclusions"). */
  exclusionCodes?: CodeableCriterion[];

  /** Covariate names that must be derivable for a subject, or they're excluded (Section 6: "completeness of required covariates"). */
  requiredCovariates?: string[];

  imaging: ImagingRequirements;

  /** Reference date for age calculation; defaults to "today" if omitted. */
  asOfDate?: string;
}
