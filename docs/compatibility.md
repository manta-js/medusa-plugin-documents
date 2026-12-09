# Compatibility — @mantajs/documents 0.2.1-sales.0

Candidate target: Medusa/framework/Admin SDK 2.23.1, UI 4.3.1, React/React DOM 19.3.1 and React Router 7.18.5; Linux, PostgreSQL 16 and Redis for the staged application qualification. The qualification toolchain uses Node 24.14.1, npm 11.21.3 and TypeScript 6.0.3. Node >=24.14.1 is the standalone source minimum, not a claim that every admitted Node version was tested. Keep exact native peers aligned; do not use `--force` or `--legacy-peer-deps`.

The matched optional composition is Core 1.1.0-sales.0, Sales Representative 0.1.0, Documents 0.2.1-sales.0, shared negotiation engine 0.2.3-sales.0 and Quotation/Sales Proposals 0.1.2-sales.0. Documents remains independent of Core; the engine's Documents integration is optional and application templates/renderers are separately configured. The engine is registered once; each installed facade enables its own origin. Manta Dashboard 1.0.2 is a separate optional UI target, not the native `@medusajs/dashboard` dependency.

No native Medusa file patch or postinstall rewrite is required. Native permissions remain in effect. An installed plugin does not establish that every integration or external provider is qualified. The exact archive hashes, source commits, dependency graph and executed HTTP/browser/migration checks must be taken from this candidate's receipt. Runtime qualification in progress is not reported as passed here. No new latency, volume or memory claim is inferred from older campaigns.

This candidate is not asserted published on npm. Local archive paths are qualification inputs; public distribution is exclusively through npm after a separate publication mandate and registry verification. See [installation](installation.md) and [release](release.md).

## Historical qualification — previous Medusa 2.23.0 edition

The frozen notes below belong to the previous edition. Words such as “current”, package versions, test counts, patches and performance measurements inside this historical section refer only to that earlier campaign. They are retained for provenance and do not define candidate dependencies, installation steps or completed qualification.

# Compatibility and qualification

Version 0.2.0 introduces the asynchronous job engine. It is distributed as an identified archive; no npm publication is claimed. Qualification concerns the executed profile below. The previous 0.1 receipts remain historical and do not qualify this engine.

## Executed environment

Linux, Node 24.14.1, npm 11.21.3, TypeScript 6.0.3, native Medusa/framework 2.23.0, PostgreSQL 16.15 and Redis-backed native Workflow Engine/Event Bus. Node 22.22+ is declared but was not separately executed by this campaign. The independent host resolves public dependencies and installs a real package archive; Manta Core and the commercial engine are physically absent. Backend and worker run separately. Rendering libraries and templates belong to that host, not to Documents.

| Scenario | Executed result |
| --- | --- |
| Generic contract, HTTP admission/guards, source types and build | 101 integrated tests passed; backend/Admin compilers and lint passed |
| Public archive types | Strict TypeScript application imports all four adapters; real PDFKit and ExcelJS types accepted; four invalid call-site witnesses refused |
| Native dependency graph and fresh database | `npm ls --all` clean without peer bypass; native migrations passed |
| Actual PDFKit, React PDF, CSV and XLSX | Generated, downloaded and parsed in the independent native host |
| PDFKit illustrated 10000 products | 1667 pages, 10000 product IDs, 10000 image instances and 10000 distinct decoded image hashes |
| XLSX illustrated 10000 products | 10001 rows, 10000 product IDs, 10000 distinct embedded images and 10000 image relationships matched to their product rows |
| Interrupted XLSX catalogue | Worker killed after progress, lease recovery and second attempt; complete file verified after restart |
| Native Redis restart | Persistent execution resumed after Redis AOF restart |
| Concurrent workers | Two worker processes respected one global active slot; observed queue wake-up idle time 103 ms, below the frozen 5-second bound |
| Lost response after ready commit | Canonical file retained; repeated request returned the same ready job and checksum |
| Cleanup racing a database commit | Two native PostgreSQL transactions demonstrated the row lock: no deletion before resolution; committed canonical file retained |
| Cancellation/retry/idempotence | Native HTTP and worker scenarios passed; retry and attempt cleanup are fenced |

The native Admin browser passed login, a visible request failure, refresh, progress, cancellation, retry, ready/download and legacy view. Delaying collection GET responses by 2500 ms did not prevent polling from advancing. An authentic populated 0.1 database was upgraded: legacy IDs, template version, File key, status, checksum and 200692-byte downloaded file were preserved. These receipts identify the installed archive separately. A bootstrap archive with pending documentation is not a release edition; check the distribution receipt for complete archive and documentation checks.

## Frozen deployment profile

One active generation globally, two worker processes for the concurrency test, worker V8 heap 768 MiB, isolated renderer heap 512 MiB, maximum artifact 512 MiB. Each worker process tree has a 1536 MiB RSS ceiling sampled every 100 ms. The application recipe terminates its process group on violation. An allocation witness actually triggered that limit; measurement can overshoot between samples. This is a deployment constraint, not an automatic memory sandbox supplied by the package. The engine default concurrency is two: configure one to reproduce this qualified profile.

The complete native run sampled a peak worker tree of 1159.1 MiB and no memory-cap violation. The whole service/process-tree measurement is larger and includes the API, PostgreSQL, Redis, validators and test tooling. Factory allocated 3072 MiB for the recipe; its host safety reservations were unchanged.

Two illustrated catalogues, including a real worker interruption and recovery, completed in 77.75 seconds. PDF output: 168002541 bytes. XLSX output: 164931158 bytes. This duration includes the interruption and recovery; it is not a renderer-only benchmark or an SLA.

The two POST admissions took 62.65 and 64.04 ms. During generation/recovery, 288 health requests had median 2.33 ms, p95 49.65 ms and maximum 91.63 ms. Measured working-directory disk growth was 667774976 bytes, with a 1078444032-byte peak footprint. Budget disk for temporary artifacts, retained final files and crash cleanup; these measurements do not impose quotas for an application.

Synthetic but distinct PNG thumbnails: 10000 images, 160×120 pixels each, 15120–17804 bytes, 163819181 bytes total. Data comes from an application-owned frozen, paginated source. All product IDs, image counts and image identities were checked, including XLSX row/image correspondence; PDF pages 1, 834 and 1667 were also inspected visually.

Do not extrapolate this profile to original high-resolution images, different fonts/layouts, multiple simultaneous catalogues, React PDF's full layout tree, or larger row counts. React PDF is qualified for the separately executed small-document and termination scenarios, not for the 10000-product benchmark. ExcelJS buffers its image-capable archive internally: paginated input does not make XLSX constant-memory.

## Access and provider boundaries

Public File storage works without S3 or signed URLs. Private storage is a separate explicit choice and requires an actually isolated File provider. Native licensed RBAC was unavailable in the standard host: merchant/customer authentication and guard tests passed, while an Enterprise RBAC installation is outside that native qualification. Without native RBAC, authenticated merchants share the global library; see [security](security.md).

External S3/cloud provider crash behavior, production SMTP, Windows, other Medusa versions and untrusted third-party template code are not qualified by these local synthetic recipes. File storage and the job database have no cross-system transaction; see the documented orphan-cleanup and timeout requirements in [operations](operations.md).
