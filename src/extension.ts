import * as vscode from "vscode";

import { defaultDryConfig, getDryConfig, getScanTrigger, updateDryConfig } from "./core/config";
import { scannableGlob } from "./core/files";
import { DuplicateScanner } from "./core/scanner";
import type { DryReport, DuplicateCluster, DuplicateOccurrence } from "./core/types";
import { DryCodeActionProvider } from "./features/code-actions";
import { compareOccurrences, registerCompareProvider } from "./features/compare";
import { ignoreBlock, ignoreFile } from "./features/ignore";
import { DryRefactorService } from "./features/refactor";
import { DryDiagnosticsPublisher } from "./ui/diagnostics";
import { DryReportProvider, type ReportNode } from "./ui/report";
import { registerSettingsUiCommand } from "./ui/settings-webview";
import { DryStatusBarController } from "./ui/status-bar";

const scannableLanguages = new Set(["javascript", "javascriptreact", "typescript", "typescriptreact"]);
const ignoredPath = /\/(?:node_modules|\.git)\//;

function isScannableDocument(document: vscode.TextDocument): boolean {
  return document.uri.scheme === "file" && scannableLanguages.has(document.languageId);
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = new DryDiagnosticsPublisher();
  const scanner = new DuplicateScanner(() => getDryConfig());
  const reportProvider = new DryReportProvider();
  const statusBar = new DryStatusBarController();

  const log = vscode.window.createOutputChannel("DRY", { log: true });
  const refactor = new DryRefactorService((error) => log.error(error instanceof Error ? error : String(error)));

  const treeView = vscode.window.createTreeView("dry.reportView", {
    treeDataProvider: reportProvider,
    showCollapseAll: true,
  });

  let refreshTimer: NodeJS.Timeout | undefined;
  let activeScan: Promise<boolean> | undefined;
  let queuedScan: Promise<boolean> | undefined;
  let queuedToast = false;
  let lastReport: DryReport | undefined;

  const cancelScheduledScan = (): void => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
    }
  };

  const performScan = async (showToast: boolean): Promise<boolean> => {
    const startedAt = Date.now();
    statusBar.showScanning();

    try {
      const report = await scanner.scanWorkspace();

      if (report !== lastReport) {
        diagnostics.update(report);
        reportProvider.update(report);
        lastReport = report;
        log.info(`Scan finished in ${Date.now() - startedAt} ms, ${report.clusters.length} duplicates.`);
      }

      statusBar.update(report, getDryConfig());

      if (showToast) {
        vscode.window.showInformationMessage(
          `DRY scan complete: score ${report.projectScore}/100, ${report.clusters.length} clusters.`,
        );
      }

      return true;
    } catch (error) {
      log.error(error instanceof Error ? error : String(error));
      statusBar.showFailure();
      if (showToast) {
        const choice = await vscode.window.showErrorMessage("DRY scan failed.", "Show details");
        if (choice) {
          log.show();
        }
      }
      return false;
    }
  };

  const runScan = (showToast = false): Promise<boolean> => {
    cancelScheduledScan();

    if (!activeScan) {
      activeScan = performScan(showToast).finally(() => {
        activeScan = undefined;
      });
      return activeScan;
    }

    queuedToast ||= showToast;
    queuedScan ??= activeScan.then(() => {
      const toast = queuedToast;
      queuedScan = undefined;
      queuedToast = false;
      return runScan(toast);
    });
    return queuedScan;
  };

  const scheduleScan = (): void => {
    cancelScheduledScan();
    if (getScanTrigger() === "manual") {
      return;
    }

    refreshTimer = setTimeout(() => {
      void runScan();
    }, 900);
  };

  const commandScan = vscode.commands.registerCommand("dry.scanWorkspace", async () => {
    await runScan(true);
  });

  const commandOpenOccurrence = vscode.commands.registerCommand(
    "dry.openOccurrence",
    async (uri: vscode.Uri, range: vscode.Range) => {
      const document = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(document, { preview: false });
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    },
  );

  const findOccurrence = (
    cluster: DuplicateCluster,
    uri: vscode.Uri,
    line: number,
  ): DuplicateOccurrence | undefined =>
    cluster.occurrences.find(
      (occurrence) =>
        occurrence.uri.toString() === uri.toString() &&
        line >= occurrence.startLine &&
        line <= occurrence.endLine,
    );

  const resolveTarget = async (
    source: ReportNode | string | undefined,
    kind?: "exact",
    uri?: vscode.Uri,
    line?: number,
  ): Promise<{ cluster: DuplicateCluster; occurrence: DuplicateOccurrence } | undefined> => {
    if (typeof source === "string") {
      let cluster = scanner.getClusterById(source);
      if (!cluster) {
        await runScan();
        cluster = scanner.getClusterById(source);
      }

      if (!cluster) {
        vscode.window.showWarningMessage("DRY: This duplicate no longer exists.");
        return undefined;
      }

      const occurrence =
        (uri && line !== undefined && findOccurrence(cluster, uri, line)) || cluster.occurrences[0]!;
      return { cluster, occurrence };
    }

    if (source?.type === "cluster") {
      return { cluster: source.cluster, occurrence: source.cluster.occurrences[0]! };
    }

    if (source?.type === "occurrence") {
      return source;
    }

    const editor = vscode.window.activeTextEditor;
    const match = editor && scanner.findClusterAt(editor.document.uri, editor.selection, kind);
    if (!match) {
      vscode.window.showWarningMessage(
        `DRY: place the cursor inside ${kind === "exact" ? "an exact duplicate" : "a duplicate"} first.`,
      );
    }
    return match;
  };

  const findFileWithCopies = (cluster: DuplicateCluster): vscode.Uri | undefined => {
    const seen = new Set<string>();
    return cluster.occurrences.find(({ uri }) => {
      const key = uri.toString();
      return seen.has(key) || !seen.add(key);
    })?.uri;
  };

  const commandExtract = vscode.commands.registerCommand(
    "dry.extractToFunction",
    async (source?: ReportNode | string, anchorUri?: vscode.Uri) => {
      const target = await resolveTarget(source, "exact");
      if (!target) {
        return;
      }

      const uri =
        (anchorUri instanceof vscode.Uri ? anchorUri : undefined) ??
        (source ? findFileWithCopies(target.cluster) : undefined) ??
        target.occurrence.uri;
      await refactor.extractToFunction(target.cluster, uri);
      await runScan();
    },
  );

  const commandMove = vscode.commands.registerCommand(
    "dry.moveToSharedUtil",
    async (source?: ReportNode | string) => {
      const target = await resolveTarget(source, "exact");
      if (!target) {
        return;
      }

      await refactor.moveToSharedUtil(target.cluster);
      await runScan();
    },
  );

  const commandCompare = vscode.commands.registerCommand(
    "dry.compareDuplicates",
    async (source?: ReportNode | string, uri?: vscode.Uri, line?: number) => {
      const target = await resolveTarget(source, undefined, uri, line);
      if (target) {
        await compareOccurrences(target.cluster, target.occurrence);
      }
    },
  );

  const commandIgnoreBlock = vscode.commands.registerCommand(
    "dry.ignoreBlock",
    async (source?: ReportNode | string, uri?: vscode.Uri, line?: number) => {
      const target = await resolveTarget(source, undefined, uri, line);
      if (target) {
        await ignoreBlock(target.occurrence);
        await runScan();
      }
    },
  );

  const commandIgnoreFile = vscode.commands.registerCommand(
    "dry.ignoreFile",
    async (source?: ReportNode | vscode.Uri) => {
      const uri =
        source instanceof vscode.Uri
          ? source
          : source?.type === "file"
            ? source.stat.uri
            : source?.type === "occurrence"
              ? source.occurrence.uri
              : vscode.window.activeTextEditor?.document.uri;
      if (uri) {
        await ignoreFile(uri);
        await runScan();
      }
    },
  );

  const commandResetSettings = vscode.commands.registerCommand("dry.resetSettings", async () => {
    await updateDryConfig(defaultDryConfig);
    if (getScanTrigger() !== "onEdit") {
      await vscode.workspace.getConfiguration("dry").update("scanTrigger", "onEdit");
    }
    await runScan();
    vscode.window.showInformationMessage("DRY settings reset to defaults.");
  });

  const commandQuickOptions = vscode.commands.registerCommand("dry.quickOptions", async () => {
    const current = getDryConfig();
    const normalizedState = current.enableNormalizedDetection ? "On" : "Off";

    const choice = await vscode.window.showQuickPick(
      [
        { label: "Open Settings UI", value: "open-settings" },
        { label: "Scan Workspace Now", value: "scan-workspace" },
        {
          label: `Toggle Normalized Detection (${normalizedState})`,
          value: "toggle-normalized",
        },
        { label: "Reset Settings to Defaults", value: "reset-settings" },
      ],
      {
        title: "DRY Quick Options",
        placeHolder: "Choose an action",
      },
    );

    if (!choice) {
      return;
    }

    if (choice.value === "open-settings") {
      await vscode.commands.executeCommand("dry.openSettingsUI");
      return;
    }

    if (choice.value === "scan-workspace") {
      await runScan(true);
      return;
    }

    if (choice.value === "toggle-normalized") {
      const next = {
        ...current,
        enableNormalizedDetection: !current.enableNormalizedDetection,
      };
      await updateDryConfig(next);
      await runScan();
      vscode.window.showInformationMessage(
        `DRY normalized detection ${next.enableNormalizedDetection ? "enabled" : "disabled"}.`,
      );
      return;
    }

    if (choice.value === "reset-settings") {
      await vscode.commands.executeCommand("dry.resetSettings");
    }
  });

  const settingsUi = registerSettingsUiCommand(
    () => getDryConfig(),
    async (settings) => {
      await updateDryConfig(settings);
      await runScan();
    },
    async (settings) => {
      await updateDryConfig(settings);
      if (!(await runScan(true))) {
        throw new Error("Scan failed");
      }
    },
  );

  const codeActions = vscode.languages.registerCodeActionsProvider(
    [...scannableLanguages].map((language) => ({ language, scheme: "file" })),
    new DryCodeActionProvider(scanner),
    {
      providedCodeActionKinds: DryCodeActionProvider.providedCodeActionKinds,
    },
  );

  const fileWatcher = vscode.workspace.createFileSystemWatcher(scannableGlob);
  const onFileEvent = (uri: vscode.Uri): void => {
    if (!ignoredPath.test(uri.path)) {
      scheduleScan();
    }
  };

  const subscriptions: vscode.Disposable[] = [
    diagnostics,
    scanner,
    reportProvider,
    statusBar,
    treeView,
    commandScan,
    commandOpenOccurrence,
    commandExtract,
    commandMove,
    commandCompare,
    commandIgnoreBlock,
    commandIgnoreFile,
    registerCompareProvider(),
    log,
    commandResetSettings,
    commandQuickOptions,
    settingsUi,
    codeActions,
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (
        event.contentChanges.length > 0 &&
        isScannableDocument(event.document) &&
        getScanTrigger() === "onEdit"
      ) {
        scheduleScan();
      }
    }),
    vscode.workspace.onDidDeleteFiles(scheduleScan),
    vscode.workspace.onDidRenameFiles(scheduleScan),
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleScan),
    fileWatcher,
    fileWatcher.onDidCreate(onFileEvent),
    fileWatcher.onDidChange(onFileEvent),
    fileWatcher.onDidDelete(onFileEvent),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("dry")) {
        scheduleScan();
      }
    }),
    {
      dispose: cancelScheduledScan,
    },
  ];

  context.subscriptions.push(...subscriptions);

  if (getScanTrigger() !== "manual") {
    void runScan();
  }
}

export function deactivate(): void {}
