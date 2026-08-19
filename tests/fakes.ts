import type {
  BrainMeasurement,
  ClinicalProvider,
  ClinicalRecord,
  ImagingProvider,
  ImagingStudyReference,
} from "../src/interfaces.js";
import { ImagingLevel, MeasurementUnavailable } from "../src/interfaces.js";

/** In-memory ClinicalProvider for tests -- no network, deterministic. */
export class FakeClinicalProvider implements ClinicalProvider {
  private records = new Map<string, ClinicalRecord>();
  public authenticateCalls = 0;

  addRecord(record: ClinicalRecord): void {
    this.records.set(record.localSubjectKey, record);
  }

  async authenticate(): Promise<void> {
    this.authenticateCalls += 1;
  }

  async findCandidateSubjects(_criteria: Record<string, string>): Promise<string[]> {
    return Array.from(this.records.keys()).sort();
  }

  async getClinicalRecord(localSubjectKey: string): Promise<ClinicalRecord> {
    const record = this.records.get(localSubjectKey);
    if (!record) throw new Error(`no fake record for ${localSubjectKey}`);
    return record;
  }
}

/** In-memory ImagingProvider that either always succeeds or always throws MeasurementUnavailable. */
export class FakeImagingProvider implements ImagingProvider {
  constructor(
    private readonly behavior: "supply" | "unavailable",
    private readonly fixedMeasurements: Record<string, number> = {}
  ) {}

  async findImagingStudies(localSubjectKey: string): Promise<ImagingStudyReference[]> {
    return [
      {
        localSubjectKey,
        studyId: `study-${localSubjectKey}`,
        modality: "MR",
        availableLevels: [ImagingLevel.StructuredMeasurement],
      },
    ];
  }

  async getBrainMeasurements(
    localSubjectKey: string,
    studyId: string,
    requiredMeasurements: string[]
  ): Promise<BrainMeasurement> {
    if (this.behavior === "unavailable") {
      throw new MeasurementUnavailable(`fake provider cannot supply measurements for ${localSubjectKey}`);
    }
    const measurements: Record<string, number> = {};
    for (const name of requiredMeasurements) {
      measurements[name] = this.fixedMeasurements[name] ?? 1234.5;
    }
    return {
      localSubjectKey,
      studyId,
      sourceLevel: ImagingLevel.StructuredMeasurement,
      measurements,
      provenance: "fake",
    };
  }
}
