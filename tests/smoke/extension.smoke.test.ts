import { beforeEach, describe, expect, it, vi } from "vitest";

type Disposable = { dispose: () => void };

const noopDisposable = (): Disposable => ({ dispose: () => undefined });

const commandHandlers = new Map<string, (...args: unknown[]) => unknown>();
const registerCommand = vi.fn((id: string, handler: (...args: unknown[]) => unknown) => {
  commandHandlers.set(id, handler);
  return noopDisposable();
});
const showInformationMessage = vi.fn();
const statusBarItem = {
  text: "",
  tooltip: "",
  command: undefined as unknown,
  show: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn(),
};

const mockReport = {
  generatedAt: Date.now(),
  projectScore: 97,
  totalDuplicatedLines: 6,
  clusters: [],
  fileStats: [],
};

const scanWorkspace = vi.fn(async () => mockReport);
const updateReport = vi.fn();

vi.mock("vscode", () => ({
  window: {
    createTreeView: vi.fn(() => noopDisposable()),
    createStatusBarItem: vi.fn(() => statusBarItem),
    showInformationMessage,
    showWarningMessage: vi.fn(),
    showTextDocument: vi.fn(async () => ({
      selection: undefined,
      revealRange: vi.fn(),
    })),
    createOutputChannel: vi.fn(() => ({ ...noopDisposable(), info: vi.fn(), error: vi.fn(), show: vi.fn() })),
    activeTextEditor: undefined,
  },
  workspace: {
    registerTextDocumentContentProvider: vi.fn(() => noopDisposable()),
    openTextDocument: vi.fn(async () => ({ uri: { toString: () => "/tmp/file.ts" } })),
    asRelativePath: vi.fn((uri: { toString: () => string }) => uri.toString()),
    onDidChangeTextDocument: vi.fn(() => noopDisposable()),
    onDidOpenTextDocument: vi.fn(() => noopDisposable()),
    onDidSaveTextDocument: vi.fn(() => noopDisposable()),
    onDidDeleteFiles: vi.fn(() => noopDisposable()),
    onDidCreateFiles: vi.fn(() => noopDisposable()),
    onDidRenameFiles: vi.fn(() => noopDisposable()),
    onDidChangeConfiguration: vi.fn(() => noopDisposable()),
    onDidChangeWorkspaceFolders: vi.fn(() => noopDisposable()),
    createFileSystemWatcher: vi.fn(() => ({
      ...noopDisposable(),
      onDidCreate: vi.fn(() => noopDisposable()),
      onDidChange: vi.fn(() => noopDisposable()),
      onDidDelete: vi.fn(() => noopDisposable()),
    })),
  },
  Uri: class Uri {},
  commands: {
    registerCommand,
  },
  languages: {
    createDiagnosticCollection: vi.fn(() => ({
      clear: vi.fn(),
      set: vi.fn(),
      dispose: vi.fn(),
    })),
    registerCodeActionsProvider: vi.fn(() => noopDisposable()),
  },
  Selection: class Selection {
    constructor(
      public readonly start: unknown,
      public readonly end: unknown,
    ) {}
  },
  TextEditorRevealType: {
    InCenter: 0,
  },
  StatusBarAlignment: {
    Left: 1,
    Right: 2,
  },
}));

const getScanTrigger = vi.fn(() => "onEdit");

vi.mock("../../src/core/config", () => ({
  getScanTrigger,
  getDryConfig: () => ({
    minLines: 4,
    maxLines: 12,
    enableNormalizedDetection: true,
    excludeGlob: "",
  }),
}));

