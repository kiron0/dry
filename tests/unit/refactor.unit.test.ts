import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DuplicateCluster } from "../../src/core/types";

type Position = { line: number; character: number };
type Range = { start: Position; end: Position };
type Uri = { path: string; toString: () => string };
type Edit = { start: number; end: number; text: string };

const files = new Map<string, string>();
const showInformationMessage = vi.fn();
const showWarningMessage = vi.fn();
const showErrorMessage = vi.fn();
const showInputBox = vi.fn(async (options: { value: string }): Promise<string | undefined> => options.value);

const uri = (path: string): Uri => ({ path, toString: () => path });

function offsetAt(text: string, position: Position): number {
  const lines = text.split("\n");
  return lines.slice(0, position.line).reduce((sum, line) => sum + line.length + 1, 0) + position.character;
}

function openDocument(target: Uri) {
  const text = files.get(target.path);
  if (text === undefined) {
    throw new Error(`Missing ${target.path}`);
  }

  return {
    uri: target,
    getText: () => text,
    lineAt: (line: number) => ({ text: text.split("\n")[line] ?? "" }),
    offsetAt: (position: Position) => offsetAt(text, position),
    positionAt: (offset: number) => {
      const before = text.slice(0, offset).split("\n");
      return { line: before.length - 1, character: before[before.length - 1]!.length };
    },
  };
}

class WorkspaceEdit {
  readonly edits = new Map<string, Edit[]>();

  createFile(target: Uri): void {
    files.set(target.path, "");
  }

  insert(target: Uri, position: Position, text: string): void {
    this.replace(target, { start: position, end: position }, text);
  }

  replace(target: Uri, range: Range, text: string): void {
    const source = files.get(target.path) ?? "";
    const list = this.edits.get(target.path) ?? [];
    list.push({ start: offsetAt(source, range.start), end: offsetAt(source, range.end), text });
    this.edits.set(target.path, list);
  }
}

vi.mock("vscode", () => ({
  Position: class {
    constructor(
      public readonly line: number,
      public readonly character: number,
    ) {}
  },
  Range: class {
    readonly start: Position;
    readonly end: Position;
    constructor(startLine: number, startCharacter: number, endLine: number, endCharacter: number) {
      this.start = { line: startLine, character: startCharacter };
      this.end = { line: endLine, character: endCharacter };
    }
  },
  Uri: {
    joinPath: (base: Uri, ...parts: string[]) => uri([base.path, ...parts].join("/")),
  },
  WorkspaceEdit,
  window: { showInputBox, showInformationMessage, showWarningMessage, showErrorMessage },
  workspace: {
    asRelativePath: (target: Uri) => target.path.replace("/workspace/", ""),
    getWorkspaceFolder: () => ({ uri: uri("/workspace") }),
    openTextDocument: async (target: Uri) => openDocument(target),
    fs: {
      stat: async (target: Uri) => {
        const found = [...files.keys()].some(
          (path) => path === target.path || path.startsWith(`${target.path}/`),
        );
        if (!found) throw new Error("not found");
        return {};
      },
    },
    applyEdit: async (edit: WorkspaceEdit) => {
      for (const [path, edits] of edit.edits) {
        const source = files.get(path) ?? "";
        const ordered = edits.map((item, order) => ({ ...item, order })).sort((a, b) => a.start - b.start || a.order - b.order);
        let result = "";
        let cursor = 0;
        for (const item of ordered) {
          result += source.slice(cursor, item.start) + item.text;
          cursor = item.end;
        }
        files.set(path, result + source.slice(cursor));
      }
      return true;
    },
  },
}));

function clusterOf(block: string, paths: string[]): DuplicateCluster {
  const lines = block.split("\n");
  const occurrences = paths.flatMap((path) => {
    const source = files.get(path)!.split("\n");
    return source.flatMap((_, startLine) => {
      const slice = source.slice(startLine, startLine + lines.length);
      if (slice.map((line) => line.trim()).join("\n") !== lines.map((line) => line.trim()).join("\n")) {
        return [];
      }
      const endLine = startLine + lines.length - 1;
      return [
        {
          uri: uri(path) as never,
          range: {
            start: { line: startLine, character: 0 },
            end: { line: endLine, character: source[endLine]!.length },
          } as never,
          startLine,
          endLine,
          text: slice.join("\n"),
        },
      ];
    });
  });

  return { id: "exact:test", key: block, kind: "exact", occurrences, lineSpan: lines.length, scoreImpact: 1 };
}

