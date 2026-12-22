import * as path from "node:path";

import * as vscode from "vscode";

import { dedentBlock } from "../core/normalize";
import type { DuplicateCluster, DuplicateOccurrence } from "../core/types";

const compareScheme = "dry-compare";

type BlockReference = { uri: string; startLine: number; endLine: number };

function toBlockUri(occurrence: DuplicateOccurrence): vscode.Uri {
  const reference: BlockReference = {
    uri: occurrence.uri.toString(),
    startLine: occurrence.startLine,
    endLine: occurrence.endLine,
  };

  return vscode.Uri.from({
    scheme: compareScheme,
    path: `/${occurrence.startLine + 1}-${occurrence.endLine + 1}/${path.posix.basename(occurrence.uri.path)}`,
    query: JSON.stringify(reference),
  });
}

function describe(occurrence: DuplicateOccurrence): string {
  return `${vscode.workspace.asRelativePath(occurrence.uri, false)}:${occurrence.startLine + 1}`;
}

async function pickOther(
  cluster: DuplicateCluster,
  anchor: DuplicateOccurrence,
): Promise<DuplicateOccurrence | undefined> {
  const others = cluster.occurrences.filter((occurrence) => occurrence !== anchor);
  if (others.length <= 1) {
    return others[0];
  }

  const choice = await vscode.window.showQuickPick(
    others.map((occurrence) => ({ label: describe(occurrence), occurrence })),
    { title: `Compare with ${describe(anchor)}`, placeHolder: "Choose another copy" },
  );
  return choice?.occurrence;
}

export function registerCompareProvider(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(compareScheme, {
    provideTextDocumentContent: async (uri) => {
      const reference = JSON.parse(uri.query) as BlockReference;
      const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(reference.uri, true));
      const lines = document.getText().split(/\r?\n/);
      return `${dedentBlock(lines.slice(reference.startLine, reference.endLine + 1).join("\n"))}\n`;
    },
  });
}

export async function compareOccurrences(
  cluster: DuplicateCluster,
  anchor: DuplicateOccurrence,
): Promise<void> {
  const other = await pickOther(cluster, anchor);
  if (!other) {
    return;
  }

  await vscode.commands.executeCommand(
    "vscode.diff",
    toBlockUri(anchor),
    toBlockUri(other),
    `DRY: ${describe(anchor)} and ${describe(other)}`,
    { preview: true },
  );
}
