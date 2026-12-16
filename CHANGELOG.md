# Changelog

## Unreleased
- Replace native vmagent multi-select with a searchable checkbox dropdown, selection count, selected labels, and bulk selection of matching jobs.
- Update browser regression tests for search, multi-selection, keyboard dismissal and export consistency.


## 4.3.1
- Distinguish failed instances by (job, instance), retain per-target rows, support multi-job filtering and cross-page selection.
- Filtered and selected TXT/JSON/CSV exports follow the current display scope across all pages; keep separate full JSON export.
- Add mock vmagent API and browser selection/export regression tests.


## 4.3.0
- Add a read-only vmagent failed-target diagnostics page using `/api/v1/targets`.
- Extract `labels.instance` from active targets with `health=down` or a nonempty `lastError`; retain per-target details and deduplicate the instance list.
- Search and filter by job, paginate details, copy/export all filtered instances as TXT, and download complete failed-target JSON.
- Show persistent query errors, missing-instance counts and unknown health counts; clear stale results on URL edits, refresh and logout.
- Validate HTTP(S) endpoints, disallow redirects and embedded credentials, cap response size and timeout; no TenSunS credentials forwarded.
- Add Rust unit tests for endpoint normalization, target filtering, deduplication and invalid responses.
- Limitations: one unauthenticated vmagent endpoint per query, no persisted endpoint or background monitoring.


## 4.2.2
- Case-insensitive ID conflict checks, selfnode dual-source write guard and read-only diagnostics.
- Improved instance, export, diff and report filters; local snapshot deletion with confirmation.

## 4.2.1
- Editable Web login URL and username without startup flags; persist only authenticated new profiles without rebinding existing history.
- Separate single-instance, batch import and sync modes; reset preview, confirmation and result on navigation.
- Add API and Chromium regression tests.

## 4.2.0
- Persistent full or scoped snapshots, JSON download and history.
- Field-level diff across snapshot/current catalog or two snapshots, including cross-service ID conflicts.
- Add-only cross-environment sync from saved snapshots, explicit preview, confirmation and report provenance.
- CLI diff and additional mock tests.

## 4.1.0
- Multiple connection profiles, no stored passwords.
- XLSX import/export and template in Web; five formats in CLI.
- Per-profile persistent reports, task status and live progress.

## 4.0.0
- Embedded local Web console with CLI shared core.
