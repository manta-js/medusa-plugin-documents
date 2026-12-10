# Compatibility and integration boundaries

The 0.6.1 interfaces target this native Medusa profile:

## Reference profile

| Component | Reference version |
| --- | --- |
| Medusa, framework, Admin SDK and icons | `2.23.0` |
| Medusa UI | `4.3.0` |
| React and React DOM | `19.3.1` |
| React Router | `7.18.5` |
| Node.js used for validation | `24.14.1` |
| Declared Node.js minimum | `22.22.0` |
| npm used for validation | `11.21.3` |
| TypeScript | `6.0.3` |

One package exposes the React PDF, pdfme JSON/JSX, pdfmake and ExcelJS factories. Business templates select their engine and retain its native layout type. The template-first server API coexists with the existing provider admission contract. Public entry points and compatibility adapters are listed in [extensions](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/).

Use the declared peer versions when installing into a Medusa application. Do not bypass conflicts with `--force` or `--legacy-peer-deps`. Other Medusa/UI patch releases, operating systems and storage adapters require application verification rather than an assumed compatibility claim.

## What the interfaces cover

The automated scenarios cover admission/idempotency, job states, progress, cancellation/retry, workflow continuations, request bounds, native authentication guards, File URL behavior, previews and real provider output. Native application checks exercise the configured server/worker and File integration. These checks do not establish a production throughput guarantee or a maximum safe catalogue size for every layout.

Choose application limits using representative images, fonts, row counts, source queries and concurrent work. Validate memory, temporary storage, execution time, cancellation and recovery in that deployment. XLSX image support does not make workbook generation constant-memory. A custom provider can introduce its own resource and dependency requirements.

## File and access compatibility

Use a native File provider supporting the upload/download stream methods required by generation and download. A usable private URL additionally depends on what that provider returns from `retrieveFile`; its signing duration belongs to the provider configuration. Public URL support depends on its upload result/configuration.

Private storage, encryption, key management and object lifecycle are separate native storage responsibilities. S3-compatible development checks do not establish production AWS account policy, encryption configuration or crash behavior. No particular cloud provider is required by the generic plugin.

Native optional RBAC guards are distinct from an installed, licensed application role setup. Without native RBAC, authenticated merchants share the global Admin library. Configure and verify real application roles and source-specific customer access separately.

The validated operational setup uses Linux processes with native PostgreSQL, durable Redis adapters and shared File storage. The package does not promise Windows ACL behavior, unattended delivery services, an outgoing webhook system or business-specific integration.
