import { describe, expect, it } from "vitest";

import { stripComments } from "../../src/core/normalize";

describe("stripComments", () => {
  it("removes block and inline comments", () => {
    const source = `
      const a = 1; // remove me
      /* remove
         me */
      const b = 2;
    `;

    const result = stripComments(source);
    expect(result).toContain("const a = 1;");
    expect(result).toContain("const b = 2;");
    expect(result).not.toContain("remove me");
  });

  it("keeps protocol-like text untouched", () => {
    const source = `const endpoint = "https://api.example.com/v1";`;
    const result = stripComments(source);
    expect(result).toContain("https://api.example.com/v1");
  });

  it("keeps comment markers inside string literals", () => {
    const source = [
      `const block = "/* not a comment */"; // real`,
      `const line = "// also not a comment";`,
      "const value = 1;",
    ].join("\n");

    const result = stripComments(source);
    expect(result).toContain("/* not a comment */");
    expect(result).toContain("// also not a comment");
    expect(result).toContain("const value = 1;");
    expect(result).not.toContain("real");
  });

  it("preserves line count while removing block comments", () => {
    const source = "const a = 1;\n/* one\n   two */\nconst b = 2;";
    expect(stripComments(source).split(/\r?\n/)).toHaveLength(4);
  });

  it("does not treat JSX apostrophes as string delimiters", () => {
    const source = [
      'const view = <p>Don\'t repeat this</p>; // remove this comment',
      "const value = 1;",
    ].join("\n");

    const result = stripComments(source);
    expect(result).toContain("Don't repeat this");
    expect(result).toContain("const value = 1;");
    expect(result).not.toContain("remove this comment");
  });

  it("does not treat regular expressions as comments or strings", () => {
    const source = ["const url = /https?:\\/\\//;", "const quote = value.match(/[`'\"/*]/);", "keep(1); // drop"].join("\n");
    const result = stripComments(source);
    expect(result).toBe(source.replace(" // drop", " "));
  });

  it("does not treat division as a regular expression", () => {
    expect(stripComments("const half = total / 2; // note / end")).toBe("const half = total / 2; ");
  });
});
