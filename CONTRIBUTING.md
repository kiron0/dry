# Contributing

Thank you for helping with DRY. Bug reports, ideas, and pull requests are welcome.

## Set up

You need [Node.js](https://nodejs.org) 22 and [VS Code](https://code.visualstudio.com) 1.109 or higher.

```bash
git clone https://github.com/kiron0/dry.git
cd dry
npm ci
npm run watch
```

Press `F5` in VS Code to try your changes in a second window.

## Where things are

| Folder | Purpose |
| --- | --- |
| `src/core` | Reads files and finds duplicates |
| `src/features` | Quick fixes, comparing, and ignoring |
| `src/ui` | Problems, the sidebar, the status bar, and the settings page |
| `tests` | Unit, integration, and activation tests |

`src/features/block-analysis.ts` decides whether a quick fix is safe. If you change it, add a test for the code it should refuse.

## Before you open a pull request

```bash
npm run lint
npm test
```

## Report a bug

[Open an issue](https://github.com/kiron0/dry/issues) with your VS Code version, the DRY version, and the smallest code that shows the problem.

## Releasing

1. Change the version in `package.json`, and add a dated entry such as `## [1.2.3] - 2027-01-31` to `CHANGELOG.md`.
2. Merge to `main`. When the tests pass, the Release workflow builds the package, then creates the tag and the GitHub release.
3. Publish the attached `.vsix` file with `npx @vscode/vsce publish --packagePath <file>`.
