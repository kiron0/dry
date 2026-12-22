# Changelog

All notable changes to this extension are listed here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.1.0] - 2026-12-22

### Added

- Compare two copies side by side, including renamed copies.
- Ignore a block or a whole file with `dry-ignore-start`, `dry-ignore-end`, and `dry-ignore-file` comments, or from the quick fix menu.
- Choose the function name before a quick fix changes your code.
- See every copy in the DRY Report, with a code preview and actions for comparing, refactoring, and ignoring.
- Choose when DRY scans with `dry.scanTrigger`: `onEdit`, `onSave`, or `manual`.
- Support for `.mjs`, `.cjs`, `.mts`, and `.cts` files.
- A DRY output channel with scan times and errors.

### Changed

- The DRY score is now the share of scanned lines that are not duplicated, so existing scores will change.
- Long duplicates are reported as a few blocks instead of one cluster per line.
- Coverage folders and minified files are excluded by default.
- Settings changes write only the settings that changed.

### Fixed

- Quick fixes keep code behavior: outer variables become parameters, return values are kept, and unsafe blocks are refused with a reason.
- Imports are no longer inserted in the middle of a statement.
- Import blocks, license headers, and declaration files are not reported.
- Files changed outside VS Code are picked up.
- An action used right after an edit scans again instead of failing.
- A file in overlapping workspace folders is no longer reported as a duplicate of itself.

### Performance

- Unchanged files are read once, and a scan with no changes does no detection work.
- Long scans no longer block the extension host.
