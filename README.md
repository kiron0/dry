<div align="center">

<img src="media/dry.png" alt="" width="96" height="96">

# DRY

**Don't Repeat Yourself.**<br>
Find the JavaScript and TypeScript you wrote twice, and turn the copies into one function without leaving VS Code.

[Install](https://marketplace.visualstudio.com/items?itemName=thk.dry) · [Website](https://dry.js.org) · [Changelog](https://github.com/kiron0/dry/blob/main/CHANGELOG.md)

</div>

## Fix it where you see it

Repeated code is underlined as you work. Open the quick fix menu, name the function, and DRY replaces every copy. One undo brings a file back.

<img src="media/readme/quickfix.png" alt="Two functions with the same four lines are underlined, and the quick fix menu offers to extract, move, compare, or ignore them" width="800">

## Catch copies in disguise

Renamed variables do not hide a copy. DRY finds it, puts both versions side by side, and leaves the decision to you.

<img src="media/readme/compare.png" alt="listUsers and listTeams side by side, with only their names and text different" width="800">

## Safe by default

DRY reads your code before it changes it. If a fix could change what your code does, it stops and tells you why. That covers `await`, `this`, early returns, changed outer variables, and names used after the block.

## And the rest

| Feature | Details |
| --- | --- |
| **One shared function** | Move copies from several files into `src/utils/dry.ts`, with the imports added |
| **A score to follow** | See how much of your project is free of duplicates, and which files to start with |
| **Less noise** | Imports, license headers, and declaration files are never reported |
| **Repeat on purpose** | Tell DRY to skip a block or a whole file |
| **Fast** | Scans 1,026 files in about 0.3 seconds, then reads only what changed |

Works with `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, and `.cts`. Everything runs inside VS Code, and nothing leaves your computer.

## Quick start

```bash
code --install-extension thk.dry
```

Open a folder, and DRY scans it. You need VS Code 1.109 or higher.

## Commands

| Command | What it does |
| --- | --- |
| `DRY: Scan Workspace for Duplicates` | Scan now |
| `DRY: Extract Duplicate to Function` | Replace the copies in this file with one function |
| `DRY: Move Duplicate to Shared Util` | Replace copies in several files with one shared function |
| `DRY: Compare Duplicates` | Show two copies side by side |
| `DRY: Ignore Duplicate Block` | Stop reporting this block |
| `DRY: Ignore File` | Stop reporting this file |
| `DRY: Open Settings` | Change settings on one page |
| `DRY: Quick Options` | Open the menu behind the status bar item |
| `DRY: Reset Settings` | Go back to the defaults |

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `dry.minLines` | `4` | Fewest code lines in a duplicate, from 3 to 20 |
| `dry.maxLines` | `12` | Most code lines in one block, from 3 to 60. Longer duplicates are split |
| `dry.enableNormalizedDetection` | `true` | Find renamed copies too |
| `dry.scanTrigger` | `onEdit` | Scan `onEdit`, `onSave`, or `manual` |
| `dry.excludeGlob` | Dependencies, build output, coverage, and minified files | Files and folders to skip |

## Repeat on purpose

Some repetition is fine. Put comments around it, or use the quick fix menu:

```js
// dry-ignore-start
repeatedOnPurpose();
// dry-ignore-end
```

To skip a whole file, put `// dry-ignore-file` in its first 20 lines.

## Good to know

In TypeScript files, DRY types new parameters as `any`. Give them real types after a fix.

## Links

[Website](https://dry.js.org) · [Report a bug](https://github.com/kiron0/dry/issues) · [Contribute](https://github.com/kiron0/dry/blob/main/CONTRIBUTING.md) · [MIT license](LICENSE)
