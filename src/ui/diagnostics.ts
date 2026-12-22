import * as vscode from "vscode";

import type { DryReport, DuplicateCluster, DuplicateOccurrence } from "../core/types";

const maxRelatedLinks = 6;

function buildRelatedInfo(
  cluster: DuplicateCluster,
  target: DuplicateOccurrence,
): vscode.DiagnosticRelatedInformation[] {
  const related: vscode.DiagnosticRelatedInformation[] = [];

  for (const occurrence of cluster.occurrences) {
    if (occurrence === target) {
      continue;
    }

    related.push(
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(occurrence.uri, occurrence.range),
        `Related duplicate (${vscode.workspace.asRelativePath(occurrence.uri, false)}:${occurrence.startLine + 1})`,
      ),
    );

    if (related.length === maxRelatedLinks) {
      break;
    }
  }

  return related;
}

function createDiagnostic(
  cluster: DuplicateCluster,
  occurrence: DuplicateOccurrence,
): vscode.Diagnostic {
  const diagnostic = new vscode.Diagnostic(
    occurrence.range,
    `Duplicate ${cluster.kind} block detected (${cluster.occurrences.length} occurrences, ${cluster.lineSpan} lines).`,
    cluster.kind === "exact"
      ? vscode.DiagnosticSeverity.Warning
      : vscode.DiagnosticSeverity.Information,
  );
  diagnostic.source = "dry";
  diagnostic.code = cluster.id;
  diagnostic.relatedInformation = buildRelatedInfo(cluster, occurrence);
  return diagnostic;
}

export class DryDiagnosticsPublisher implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection("dry");
  private published = new Map<string, vscode.Uri>();

  update(report: DryReport): void {
    const uris = new Map<string, vscode.Uri>();
    const byFile = new Map<string, vscode.Diagnostic[]>();

    for (const cluster of report.clusters) {
      for (const occurrence of cluster.occurrences) {
        const key = occurrence.uri.toString();
        const diagnostics = byFile.get(key) ?? [];
        diagnostics.push(createDiagnostic(cluster, occurrence));
        byFile.set(key, diagnostics);
        uris.set(key, occurrence.uri);
      }
    }

    const entries: [vscode.Uri, vscode.Diagnostic[] | undefined][] = [];
    for (const [key, uri] of this.published) {
      if (!uris.has(key)) {
        entries.push([uri, undefined]);
      }
    }
    for (const [key, uri] of uris) {
      entries.push([uri, byFile.get(key)]);
    }

    this.collection.set(entries);
    this.published = uris;
  }

  dispose(): void {
    this.collection.dispose();
  }
}
