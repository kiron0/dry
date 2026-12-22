<div align="center">
  <img src="media/dry.png" alt="DRY Icon" width="140" />

  # DRY: Don't Repeat Yourself

  ### Duplicate Detection + Refactor Assistant for VS Code

  Catch repeated code while you write, then refactor it in one click.

  <p>
    <img src="https://img.shields.io/badge/VS%20Code-1.109.0%2B-0ea5e9?style=for-the-badge&logo=visualstudiocode&logoColor=white" />
    <img src="https://img.shields.io/badge/License-MIT-16a34a?style=for-the-badge" />
  </p>
</div>

---

## Overview

**DRY** stands for **Don't Repeat Yourself**. It is a VS Code extension that scans your workspace for duplicate or near-duplicate code blocks across JS/TS files.

It raises duplicates as native diagnostics in the editor and Problems panel, then offers Quick Fix actions to extract repetition into reusable code.

If copy-paste creeps in, DRY shows where it is and helps you clean it up fast.

---

## Features

- Duplicate block detection across `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, `.cts`
- Exact duplicate matching
- Normalized structure matching (ignores comments, literals, and identifier names)
- Import blocks, license headers, and `.d.ts` files are ignored
- Problems panel diagnostics with related duplicate links
- Status bar DRY indicator (click opens Quick Options)
- Quick Fix actions:
  - `DRY: Extract duplicate to function` for same-file exact duplicates
  - `DRY: Move duplicate to shared util` for cross-file exact duplicates
  - `DRY: Compare with another copy` for exact and renamed copies
  - `DRY: Ignore this block` and `DRY: Ignore this file`
- Sidebar `DRY Report` with:
  - Project DRY score
  - Every duplicate with its copies and actions
  - Duplication hotspots by file

---

## Commands

Open Command Palette and run:

- `DRY: Scan Workspace for Duplicates`
- `DRY: Extract Duplicate to Function`
- `DRY: Move Duplicate to Shared Util`
- `DRY: Compare Duplicates`
- `DRY: Ignore Duplicate Block`
- `DRY: Ignore File`
- `DRY: Open Settings UI`
- `DRY: Quick Options`
- `DRY: Reset Settings`

---

## Configuration

DRY settings are available in VS Code Settings:

- `dry.minLines` - Minimum number of code lines in a duplicate (3 to 20)
- `dry.maxLines` - Maximum number of code lines in one reported block (3 to 60). Longer duplicates are split
- `dry.enableNormalizedDetection` - Enable near-duplicate structural matching
- `dry.excludeGlob` - Files/folders excluded from scan
- `dry.scanTrigger` - When to scan: `onEdit`, `onSave`, or `manual`

### Ignore code on purpose

Some repetition is fine. Tell DRY to skip it:

```js
// dry-ignore-start
repeatedOnPurpose();
// dry-ignore-end
```

Put `// dry-ignore-file` in the first 20 lines to skip a whole file.

---

## Use Case

DRY is useful when you:

- Copy fetch/validation/error-handling logic across files
- Repeat similar JSX sections with small prop/text changes
- Duplicate utility logic in multiple modules
- Want abstraction opportunities surfaced before CI or review

---

Press `F5` in VS Code to run the extension in Extension Development Host.

---

## Notes

- The DRY score is the share of scanned lines that are not duplicated.
- DRY asks for a function name before it changes anything.
- Quick fixes work only on exact duplicates made of complete statements. Outer variables become parameters, typed `any` in TypeScript files.
- DRY refuses a quick fix, and says why, when the result could behave differently: `await`, `this`, partial returns, changed outer variables, or names used after the block.
- `Move Duplicate to Shared Util` writes to `src/utils/dry.ts`, or `dry.js` in JavaScript-only code.
- Renamed copies are reported for you to review. DRY never edits them.
- Everything runs on your machine. DRY sends no code or usage data anywhere.

---

## License

MIT License © Toufiq Hasan Kiron
