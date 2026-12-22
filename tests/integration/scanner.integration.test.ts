import { beforeEach, describe, expect, it, vi } from "vitest";

type MockUri = {
  path: string;
  toString: () => string;
};

class MockRange {
  constructor(
    public readonly startLine: number,
    public readonly startCharacter: number,
    public readonly endLine: number,
    public readonly endCharacter: number,
  ) {}

  intersection(other: MockRange): MockRange | undefined {
    const start = Math.max(this.startLine, other.startLine);
    const end = Math.min(this.endLine, other.endLine);
    if (start > end) {
      return undefined;
    }

    return this;
  }
}

class MockEventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];

  public readonly event = (listener: (value: T) => void): { dispose: () => void } => {
    this.listeners.push(listener);
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((item) => item !== listener);
      },
    };
  };

  fire(value: T): void {
    for (const listener of this.listeners) {
      listener(value);
    }
  }

  dispose(): void {
    this.listeners = [];
  }
}

type MockDocument = {
  uri: MockUri;
  getText: () => string;
  lineAt: (line: number) => { text: string };
};

const fileMap = new Map<string, string>();

function uri(path: string): MockUri {
  return {
    path,
    toString: () => path,
  };
}

function makeDocument(fileUri: MockUri, text: string): MockDocument {
  const lines = text.split(/\r?\n/);
  return {
    uri: fileUri,
    getText: () => text,
    lineAt: (line: number) => ({ text: lines[line] ?? "" }),
  };
}

vi.mock("vscode", () => {
  return {
    Range: MockRange,
    EventEmitter: MockEventEmitter,
    workspace: {
      textDocuments: [] as MockDocument[],
      findFiles: vi.fn(async () => Array.from(fileMap.keys()).map((path) => uri(path))),
      fs: {
        stat: vi.fn(async (fileUri: MockUri) => {
          const source = fileMap.get(fileUri.toString());
          if (source === undefined) {
            throw new Error(`Missing mock document for ${fileUri.toString()}`);
          }

          return { mtime: 1, size: source.length };
        }),
        readFile: vi.fn(async (fileUri: MockUri) => {
          const source = fileMap.get(fileUri.toString());
          if (!source) {
            throw new Error(`Missing mock document for ${fileUri.toString()}`);
          }

          return new TextEncoder().encode(source);
        }),
      },
      openTextDocument: vi.fn(async (fileUri: MockUri) => {
        const source = fileMap.get(fileUri.toString());
        if (!source) {
          throw new Error(`Missing mock document for ${fileUri.toString()}`);
        }

        return makeDocument(fileUri, source);
      }),
    },
  };
});