vi.mock("../../src/core/scanner", () => ({
  DuplicateScanner: class DuplicateScanner {
    constructor(_: unknown) {}
    scanWorkspace = scanWorkspace;
    getClusterById = vi.fn();
    findClusterAt = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock("../../src/features/refactor", () => ({
  DryRefactorService: class DryRefactorService {
    extractToFunction = vi.fn(async () => undefined);
    moveToSharedUtil = vi.fn(async () => undefined);
  },
}));

vi.mock("../../src/ui/report", () => ({
  DryReportProvider: class DryReportProvider {
    update = updateReport;
    dispose = vi.fn();
    getChildren = vi.fn(() => []);
    getTreeItem = vi.fn();
  },
}));

vi.mock("../../src/features/code-actions", () => ({
  DryCodeActionProvider: class DryCodeActionProvider {
    static providedCodeActionKinds = ["quickfix"];
    constructor(_: unknown) {}
  },
}));

describe("extension smoke", () => {
  beforeEach(() => {
    commandHandlers.clear();
    registerCommand.mockClear();
    showInformationMessage.mockClear();
    scanWorkspace.mockClear();
    updateReport.mockClear();
    statusBarItem.show.mockClear();
    statusBarItem.dispose.mockClear();
  });

  it("activates and registers key commands", async () => {
    const { activate } = await import("../../src/extension");
    const context = { subscriptions: [] as Disposable[] };

    activate(context as unknown as { subscriptions: Disposable[] });

    expect(context.subscriptions.length).toBeGreaterThan(0);
    expect(registerCommand).toHaveBeenCalledWith("dry.scanWorkspace", expect.any(Function));
    expect(registerCommand).toHaveBeenCalledWith("dry.extractToFunction", expect.any(Function));
    expect(registerCommand).toHaveBeenCalledWith("dry.moveToSharedUtil", expect.any(Function));
    expect(registerCommand).toHaveBeenCalledWith("dry.openSettingsUI", expect.any(Function));
    expect(registerCommand).toHaveBeenCalledWith("dry.quickOptions", expect.any(Function));
    expect(registerCommand).toHaveBeenCalledWith("dry.resetSettings", expect.any(Function));
    await vi.waitFor(() => {
      expect(scanWorkspace).toHaveBeenCalled();
      expect(updateReport).toHaveBeenCalledWith(mockReport);
      expect(statusBarItem.show).toHaveBeenCalled();
    });
  });

  it("executes the scan command and emits toast", async () => {
    const { activate } = await import("../../src/extension");
    const context = { subscriptions: [] as Disposable[] };
    activate(context as unknown as { subscriptions: Disposable[] });

    const scanCommand = commandHandlers.get("dry.scanWorkspace");
    expect(scanCommand).toBeDefined();

    await scanCommand?.();

    expect(showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining("DRY scan complete: score 97/100"),
    );
  });

  it("waits for a queued scan before resolving", async () => {
    let finishFirst: () => void = () => undefined;
    scanWorkspace.mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = () => resolve(mockReport))),
    );
    const { activate } = await import("../../src/extension");
    activate({ subscriptions: [] as Disposable[] } as never);

    const queued = commandHandlers.get("dry.scanWorkspace")?.() as Promise<void>;
    expect(scanWorkspace).toHaveBeenCalledTimes(1);

    finishFirst();
    await queued;
    expect(scanWorkspace).toHaveBeenCalledTimes(2);
    expect(showInformationMessage).toHaveBeenCalledTimes(1);
  });

  it("explains how to use a refactor command without a selection", async () => {
    const { activate } = await import("../../src/extension");
    const vscode = await import("vscode");
    activate({ subscriptions: [] as Disposable[] } as never);

    await commandHandlers.get("dry.extractToFunction")?.();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      "DRY: place the cursor inside an exact duplicate first.",
    );
  });

  it("does not scan on startup when scanning is manual", async () => {
    getScanTrigger.mockReturnValue("manual");
    const { activate } = await import("../../src/extension");
    activate({ subscriptions: [] as Disposable[] } as never);
    expect(scanWorkspace).not.toHaveBeenCalled();
    getScanTrigger.mockReturnValue("onEdit");
  });

  it("registers every contributed command", async () => {
    const { default: manifest } = await import("../../package.json");
    const { activate } = await import("../../src/extension");
    activate({ subscriptions: [] as Disposable[] } as never);
    for (const { command } of manifest.contributes.commands) {
      expect(commandHandlers.has(command) || command === "dry.openSettingsUI").toBe(true);
    }
  });

  it("scans again when an action refers to an outdated duplicate", async () => {
    const { activate } = await import("../../src/extension");
    const vscode = await import("vscode");
    activate({ subscriptions: [] as Disposable[] } as never);
    await vi.waitFor(() => expect(updateReport).toHaveBeenCalled());
    scanWorkspace.mockClear();

    await commandHandlers.get("dry.moveToSharedUtil")?.("exact:old");
    expect(scanWorkspace).toHaveBeenCalledTimes(1);
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith("DRY: This duplicate no longer exists.");
  });
});
