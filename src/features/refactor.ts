import * as path from "node:path";

import * as vscode from "vscode";

import { hasExplicitModuleExtension, isTypeScriptPath } from "../core/files";
import { dedentBlock, indentBlock, reservedWords, simpleHash } from "../core/normalize";
import type { DuplicateCluster, DuplicateOccurrence } from "../core/types";
import { createSourceAnalyzer, type BlockPlan, type SourceAnalyzer } from "./block-analysis";

type FileTarget = {
  document: vscode.TextDocument;
  occurrences: DuplicateOccurrence[];
  analyzer: SourceAnalyzer;
};

type RefactorTarget = {
  files: FileTarget[];
  plan: BlockPlan;
  body: string;
};

class RefactorRefusal extends Error {}

const identifierPattern = /^[A-Za-z_$][\w$]*$/;
const exportedFunctionPattern = /export function ([\w$]+)\(/g;

function compareByReverseRange(a: DuplicateOccurrence, b: DuplicateOccurrence): number {
  return b.startLine - a.startLine || b.endLine - a.endLine;
}

function computeIndent(document: vscode.TextDocument, line: number): string {
  return document.lineAt(line).text.match(/^\s*/)?.[0] ?? "";
}

function pickFunctionName(text: string, baseName: string): string {
  let name = baseName;

  for (let index = 1; new RegExp(`\\b${name}\\b`).test(text); index += 1) {
    name = `${baseName}${index}`;
  }

  return name;
}

function occurrenceMatchesDocument(
  document: vscode.TextDocument,
  occurrence: DuplicateOccurrence,
): boolean {
  const lines = document.getText().split(/\r?\n/);
  return lines.slice(occurrence.startLine, occurrence.endLine + 1).join("\n") === occurrence.text;
}

function toBody(occurrence: DuplicateOccurrence): string {
  return dedentBlock(occurrence.text)
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n");
}

function withoutBlankLines(body: string): string {
  return body.replace(/\n{2,}/g, "\n");
}

function hasSamePlan(a: BlockPlan, b: BlockPlan): boolean {
  return a.returnsValue === b.returnsValue && a.parameters.join() === b.parameters.join();
}

function groupByFile(occurrences: DuplicateOccurrence[]): DuplicateOccurrence[][] {
  const groups = new Map<string, DuplicateOccurrence[]>();

  for (const occurrence of occurrences) {
    const key = occurrence.uri.toString();
    const group = groups.get(key);
    if (group) {
      group.push(occurrence);
    } else {
      groups.set(key, [occurrence]);
    }
  }

  return [...groups.values()].map((group) => group.sort(compareByReverseRange));
}

function narrowToStatements(
  document: vscode.TextDocument,
  analyzer: SourceAnalyzer,
  occurrence: DuplicateOccurrence,
): DuplicateOccurrence {
  const match = analyzer.narrow(
    document.offsetAt(occurrence.range.start),
    document.offsetAt(occurrence.range.end),
  );
  if (!match) {
    throw new RefactorRefusal("it contains no complete statements");
  }

  const startLine = document.positionAt(match.start).line;
  const endLine = document.positionAt(match.end).line;
  if (endLine === startLine) {
    throw new RefactorRefusal("only one line of it is a complete statement");
  }

  const lines = occurrence.text
    .split("\n")
    .slice(startLine - occurrence.startLine, endLine - occurrence.startLine + 1);

  return {
    uri: occurrence.uri,
    range: new vscode.Range(startLine, 0, endLine, lines[lines.length - 1]!.length),
    startLine,
    endLine,
    text: lines.join("\n"),
  };
}

function analyzeFile(file: FileTarget): BlockPlan[] {
  return file.occurrences.map((occurrence) => {
    const result = file.analyzer.analyze(
      file.document.offsetAt(occurrence.range.start),
      file.document.offsetAt(occurrence.range.end),
    );
    if (!result.ok) {
      throw new RefactorRefusal(result.reason);
    }
    return result.plan;
  });
}

async function prepareTarget(occurrences: DuplicateOccurrence[]): Promise<RefactorTarget> {
  const typescript = await import("typescript");
  const files: FileTarget[] = [];

  for (const group of groupByFile(occurrences)) {
    const document = await vscode.workspace.openTextDocument(group[0]!.uri);

    if (!group.every((occurrence) => occurrenceMatchesDocument(document, occurrence))) {
      throw new RefactorRefusal("the source changed since the last scan. Run a scan and try again");
    }

    const analyzer = createSourceAnalyzer(
      typescript.default ?? typescript,
      document.uri.path,
      document.getText(),
    );

    if (analyzer.hasSyntaxErrors) {
      throw new RefactorRefusal(
        `${vscode.workspace.asRelativePath(document.uri, false)} has syntax errors`,
      );
    }

    files.push({
      document,
      analyzer,
      occurrences: group.map((occurrence) => narrowToStatements(document, analyzer, occurrence)),
    });
  }

  const bodies = files.flatMap((file) => file.occurrences.map(toBody));
  const body = bodies[0]!;
  const comparable = withoutBlankLines(body);
  if (bodies.some((other) => withoutBlankLines(other) !== comparable)) {
    throw new RefactorRefusal("the duplicates do not share the same complete statements");
  }

  const plans = files.flatMap(analyzeFile);
  const first = plans[0]!;
  if (plans.some((plan) => !hasSamePlan(first, plan))) {
    throw new RefactorRefusal("the duplicates depend on different surrounding variables");
  }

  return {
    files,
    body,
    plan: {
      ...first,
      usesModuleNames: [...new Set(plans.flatMap((plan) => plan.usesModuleNames))],
    },
  };
}

function renderFunction(
  name: string,
  { plan, body }: RefactorTarget,
  isTypeScript: boolean,
): string {
  const parameters = plan.parameters.map((parameter) =>
    isTypeScript ? `${parameter}: any` : parameter,
  );
  return `function ${name}(${parameters.join(", ")}) {\n${indentBlock(body, "  ")}\n}\n`;
}

function renderCall(name: string, plan: BlockPlan): string {
  const call = `${name}(${plan.parameters.join(", ")});`;
  return plan.returnsValue ? `return ${call}` : call;
}

function replaceOccurrences(edit: vscode.WorkspaceEdit, file: FileTarget, call: string): void {
  for (const occurrence of file.occurrences) {
    const indent = computeIndent(file.document, occurrence.startLine);
    edit.replace(file.document.uri, occurrence.range, `${indent}${call}`);
  }
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function resolveUtilUri(folder: vscode.WorkspaceFolder, extension: string): Promise<vscode.Uri> {
  const srcUri = vscode.Uri.joinPath(folder.uri, "src");
  const parent = (await exists(srcUri)) ? srcUri : folder.uri;
  return vscode.Uri.joinPath(parent, "utils", `dry${extension}`);
}

function toImportPath(from: vscode.Uri, to: vscode.Uri): string {
  const relative = path.posix
    .relative(path.posix.dirname(from.path), to.path)
    .replace(/\.tsx?$/i, "");
  return relative.startsWith(".") ? relative : `./${relative}`;
}

function getSharedFolder(cluster: DuplicateCluster): vscode.WorkspaceFolder {
  const folders = cluster.occurrences.map((occurrence) =>
    vscode.workspace.getWorkspaceFolder(occurrence.uri),
  );
  const first = folders[0];

  if (!first || folders.some((folder) => folder?.uri.toString() !== first.uri.toString())) {
    throw new RefactorRefusal("all duplicates must be in one workspace folder");
  }

  return first;
}

function assertMovable({ files, plan }: RefactorTarget): void {
  if (plan.usesModuleNames.length > 0) {
    throw new RefactorRefusal(
      `it uses ${plan.usesModuleNames.join(", ")} from its own file, which a shared file cannot see`,
    );
  }

  const explicit = files.find((file) => hasExplicitModuleExtension(file.document.uri.path));
  if (explicit) {
    throw new RefactorRefusal(
      `${vscode.workspace.asRelativePath(explicit.document.uri, false)} has its own module type`,
    );
  }

  if (plan.usesJsx) {
    throw new RefactorRefusal("it contains JSX");
  }

  if (plan.usesImportMeta) {
    throw new RefactorRefusal("it uses import.meta");
  }

  const script = files.find((file) => !file.analyzer.isModule);
  if (script) {
    throw new RefactorRefusal(
      `${vscode.workspace.asRelativePath(script.document.uri, false)} is not an ES module`,
    );
  }
}

async function askFunctionName(suggestion: string, texts: string[]): Promise<string | undefined> {
  return vscode.window.showInputBox({
    title: "Name the shared function",
    prompt: "Say what the repeated code does",
    value: suggestion,
    validateInput: (value) => {
      if (!identifierPattern.test(value) || reservedWords.has(value)) {
        return "Use a valid function name";
      }

      const isTaken = texts.some((text) =>
        new RegExp(`(?<![\\w$])${value.replace(/\$/g, "\\$")}(?![\\w$])`).test(text),
      );
      return isTaken ? `${value} is already used in one of these files` : undefined;
    },
  });
}

function findExistingFunction(
  utilText: string,
  target: RefactorTarget,
  isTypeScript: boolean,
): string | undefined {
  const text = utilText.replace(/\r\n/g, "\n");

  for (const match of text.matchAll(exportedFunctionPattern)) {
    const name = match[1]!;
    if (text.includes(`export ${renderFunction(name, target, isTypeScript)}`)) {
      return name;
    }
  }

  return undefined;
}

async function runRefactor(
  action: () => Promise<string | undefined>,
  reportError: (error: unknown) => void,
): Promise<void> {
  try {
    const message = await action();
    if (message) {
      vscode.window.showInformationMessage(message);
    }
  } catch (error) {
    if (error instanceof RefactorRefusal) {
      vscode.window.showWarningMessage(`DRY: Cannot refactor this block: ${error.message}.`);
      return;
    }

    reportError(error);
    vscode.window.showErrorMessage("DRY: The refactor failed. No files were changed.");
  }
}

function assertExact(cluster: DuplicateCluster): void {
  if (cluster.kind !== "exact") {
    throw new RefactorRefusal("only exact duplicates can be refactored automatically");
  }
}

export class DryRefactorService {
  constructor(private readonly reportError: (error: unknown) => void = () => undefined) {}

  async extractToFunction(cluster: DuplicateCluster, anchorUri: vscode.Uri): Promise<void> {
    await runRefactor(async () => {
      assertExact(cluster);

      const occurrences = cluster.occurrences.filter(
        (occurrence) => occurrence.uri.toString() === anchorUri.toString(),
      );
      if (occurrences.length < 2) {
        throw new RefactorRefusal("this file needs at least two exact duplicates");
      }

      const target = await prepareTarget(occurrences);
      const file = target.files[0]!;
      const text = file.document.getText();
      const name = await askFunctionName(pickFunctionName(text, "extractedDryBlock"), [text]);
      if (!name) {
        return undefined;
      }

      const edit = new vscode.WorkspaceEdit();

      replaceOccurrences(edit, file, renderCall(name, target.plan));

      const separator = text.endsWith("\n") ? "\n" : "\n\n";
      edit.insert(
        anchorUri,
        file.document.positionAt(text.length),
        `${separator}${renderFunction(name, target, isTypeScriptPath(anchorUri.path))}`,
      );

      if (!(await vscode.workspace.applyEdit(edit))) {
        throw new Error("Unable to apply extract-to-function edit.");
      }

      return `DRY: Extracted ${occurrences.length} duplicate blocks to ${name}().`;
    }, this.reportError);
  }

  async moveToSharedUtil(cluster: DuplicateCluster): Promise<void> {
    await runRefactor(async () => {
      assertExact(cluster);

      const folder = getSharedFolder(cluster);
      const isTypeScript = cluster.occurrences.some((occurrence) =>
        isTypeScriptPath(occurrence.uri.path),
      );
      const utilUri = await resolveUtilUri(folder, isTypeScript ? ".ts" : ".js");
      const utilKey = utilUri.toString();
      const utilDocument = (await exists(utilUri))
        ? await vscode.workspace.openTextDocument(utilUri)
        : undefined;
      const utilText = utilDocument?.getText() ?? "";
      const outside = cluster.occurrences.filter(
        (occurrence) => occurrence.uri.toString() !== utilKey,
      );

      if (outside.length === 0) {
        throw new RefactorRefusal("all copies are already in the shared file");
      }

      let target = await prepareTarget(outside);
      assertMovable(target);
      const existing = findExistingFunction(utilText, target, isTypeScript);

      if (!existing && outside.length < cluster.occurrences.length) {
        target = await prepareTarget(cluster.occurrences);
        assertMovable(target);
      }

      const name =
        existing ??
        (await askFunctionName(`dryBlock${simpleHash(cluster.id)}`, [
          utilText,
          ...target.files.map((file) => file.document.getText()),
        ]));
      if (!name) {
        return undefined;
      }

      const count = target.files.reduce((sum, file) => sum + file.occurrences.length, 0);
      const declaration = `export ${renderFunction(name, target, isTypeScript)}`;
      const edit = new vscode.WorkspaceEdit();

      if (!utilDocument) {
        edit.createFile(utilUri, { ignoreIfExists: true });
        edit.insert(utilUri, new vscode.Position(0, 0), `// Generated by DRY\n\n${declaration}`);
      }

      for (const file of target.files) {
        const { uri } = file.document;

        if (uri.toString() !== utilKey) {
          const statement = `import { ${name} } from "${toImportPath(uri, utilUri)}";\n`;
          const offset = file.analyzer.importOffset;
          if (!file.document.getText().includes(statement.trim())) {
            edit.insert(
              uri,
              file.document.positionAt(offset),
              offset > 0 ? `\n${statement.trimEnd()}` : statement,
            );
          }
        }

        replaceOccurrences(edit, file, renderCall(name, target.plan));
      }

      if (utilDocument && !existing) {
        edit.insert(utilUri, utilDocument.positionAt(utilText.length), `\n${declaration}`);
      }

      if (!(await vscode.workspace.applyEdit(edit))) {
        throw new Error("Unable to apply move-to-shared-util edit.");
      }

      return `DRY: Moved ${count} duplicate blocks to ${name}().`;
    }, this.reportError);
  }
}
