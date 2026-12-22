import * as vscode from "vscode";

import type { DuplicateScanner } from "../core/scanner";
import type { DuplicateCluster } from "../core/types";

export class DryCodeActionProvider implements vscode.CodeActionProvider {
  static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly scanner: DuplicateScanner) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const match = this.findExactDiagnostic(context.diagnostics);
    if (!match || !this.scanner.findClusterAt(document.uri, range, "exact")) {
      return [];
    }

    const { diagnostic: dryDiagnostic, cluster } = match;
    const clusterId = cluster.id;
    const actions: vscode.CodeAction[] = [];
    const documentKey = document.uri.toString();
    const sameFileCount = cluster.occurrences.filter(
      (occurrence) => occurrence.uri.toString() === documentKey,
    ).length;

    if (sameFileCount >= 2) {
      const extractAction = new vscode.CodeAction(
        "DRY: Extract duplicate to function",
        vscode.CodeActionKind.QuickFix,
      );
      extractAction.command = {
        command: "dry.extractToFunction",
        title: "Extract duplicate to function",
        arguments: [clusterId, document.uri],
      };
      extractAction.diagnostics = [dryDiagnostic];
      actions.push(extractAction);
    }

    const moveAction = new vscode.CodeAction(
      "DRY: Move duplicate to shared util",
      vscode.CodeActionKind.QuickFix,
    );
    moveAction.command = {
      command: "dry.moveToSharedUtil",
      title: "Move duplicate to shared util",
      arguments: [clusterId],
    };
    moveAction.diagnostics = [dryDiagnostic];
    actions.push(moveAction);

    return actions;
  }

  private findExactDiagnostic(
    diagnostics: readonly vscode.Diagnostic[],
  ): { diagnostic: vscode.Diagnostic; cluster: DuplicateCluster } | undefined {
    for (const diagnostic of diagnostics) {
      if (diagnostic.source !== "dry" || typeof diagnostic.code !== "string") {
        continue;
      }

      const cluster = this.scanner.getClusterById(diagnostic.code);
      if (cluster?.kind === "exact") {
        return { diagnostic, cluster };
      }
    }

    return undefined;
  }
}