describe("DuplicateScanner integration", () => {
  beforeEach(() => {
    fileMap.clear();
    vi.resetModules();
  });

  it("detects exact duplicates across files", async () => {
    fileMap.set(
      "/workspace/src/a.ts",
      `
const subtotal = items.reduce((sum, item) => sum + item.price, 0);
const tax = subtotal * 0.15;
console.log(subtotal + tax);
`,
    );
    fileMap.set(
      "/workspace/src/b.ts",
      `
const subtotal = items.reduce((sum, item) => sum + item.price, 0);
const tax = subtotal * 0.15;
console.log(subtotal + tax);
`,
    );

    const { DuplicateScanner } = await import("../../src/core/scanner");
    const scanner = new DuplicateScanner(() => ({
      minLines: 3,
      maxLines: 6,
      enableNormalizedDetection: true,
      excludeGlob: "",
    }));

    const report = await scanner.scanWorkspace();
    const exactCluster = report.clusters.find(
      (cluster) => cluster.kind === "exact" && cluster.occurrences.length >= 2,
    );

    expect(exactCluster).toBeDefined();
    expect(report.projectScore).toBeLessThan(100);
  });

  it("collapses nested windows into one maximal exact cluster", async () => {
    const block = `
const items = await loadItems();
const visible = items.filter((item) => item.active);
return visible.map((item) => item.name);
`;
    fileMap.set("/workspace/src/a.ts", block);
    fileMap.set("/workspace/src/b.ts", block);

    const { DuplicateScanner } = await import("../../src/core/scanner");
    const scanner = new DuplicateScanner(() => ({
      minLines: 3,
      maxLines: 6,
      enableNormalizedDetection: true,
      excludeGlob: "",
    }));

    const report = await scanner.scanWorkspace();
    const exactClusters = report.clusters.filter((cluster) => cluster.kind === "exact");

    expect(exactClusters).toHaveLength(1);
    expect(exactClusters[0]?.lineSpan).toBe(3);
    expect(exactClusters[0]?.occurrences[0]?.startLine).toBe(1);
    expect(report.clusters.some((cluster) => cluster.kind === "normalized")).toBe(false);
  });

  it("detects normalized duplicates with renamed identifiers", async () => {
    fileMap.set(
      "/workspace/src/a.ts",
      `
const customerTotal = orders.reduce((sum, order) => sum + order.amount, 0);
const serviceFee = customerTotal * 0.2;
console.log(customerTotal + serviceFee);
`,
    );
    fileMap.set(
      "/workspace/src/b.ts",
      `
const invoiceTotal = bills.reduce((acc, bill) => acc + bill.amount, 0);
const extraCharge = invoiceTotal * 0.2;
console.log(invoiceTotal + extraCharge);
`,
    );

    const { DuplicateScanner } = await import("../../src/core/scanner");
    const scanner = new DuplicateScanner(() => ({
      minLines: 3,
      maxLines: 6,
      enableNormalizedDetection: true,
      excludeGlob: "",
    }));

    const report = await scanner.scanWorkspace();
    const normalizedCluster = report.clusters.find((cluster) => cluster.kind === "normalized");

    expect(normalizedCluster).toBeDefined();
    expect(normalizedCluster?.occurrences.length).toBeGreaterThanOrEqual(2);
  });

  async function scan(overrides: Record<string, unknown> = {}) {
    const { DuplicateScanner } = await import("../../src/core/scanner");
    const scanner = new DuplicateScanner(() => ({
      minLines: 4,
      maxLines: 12,
      enableNormalizedDetection: true,
      excludeGlob: "",
      ...overrides,
    }));
    return { scanner, report: await scanner.scanWorkspace() };
  }

  const statements = (count: number, prefix: string): string =>
    Array.from({ length: count }, (_, index) => `${prefix}Call${index}(${prefix}Value${index}, "x");`).join("\n");

  it("splits a long duplicate into blocks instead of one cluster per line", async () => {
    fileMap.set("/workspace/a.ts", statements(48, "shared"));
    fileMap.set("/workspace/b.ts", statements(48, "shared"));

    const { report } = await scan({ enableNormalizedDetection: false });

    expect(report.clusters).toHaveLength(4);
    expect(report.totalDuplicatedLines).toBe(96);
    expect(report.projectScore).toBe(0);
  });

  it("reports both the shared start and the longer copy", async () => {
    const start = statements(4, "start");
    fileMap.set("/workspace/a.ts", `${start}\n${statements(6, "tail")}`);
    fileMap.set("/workspace/b.ts", `${start}\n${statements(6, "tail")}`);
    fileMap.set("/workspace/c.ts", `${start}\nconst other = compute();`);

    const { report } = await scan({ enableNormalizedDetection: false });
    const shapes = report.clusters.map((cluster) => [cluster.lineSpan, cluster.occurrences.length]);

    expect(shapes).toContainEqual([10, 2]);
    expect(shapes).toContainEqual([4, 3]);
  });

  it("scores duplication relative to project size", async () => {
    fileMap.set("/workspace/a.ts", statements(5, "shared"));
    fileMap.set("/workspace/b.ts", `${statements(5, "shared")}\n${statements(90, "unique")}`);

    const { report } = await scan({ enableNormalizedDetection: false });
    expect(report.projectScore).toBe(90);
  });

  it("ignores import blocks and license headers", async () => {
    const header = ["/*", " * Copyright Example Corporation", " * All rights reserved worldwide", " * See the license file", " */"];
    const imports = ['import { a } from "alpha";', "import {", "  b,", "  c,", '} from "beta";', 'export * from "gamma";'];
    const shared = [...header, ...imports].join("\n");
    fileMap.set("/workspace/a.ts", `${shared}\nstart(a);`);
    fileMap.set("/workspace/b.ts", `${shared}\nconst stop = b + c;`);

    const { report } = await scan();
    expect(report.clusters).toHaveLength(0);
  });

  it("matches copies with different blank lines", async () => {
    const lines = statements(4, "shared").split("\n");
    fileMap.set("/workspace/a.ts", lines.join("\n"));
    fileMap.set("/workspace/b.ts", lines.join("\n\n"));

    const { report } = await scan({ enableNormalizedDetection: false });
    expect(report.clusters).toHaveLength(1);
    expect(report.clusters[0]?.occurrences.map((item) => item.endLine).sort()).toEqual([3, 6]);
  });

  it("reads unchanged files from disk only once", async () => {
    fileMap.set("/workspace/a.ts", statements(4, "shared"));
    const vscode = await import("vscode");
    const { scanner } = await scan();
    const readFile = vi.mocked(vscode.workspace.fs.readFile);
    const before = readFile.mock.calls.length;

    await scanner.scanWorkspace();
    expect(readFile.mock.calls.length).toBe(before);
  });

  it("drops files that disappear", async () => {
    fileMap.set("/workspace/a.ts", statements(4, "shared"));
    fileMap.set("/workspace/b.ts", statements(4, "shared"));
    const { scanner, report } = await scan();
    expect(report.clusters.length).toBeGreaterThan(0);

    fileMap.delete("/workspace/b.ts");
    expect((await scanner.scanWorkspace()).clusters).toHaveLength(0);
  });

  it("returns the same report when nothing changed", async () => {
    fileMap.set("/workspace/a.ts", statements(4, "shared"));
    fileMap.set("/workspace/b.ts", statements(4, "shared"));
    const { scanner, report } = await scan();

    expect(await scanner.scanWorkspace()).toBe(report);

    fileMap.set("/workspace/b.ts", `${statements(4, "shared")}\nextra();`);
    expect(await scanner.scanWorkspace()).not.toBe(report);
  });

  it("does not report a file as a duplicate of itself", async () => {
    fileMap.set("/workspace/a.ts", statements(6, "shared"));
    const vscode = await import("vscode");
    vi.mocked(vscode.workspace.findFiles).mockResolvedValueOnce([
      uri("/workspace/a.ts"),
      uri("/workspace/a.ts"),
    ] as never);

    const { report } = await scan({ enableNormalizedDetection: false });
    expect(report.clusters).toHaveLength(0);
  });

  it("skips ignored blocks and files", async () => {
    const block = statements(5, "shared");
    fileMap.set("/workspace/a.ts", block);
    fileMap.set("/workspace/b.ts", `// dry-ignore-start\n${block}\n// dry-ignore-end\nafter();`);
    fileMap.set("/workspace/c.ts", `// dry-ignore-file\n${block}`);
    expect((await scan()).report.clusters).toHaveLength(0);

    fileMap.set("/workspace/d.ts", `// dry-ignore-start\nskip();\n// dry-ignore-end\n${block}`);
    expect((await scan({ enableNormalizedDetection: false })).report.clusters).toHaveLength(1);
  });

  it("reports a copied function once when only its name differs", async () => {
    const body = statements(4, "shared");
    fileMap.set("/workspace/a.ts", `export function first(mail) {\n${body}\n}`);
    fileMap.set("/workspace/b.ts", `export function second(mail) {\n${body}\n}`);

    const { report } = await scan();
    expect(report.clusters.map((cluster) => cluster.kind)).toEqual(["exact"]);
  });
});
