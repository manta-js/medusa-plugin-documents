> Source-only repository: `@mantajs/documents` is an unpublished future package name. This public open-source package has no npm release.

> Local unpublished candidate: `@mantajs/documents@0.2.1-sales.0`; Medusa/framework/Admin SDK 2.23.1, UI 4.3.1, React/React DOM 19.3.1 and React Router 7.18.5. The distribution receipt identifies the exact archives and executed qualification. Historical receipts do not qualify this candidate.

# Asynchronous document generation

Durable jobs, progress, cancellation/retry and authorized native File downloads. Documents is independent of Manta Core; applications own templates, datasets and rendering libraries. Redis-backed execution and File storage must be configured for the qualified deployment profile.


## Build from source

Use Node 24.14.1 or later and npm 11.21.3. From this repository root:

```sh
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm run build
```

The build creates ignored `.medusa/server` runtime files and migration snapshots. No generated output is tracked. Application installation below requires a separately prepared local archive; no registry install is available.

## Quickstart

Use an existing Medusa 2.23.1 application with PostgreSQL, native File storage and Redis. The qualification toolchain is Node 24.14.1/npm 11.21.3. Set DOCUMENTS_ARCHIVE to the compatible absolute archive path for Documents 0.2.1-sales.0 from the receipt, then run from the backend root:

```sh
npm install --strict-peer-deps "${DOCUMENTS_ARCHIVE:?Set DOCUMENTS_ARCHIVE}"
```

Merge these entries into the existing `medusa-config.ts` configuration; preserve its database, HTTP, authentication, File provider and other modules. Configure the same Documents providers/options on the server and workers. `REDIS_URL` must refer to the application's durable Redis service.

```ts
plugins: [{ resolve: "@mantajs/documents", options: {} }],
modules: [
  {
    resolve: "@mantajs/documents/modules/documents",
    key: "manta_documents",
    options: {
      providers: [], // Add your application's configured providers before submitting jobs.
      max_concurrency: 1,
      max_bytes: 512 * 1024 * 1024,
      private_storage_verified: false,
    },
  },
  {
    resolve: "@medusajs/medusa/event-bus-redis",
    key: "event_bus",
    options: { redisUrl: process.env.REDIS_URL },
  },
  {
    resolve: "@medusajs/medusa/workflow-engine-redis",
    key: "workflows",
    options: { redis: { redisUrl: process.env.REDIS_URL } },
  },
],
```

The empty provider list permits installation but generates no document. The application must supply its real providers, templates and optional rendering libraries using [provider setup](docs/extensions.md); no business provider or renderer is bundled. Native File storage must support streaming. For private jobs, verify that its objects are outside public/static roots and deny anonymous access, then set `private_storage_verified: true`; the flag alone does not make storage private. Follow [installation](docs/installation.md) and [security](docs/security.md) for that boundary.

```sh
npx medusa db:migrate
npx medusa build
npx medusa start
```

Use the application's process manager and `projectConfig.workerMode` for separate server/worker execution with shared PostgreSQL, Redis and File storage, as described in [operations](docs/operations.md). Then follow the [minimal generation recipe](docs/use-cases.md) with an application-owned provider. An in-memory broker does not qualify durable recovery.

Read [installation](docs/installation.md), [API](docs/api.md), [security](docs/security.md), [compatibility](docs/compatibility.md) and [release](docs/release.md). Historical illustrated-catalogue and restart proofs retain their original environment and archive identity; they do not automatically qualify this candidate. No public npm availability is claimed.

Start with the [offline reference](docs/index.md) for the documented integration and operating contracts.
