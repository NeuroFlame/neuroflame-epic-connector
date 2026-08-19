# @neuroflame/epic-connector

Epic FHIR clinical + imaging connector for a NeuroFLAME client, scaffolded
from `NeuroFLAME_Epic_Integration_Pilot.docx`. NeuroFLAME's client is
React/Electron, so this is TypeScript/Node, intended to run in Electron's
**main process** (auth handling holds a private key and bearer tokens —
keep it out of the renderer).

## What's here

Maps directly to Section 5's architecture (Clinical Provider / Imaging
Provider, kept separate so the analysis layer stays Epic-agnostic —
Section 17):

| File | Pilot doc reference |
|---|---|
| `src/interfaces.ts` | `ClinicalProvider` / `ImagingProvider` contracts, `ImagingLevel` tiers (Section 3), `ageAt()` local-transform helper (Section 7) |
| `src/auth/backendServiceAuth.ts` | SMART Backend Services / JWT client assertion auth (Phase 1) |
| `src/providers/epicFhirClinical.ts` | Epic FHIR Clinical Provider (Section 2) |
| `src/providers/epicImaging.ts` | Epic-connected Imaging Provider, Levels 1–3 (Section 3–4, Phases 2–4) |
| `src/providers/syntheticImaging.ts` | Sandbox fallback (Section 11) — same interface, drop-in replaceable |
| `src/studyDefinition.ts` | Configurable diagnosis/covariate/imaging criteria (Section 6, Section 7) |
| `src/cohortBuilder.ts` | Combines both providers against a `StudyDefinition` (Section 6) |
| `src/neuroflamePackage.ts` | Serializes a `CohortResult` into a portable package for the NVFlare/analysis side |
| `src/credentials/` | Where the Epic private key lives at rest (see below) |
| `ui/` | Standalone local demo web app for interactively building/filtering a cohort (see "UI demo" below) -- not part of the package API |

## Storing the OAuth credentials

There's no interactive login in this flow -- Section 10's backend
authentication is JWT client assertion, so the private key that signs
each token request has to live somewhere on the machine running the
connector. The question is how it's protected at rest, not whether it's
local.

| Store | When to use |
|---|---|
| `ElectronSafeStorageCredentialStore` | Running inside NeuroFLAME's Electron **main process**. Defers to the OS secret store (Keychain / DPAPI / libsecret) via Electron's `safeStorage`; only ciphertext touches disk. `electron` is dynamically imported, not a hard dependency, so the rest of this package works fine without it installed. |
| `InsecureFileCredentialStore` | Local dev only (e.g. exercising the sandbox with throwaway credentials). Plaintext JSON, file mode `0600`. Not a substitute for real secret storage -- don't point this at real institutional credentials. |

Both implement the same `CredentialStore` interface (`save` / `load` /
`delete`), and `EpicBackendServiceAuth.fromCredentialStore(store, opts)`
builds an auth client directly from whichever one you're using:

```ts
const auth = await EpicBackendServiceAuth.fromCredentialStore(store, {
  tokenUrl: "https://fhir.epic.com/interconnect-fhir-oauth/oauth2/token",
  clientId: "<non-production client id>",
  privateKeyStoreKey: "epicPrivateKey", // whatever key you saved it under
});
```

If this connector ends up running standalone outside Electron (see
"Where this actually runs" below), swap in an OS-keychain library (e.g.
`keytar`) or your deployment platform's secret manager by implementing
`CredentialStore` -- the rest of the connector doesn't care which one
you use.

## NeuroFLAME-ready package

`CohortBuilder` produces in-memory results; `neuroflamePackage.ts` is the
handoff boundary. It's deliberately format-agnostic (CSV + JSON, not a
Node- or Python-specific serialization) and deliberately decoupled from
*where* this connector runs -- Electron main process, a standalone
service, wherever. The federated analysis step (NVFlare, Python) reads
the package independently, on its own schedule, in its own process.

```ts
await writeNeuroflamePackage(cohortResult, {
  packageDir: "./out/study-1",       // manifest.json + cohort.csv -- safe to hand off
  linkagePath: "./local-only/linkage.json", // optional, site-local only, see below
});
```

