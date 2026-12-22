import * as vscode from "vscode";

import type { DuplicateScanner } from "../core/scanner";
import type { DuplicateCluster } from "../core/types";

function createAction(
  title: string,
  command: string,
  args: unknown[],
  diagnostic: vscode.Diagnostic,
): vscode.CodeAction {
  const action = new vscode.CodeAction(`DRY: ${title}`, vscode.CodeActionKind.QuickFix);
  action.command = { command, title, arguments: args };
  action.diagnostics = [diagnostic];
  return action;
}

export class DryCodeActionProvider implements vscode.CodeActionProvider {
  static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly scanner: DuplicateScanner) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const matches = this.findMatches(context.diagnostics);
    const exact = matches.find(({ cluster }) => cluster.kind === "exact");
    const primary = exact ?? matches[0];
    if (!primary) {
      return [];
    }

    const { diagnostic, cluster } = primary;
    const actions: vscode.CodeAction[] = [];

    if (exact && this.scanner.findClusterAt(document.uri, range, "exact")) {
      const documentKey = document.uri.toString();
      const sameFileCount = cluster.occurrences.filter(
        (occurrence) => occurrence.uri.toString() === documentKey,
      ).length;

      if (sameFileCount >= 2) {
        actions.push(
          createAction(
            "Extract duplicate to function",
            "dry.extractToFunction",
            [cluster.id, document.uri],
            diagnostic,
          ),
        );
      }

      actions.push(
        createAction("Move duplicate to shared util", "dry.moveToSharedUtil", [cluster.id], diagnostic),
      );
    }

    const anchor = [cluster.id, document.uri, diagnostic.range.start.line];
    actions.push(
      createAction("Compare with another copy", "dry.compareDuplicates", anchor, diagnostic),
      createAction("Ignore this block", "dry.ignoreBlock", anchor, diagnostic),
      createAction("Ignore this file", "dry.ignoreFile", [document.uri], diagnostic),
    );

    return actions;
  }

  private findMatches(
    diagnostics: readonly vscode.Diagnostic[],
  ): { diagnostic: vscode.Diagnostic; cluster: DuplicateCluster }[] {
    return diagnostics.flatMap((diagnostic) => {
      if (diagnostic.source !== "dry" || typeof diagnostic.code !== "string") {
        return [];
      }

      const cluster = this.scanner.getClusterById(diagnostic.code);
      return cluster ? [{ diagnostic, cluster }] : [];
    });
  }
}
