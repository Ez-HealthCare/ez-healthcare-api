# PostgreSQL integration tests

Run from the API repository with Docker Desktop running:

```sh
npm run test:integration
```

This builds the current API source, starts an isolated PostgreSQL 17 database,
runs all migrations and seed data, then runs the Jest integration suite.
The test image retains development dependencies, including Jest and ts-jest.
No host PostgreSQL port, application database or local .env is used by the containers.
The database uses tmpfs; --force-recreate gives each run a fresh database.
The command returns the integration-tests service exit code.

Remove the stopped test containers and their network after reviewing output:

```sh
docker compose -f compose.integration.yml down
```

The suite currently checks concurrent ticket issuance, idempotency, intake rollback,
intake/examination races, expiry, quotas, counter isolation, access boundaries,
and a down/up round trip of the CALLED enum and current-ticket index migrations.
The audit rollback test deliberately causes a database error and expects HTTP 500;
that error log is expected when the test passes.

These are real API/PostgreSQL integration checks. They do not yet replace browser
UAT or cover the complete diagnostic, specialty-transfer and emergency workflows.

The aftercare checks also cover transactional conclusion/prescription/notification,
repeated conclusion, rollback after an audit failure, owner-scoped patient history
and prescription details, and diagnostic result ownership and terminal-state safety.
This remains partial diagnostic coverage; it does not certify the entire lab workflow.

## Pilot mapping migration and ETA evaluation

The targeted migration harness is `test/pilot-mapping.integration.mjs`. It connects only to an explicit localhost Docker port and database `pilot_mapping_qa`; it refuses an initialized database. It never reads the application's DATABASE_URL. Create a fresh PostgreSQL 17 container with that database and user `pilot_qa`, temporary password `pilot_qa_only`, tmpfs storage and a localhost-only port, then:

```powershell
$env:PILOT_QA_PORT = '<the temporary Docker host port>'
node --loader ./esm-loader.mjs test/pilot-mapping.integration.mjs
```

Eight checks cover persisted routing, legacy identifiers, replay, audit preservation, protected rollback, Admin customizations, missing rooms and the empty-schema-before-seed path. Remove only the temporary container created for this test after reviewing results.

For the deterministic, database-free evaluation:

```powershell
npm run build
node --loader ./esm-loader.mjs tools/evaluate-pilot.mjs
node --test test/eta-observation.test.mjs
```

The complete snapshot JSON is local research output; summary, golden cases and report are selectively versioned in docs/testing/results/pilot-mapping-eta-v1. The evaluation report describes assumptions, missing forecasts and the difference between simulated snapshots and real completed visits. Do not run seed/reset on Neon to install pilot data; the authorized migration rollout already applied the versioned mapping on 2026-12-03.
