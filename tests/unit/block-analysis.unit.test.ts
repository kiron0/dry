import typescript from "typescript";
import { describe, expect, it } from "vitest";

import { canInsertLineComments } from "../../src/features/block-analysis";

const canInsert = (path: string, text: string, marker = "|"): boolean => {
  const offset = text.indexOf(marker);
  return canInsertLineComments(typescript, path, text.replace(marker, ""), [offset]);
};

describe("canInsertLineComments", () => {
  it("allows comments between statements", () => {
    expect(canInsert("/a.ts", "first();\n|second();")).toBe(true);
    expect(canInsert("/a.tsx", "function A() {\n|const a = 1;\nreturn <p>{a}</p>;\n}")).toBe(true);
  });

  it("refuses comments inside JSX and template strings", () => {
    expect(canInsert("/a.tsx", "const a = (\n<div>\n|<p>Text</p>\n</div>\n);")).toBe(false);
    expect(canInsert("/a.ts", "const a = `\n|text\n`;")).toBe(false);
  });
});
