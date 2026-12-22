import * as path from "node:path";

import * as vscode from "vscode";

import { createEmptyReport } from "../core/scanner";
import type {
  DryReport,
  DuplicateCluster,
  DuplicateOccurrence,
  FileDuplicationStat,
} from "../core/types";

const pageSize = 50;
const previewLength = 60;

export type ReportNode =
  | { type: "score"; label: string; description: string }
  | { type: "section"; label: string; key: "clusters" | "files" }
  | { type: "cluster"; cluster: DuplicateCluster }
  | { type: "occurrence"; cluster: DuplicateCluster; occurrence: DuplicateOccurrence }
  | { type: "file"; stat: FileDuplicationStat }
  | { type: "more"; count: number };

function previewOf(cluster: DuplicateCluster): string {
  const line =
    cluster.occurrences[0]?.text
      .split("\n")
      .map((text) => text.trim())
      .find((text) => /\w/.test(text)) ?? "Duplicate block";
  return line.length > previewLength ? `${line.slice(0, previewLength - 1)}…` : line;
}

function limit<T>(items: T[], toNode: (item: T) => ReportNode): ReportNode[] {
  const nodes = items.slice(0, pageSize).map(toNode);
  if (items.length > pageSize) {
    nodes.push({ type: "more", count: items.length - pageSize });
  }
  return nodes;
}

export class DryReportProvider implements vscode.TreeDataProvider<ReportNode> {
  private report: DryReport = createEmptyReport();

  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<ReportNode | undefined | void>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  update(report: DryReport): void {
    this.report = report;
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: ReportNode): vscode.TreeItem {
    switch (element.type) {
      case "score":
        return this.createScoreItem(element.label, element.description);
      case "section": {
        const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `section:${element.key}`;
        item.iconPath = new vscode.ThemeIcon(element.key === "clusters" ? "layers" : "file-directory");
        return item;
      }
      case "cluster":
        return this.createClusterItem(element.cluster);
      case "occurrence":
        return this.createOccurrenceItem(element.cluster, element.occurrence);
      case "file":
        return this.createFileItem(element.stat);
      case "more":
        return new vscode.TreeItem(`${element.count} more not shown`, vscode.TreeItemCollapsibleState.None);
    }
  }

  getChildren(element?: ReportNode): ReportNode[] {
    if (!element) {
      return this.getRootNodes();
    }

    if (element.type === "section") {
      return element.key === "clusters"
        ? limit(this.report.clusters, (cluster) => ({ type: "cluster", cluster }))
        : limit(this.report.fileStats, (stat) => ({ type: "file", stat }));
    }

    if (element.type === "cluster") {
      const { cluster } = element;
      return limit(cluster.occurrences, (occurrence) => ({ type: "occurrence", cluster, occurrence }));
    }

    return [];
  }

  dispose(): void {
    this.onDidChangeTreeDataEmitter.dispose();
  }

  private getRootNodes(): ReportNode[] {
    if (this.report.generatedAt === 0) {
      return [];
    }

    const score: ReportNode = {
      type: "score",
      label: `DRY score: ${this.report.projectScore}/100`,
      description:
        this.report.clusters.length === 0
          ? "No duplicates found"
          : `${this.report.totalDuplicatedLines} duplicated lines`,
    };

    if (this.report.clusters.length === 0) {
      return [score];
    }

    return [
      score,
      { type: "section", label: `Duplicates (${this.report.clusters.length})`, key: "clusters" },
      { type: "section", label: `Files (${this.report.fileStats.length})`, key: "files" },
    ];
  }

  private createScoreItem(label: string, description: string): vscode.TreeItem {
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.description = description;
    item.iconPath = new vscode.ThemeIcon("graph");
    return item;
  }

  private createClusterItem(cluster: DuplicateCluster): vscode.TreeItem {
    const item = new vscode.TreeItem(previewOf(cluster), vscode.TreeItemCollapsibleState.Collapsed);
    item.id = `cluster:${cluster.id}`;
    item.description = `${cluster.occurrences.length} copies, ${cluster.lineSpan} lines`;
    item.tooltip = cluster.kind === "exact" ? "Exact duplicate" : "Renamed copy";
    item.iconPath = new vscode.ThemeIcon(cluster.kind === "exact" ? "warning" : "info");
    item.contextValue = `cluster-${cluster.kind}`;
    return item;
  }

  private createOccurrenceItem(
    cluster: DuplicateCluster,
    occurrence: DuplicateOccurrence,
  ): vscode.TreeItem {
    const relativePath = vscode.workspace.asRelativePath(occurrence.uri, false);
    const item = new vscode.TreeItem(
      `${path.posix.basename(occurrence.uri.path)}:${occurrence.startLine + 1}`,
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `occurrence:${cluster.id}:${occurrence.uri.toString()}:${occurrence.startLine}`;
    item.description = path.posix.dirname(relativePath);
    item.tooltip = `${relativePath}:${occurrence.startLine + 1}`;
    item.contextValue = "occurrence";
    item.command = {
      title: "Open occurrence",
      command: "dry.openOccurrence",
      arguments: [occurrence.uri, occurrence.range],
    };
    return item;
  }

  private createFileItem(stat: FileDuplicationStat): vscode.TreeItem {
    const item = new vscode.TreeItem(stat.uri, vscode.TreeItemCollapsibleState.None);
    item.label = vscode.workspace.asRelativePath(stat.uri, false);
    item.id = `file:${stat.uri.toString()}`;
    item.description = `${stat.duplicatedLines} lines`;
    item.contextValue = "file";
    item.command = {
      title: "Open file",
      command: "vscode.open",
      arguments: [stat.uri],
    };
    return item;
  }
}
