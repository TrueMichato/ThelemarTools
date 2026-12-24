# Campaign Hub runbooks

> **Status:** Current portable and Oracle operations runbooks
> **Last reviewed:** 2026-12-07
> **Owner:** Campaign Hub maintainers

Runbooks are executable operational procedures. Each final runbook must contain:

- purpose and severity;
- prerequisites/permissions;
- safety warnings and stop conditions;
- exact provider-portable checks;
- ordered actions;
- verification and user-impact checks;
- rollback/recovery;
- evidence to record;
- escalation/owner;
- last drill date.

## Current procedure

- [Current setup, backup, restore, retention, and rotation](../operations.md)
- [Member removal](member-removal.md)
- [Account deletion grace and purge](account-deletion.md)
- [Session/device compromise](session-compromise.md)
- [Oracle host operations, backups, monitoring, and restore drill](oracle-operations.md)
- [Deploy and promote](deploy-promote.md)
- [Application/database rollback](rollback.md)
- [Encrypted backup and restore drill](backup-restore.md) — starts with the [next (r15.2) restore-drill operator procedure](backup-restore.md#next-drill-r152-isolated-restore-drill--step-by-step-operator-procedure)
- [Database outage](database-outage.md)
- [Stuck/failed outbox](outbox-failure.md)
- [Secret rotation](secret-rotation.md)
- [Incident declaration and response](incident.md)
- [Database migration failure](migration-failure.md)
- [Private OAuth allowlist change](allowlist-change.md)
- [Authentication provider registry and rollback](auth-provider-registry.md)
- [Peer source-cost campaign rollout](peer-source-cost-rollout.md)
- [Campaign ownership recovery](campaign-ownership-recovery.md)
- [Private one-DM/two-player game day](private-game-day.md) — a focused V1-G2 retest on
  `hub-staging-2026-12-04-r19` (refreshed 2026-12-07, restructured 2026-12-24): newcomer quick start, read-only
  preflight, a ~2 h core run of physically open findings and never-tested capabilities (DM Counters, stash
  self-service, provider labels, multi-target healing), and an optional appendix of full regression scenarios

## Historical reference

- [Oracle Cloud Always Free Phase 6G provisioning record](oracle-provisioning.md) — retained for provenance;
  its Foundry coexistence instructions are superseded, and current host operations route through the runbooks
  above.

The Oracle units, manual jobs, external monitor, off-machine backup, isolated restore, and exact-release rollback
were drilled on 2026-09-12. Genuine scheduled maintenance/backup executions passed on 2026-09-13, completing
V1-G1. Private launch still requires the physical one-DM/two-player game day and explicit go/no-go.
As of 2026-12-07 the V1-G2 verdict from the r10 run (2026-09-28) remains NO-GO; the
[game-day runbook](private-game-day.md), restructured on 2026-12-24 into a focused retest, governs the rerun.