async function extract(block: string, source: string, path = "/workspace/src/a.ts"): Promise<string> {
  files.set(path, source);
  const { DryRefactorService } = await import("../../src/features/refactor");
  await new DryRefactorService().extractToFunction(clusterOf(block, [path]), uri(path) as never);
  return files.get(path)!;
}

async function move(block: string, paths: string[]): Promise<void> {
  const { DryRefactorService } = await import("../../src/features/refactor");
  await new DryRefactorService().moveToSharedUtil(clusterOf(block, paths));
}

const totals = ["const total = items.length * 2;", "console.log(total);"].join("\n");

const inFunctions = (block: string, parameter = "items"): string => {
  const body = block.split("\n").map((line) => `  ${line}`).join("\n");
  return `function first(${parameter}) {\n${body}\n}\n\nfunction second(${parameter}) {\n${body}\n}\n`;
};

describe("DryRefactorService", () => {
  beforeEach(() => {
    files.clear();
    showInformationMessage.mockClear();
    showWarningMessage.mockClear();
    showErrorMessage.mockClear();
    showInputBox.mockClear();
  });

  it("passes outer variables as parameters", async () => {
    const result = await extract(totals, inFunctions(totals));

    expect(result).toBe(
      [
        "function first(items) {",
        "  extractedDryBlock(items);",
        "}",
        "",
        "function second(items) {",
        "  extractedDryBlock(items);",
        "}",
        "",
        "function extractedDryBlock(items: any) {",
        "  const total = items.length * 2;",
        "  console.log(total);",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("keeps the return value and omits types in JavaScript", async () => {
    const block = "if (!items) return null;\nreturn items.map(String);";
    const result = await extract(block, inFunctions(block), "/workspace/src/a.js");

    expect(result).toContain("  return extractedDryBlock(items);");
    expect(result).toContain("function extractedDryBlock(items) {");
  });

  it.each([
    ["await", "const data = await load(items);\nconsole.log(data);"],
    ["this", "this.items = items;\nthis.render(items);"],
    ["some paths", "if (!items) return;\nconsole.log(items);"],
    ["changes the outer variable items", "items = items.filter(Boolean);\nconsole.log(items);"],
    ["changes the outer variable items", "[items] = [items.length];\nconsole.log(items);"],
    ["surrounding loop", "if (!items) break;\nconsole.log(items);"],
    ["multi-line template", "const text = `a\nb`;\nconsole.log(text);"],
    ["syntax errors", "send(items,\n{ a: 1 },"],
  ])("refuses a block that would change behavior: %s", async (reason, block) => {
    const source = inFunctions(block);
    expect(await extract(block, source)).toBe(source);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining(reason));
  });

  it("ignores a closing brace that belongs to the surrounding function", async () => {
    const result = await extract(`${totals}\n}`, inFunctions(totals));
    expect(result).toContain("function first(items) {\n  extractedDryBlock(items);\n}\n");
    expect(result).toContain("function second(items) {\n  extractedDryBlock(items);\n}\n");
  });

  it.each([
    ["only one line", "if (items) {\nconsole.log(items);", "}"],
    ["no complete statements", "send(items,\n{ a: 1 },", ");"],
  ])("refuses a block without whole statements: %s", async (reason, block, rest) => {
    const source = inFunctions(`${block}\n${rest}`);
    expect(await extract(block, source)).toBe(source);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining(reason));
  });

  it("refuses when a declared name is used after the block", async () => {
    const source = inFunctions(`${totals}\nsend(total);`);
    expect(await extract(totals, source)).toBe(source);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("total is used after the block"));
  });

  it("allows this and return inside nested functions", async () => {
    const block = "const run = function () { return this.id; };\nregister(run, items);";
    expect(await extract(block, inFunctions(block))).toContain("extractedDryBlock(items);");
  });

  it("refuses when the document changed since the scan", async () => {
    files.set("/workspace/src/a.ts", inFunctions(totals));
    const cluster = clusterOf(totals, ["/workspace/src/a.ts"]);
    const edited = `// new line\n${inFunctions(totals)}`;
    files.set("/workspace/src/a.ts", edited);

    const { DryRefactorService } = await import("../../src/features/refactor");
    await new DryRefactorService().extractToFunction(cluster, uri("/workspace/src/a.ts") as never);
    expect(files.get("/workspace/src/a.ts")).toBe(edited);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("Run a scan"));
  });

  it("moves blocks to a shared file and adds imports after existing ones", async () => {
    const a = "/workspace/src/a.ts";
    const b = "/workspace/src/deep/b.ts";
    files.set(a, `import x from "x" // keep\nexport function first(items) {\n  ${totals.replace("\n", "\n  ")}\n}\nx();\n`);
    files.set(b, `"use client"\nexport function second(items) {\n  ${totals.replace("\n", "\n  ")}\n}\n`);

    await move(totals, [a, b]);

    const name = /export function (\w+)\(items: any\)/.exec(files.get("/workspace/src/utils/dry.ts")!)![1];
    expect(files.get(a)).toBe(
      `import x from "x" // keep\nimport { ${name} } from "./utils/dry";\nexport function first(items) {\n  ${name}(items);\n}\nx();\n`,
    );
    expect(files.get(b)).toBe(
      `"use client"\nimport { ${name} } from "../utils/dry";\nexport function second(items) {\n  ${name}(items);\n}\n`,
    );
  });

  it("writes a JavaScript file for JavaScript projects", async () => {
    const paths = ["/workspace/a.js", "/workspace/b.js"];
    for (const path of paths) {
      files.set(path, `export function run(items) {\n${totals}\n}\n`);
    }

    await move(totals, paths);
    expect(files.get("/workspace/utils/dry.js")).toContain("(items) {");
    expect(files.get("/workspace/a.js")).toContain('from "./utils/dry.js";');
  });

  it("refuses to move code that needs names from its own file", async () => {
    const paths = ["/workspace/src/a.ts", "/workspace/src/b.ts"];
    const block = "const total = rate * 2;\nconsole.log(total);";
    for (const path of paths) {
      files.set(path, `import { rate } from "./rate";\nexport function run() {\n${block}\n}\n`);
    }

    await move(block, paths);
    expect(files.has("/workspace/src/utils/dry.ts")).toBe(false);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("rate from its own file"));
  });

  it("refuses to add an import to a CommonJS file", async () => {
    const paths = ["/workspace/a.js", "/workspace/b.js"];
    for (const path of paths) {
      files.set(path, `module.exports = function (items) {\n${totals}\n};\n`);
    }

    await move(totals, paths);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("not an ES module"));
  });

  it("uses the name the user types and rejects bad ones", async () => {
    showInputBox.mockResolvedValueOnce("printTotal");
    const result = await extract(totals, inFunctions(totals));
    expect(result).toContain("function printTotal(items: any)");

    const { validateInput } = showInputBox.mock.calls[0]![0] as unknown as {
      validateInput: (value: string) => string | undefined;
    };
    expect(validateInput("2fast")).toBeDefined();
    expect(validateInput("return")).toBeDefined();
    expect(validateInput("first")).toBeDefined();
    expect(validateInput("fine")).toBeUndefined();
  });

  it("changes nothing when the name prompt is cancelled", async () => {
    showInputBox.mockResolvedValueOnce(undefined);
    const source = inFunctions(totals);
    expect(await extract(totals, source)).toBe(source);
    expect(showInformationMessage).not.toHaveBeenCalled();
  });

  it("reuses a shared function that already has the same code", async () => {
    const util = "/workspace/utils/dry.js";
    const paths = ["/workspace/a.js", "/workspace/b.js"];
    const body = totals.split("\n").map((line) => `  ${line}`).join("\n");
    files.set(util, `export function printTotal(items) {\n${body}\n}\n`);
    for (const path of paths) {
      files.set(path, `export function run(items) {\n${totals}\n}\n`);
    }

    const before = files.get(util);
    await move(totals, [...paths, util]);

    expect(showInputBox).not.toHaveBeenCalled();
    expect(files.get(util)).toBe(before);
    expect(files.get(paths[0]!)).toContain("printTotal(items);");
  });

  it("refuses to share code between files with explicit module extensions", async () => {
    const paths = ["/workspace/a.mjs", "/workspace/b.mjs"];
    for (const path of paths) {
      files.set(path, `export function run(items) {\n${totals}\n}\n`);
    }

    await move(totals, paths);
    expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("own module type"));
  });
});