- `manifest.json` — study id, subject count, column names, and an
  **aggregated** exclusion-reason count (no subject-level exclusion
  detail, so it's safe to share).
- `cohort.csv` — one row per included subject: a fresh opaque `rowId`,
  diagnosis group, covariates, brain measurements, measurement
  provenance.
- **No `localSubjectKey` anywhere in the package.** Section 9 says
  linkage identifiers don't need to leave the institution or enter the
  analysis-ready dataset -- read here as covering the local subject key
  too, not just Epic-specific ids. If you want the
  `localSubjectKey ↔ rowId` mapping for site-side QC, pass
  `linkagePath` explicitly; omit it and nothing is written. Keep that
  file separate from whatever directory actually gets handed to NVFlare.

## CohortBuilder

```ts
const builder = new CohortBuilder(
  clinicalProvider,
  [structuredMeasurementProvider, epicPacsProvider, syntheticFallback], // priority order, Section 4
  studyDefinition
);
const { included, excluded } = await builder.build();
```

- **Diagnosis groups and exclusion codes are data, not code** (`StudyDefinition`) — per Section 7, ICD/SNOMED mappings should be configurable rather than hard-coded.
- **`imagingProviders` is an ordered list**, tried per subject until one returns measurements or all throw `MeasurementUnavailable` — this is what makes Section 4's hierarchy (structured measurement → research DB → local MRI processing) a real behavior rather than a comment: each tier can be a genuinely different provider.
- Output (`AnalysisReadySubject`) never carries DOB or Epic identifiers — only derived covariates (e.g. `age`), the matched `diagnosisGroup`, and brain measurements. Covered by a test that asserts the raw DOB/identifier strings don't appear in the serialized output.
- `excluded` records keep a `reason` string per subject — useful for validating cohort construction against Section 14's success criteria before wiring in a real Epic environment.

## Status: Section 10-11 finding baked in

The public Epic developer sandbox does **not** reliably expose
`ImagingStudy` data or a DICOMweb/PACS endpoint with downloadable
studies. `EpicImagingProvider` is written against the documented
interfaces so it's ready for a research-hospital environment (Section
16), but expect it to return empty/unavailable against the sandbox.
`SyntheticImagingProvider` is the practical path for the rest of Phase
1–3 development right now — wire it in first, swap to
`EpicImagingProvider` once a research-hospital PACS is available.

## Not yet implemented (explicit extension points)

- **Level 2 structured-measurement lookup** in `EpicImagingProvider` —
  institution-specific, left as a stub.
- **Local DICOM → measurement pipeline** — out of scope for the
  connector itself; NeuroFLAME's existing HALFpipe/fMRIPrep pipeline
  work is the natural place to hook this in once DICOMweb retrieval is
  live.
- **Local subject-association store** (Section 9) — this scaffold
  currently uses the Epic patient id as `localSubjectKey` directly for
  simplicity; production should generate its own local key and map it,
  per Section 9.

## UI demo: interactive cohort builder

`ui/` is a standalone local web app for building/filtering a cohort by
hand instead of scripting `CohortBuilder` directly -- useful for trying
out diagnosis-group and exclusion-code combinations before wiring a
real study definition. It's a demo harness, not part of the package's
public API (`src/index.ts`); nothing under `ui/` is published.

```bash
npm install && npm run ui   # builds, then serves http://localhost:4173
```

- **Data source** is chosen per-run in the form:
  - *Synthetic roster* (default) -- 10 bundled synthetic subjects +
    `SyntheticImagingProvider`, fully offline, no credentials needed.
  - *Real Epic connection* -- wires `EpicFhirClinicalProvider` +
    `EpicBackendServiceAuth`, with `EpicImagingProvider` tried first and
    `SyntheticImagingProvider` as the Section 4 fallback. The private
    key you paste in is held only in that request's memory and is never
    written to disk by the server; expect it to actually succeed only
    against a real Epic sandbox/institution, per the Section 10-11
    finding above.
- Build diagnosis groups, exclusion codes, age range, and required
  imaging measurements from checkboxes, then **Build cohort** runs the
  real `CohortBuilder` and shows included/excluded subjects plus
  download buttons for `manifest.json` / `cohort.csv`.
- Server code: `ui/server.js` (Node `http`, no framework). Front end:
  `ui/public/` (vanilla HTML/CSS/JS, no build step).

## Setup (Phase 1: Epic connectivity)

1. Register a backend app at https://fhir.epic.com (App Orchard →
   non-production/sandbox), request backend-services (client
   credentials) auth, and upload your public key.
2. Set `EpicBackendServiceAuth`'s `tokenUrl`, `clientId`, and
   `privateKeyPem` (PKCS8 PEM) from that registration.
3. `npm install && npm run build && npm test`.

## Where this actually runs

Deliberately unresolved for now: this connector doesn't need to run in
NeuroFLAME's Electron main process. Since its output boundary is a
package on disk (see above), the only real constraint is that whatever
process runs it can hold OAuth2 client credentials / a private key
safely -- Electron main, a standalone Node service, a scheduled job,
etc. all satisfy that equally. Worth deciding based on how NeuroFLAME's
Electron app relates to its NVFlare (Python) client process at a given
site, not on anything in this package.

## Getting this into NeuroFLAME

This is a standalone package right now (not yet wired into the
NeuroFLAME repo). Suggested next step: publish it internally (private
npm registry or a git dependency) and import it from NeuroFLAME's
Electron main process, or vendor it into `electron/` directly if
NeuroFLAME doesn't have a private-package workflow yet — whichever
matches how NeuroFLAME already pulls in other internal modules.
