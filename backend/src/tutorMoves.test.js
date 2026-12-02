import { describe, expect, it } from "vitest";

import { parseMoveFromTutorText } from "./tutorMoves.js";

describe("parseMoveFromTutorText", () => {
  it("keeps prime notation instead of the bare face letter", () => {
    expect(parseMoveFromTutorText("Now do R', turn the right face counterclockwise.")).toBe("R'");
    expect(parseMoveFromTutorText("Do U prime next.")).toBe("U'");
  });

  it("keeps double turns", () => {
    expect(parseMoveFromTutorText("Do U2, a double turn of the top face.")).toBe("U2");
    expect(parseMoveFromTutorText("Turn F twice.")).toBe("F2");
  });

  it("reads a plain clockwise face when no modifier is attached", () => {
    expect(parseMoveFromTutorText("Do R, turn the right face clockwise.")).toBe("R");
  });

  it("returns null when the text has no move", () => {
    expect(parseMoveFromTutorText("Look at the whole cube first.")).toBeNull();
    expect(parseMoveFromTutorText("")).toBeNull();
  });

  it("does not read a phase name or a hyphenated word as a move", () => {
    expect(parseMoveFromTutorText("Insert the first F2L pair.")).toBeNull();
    expect(parseMoveFromTutorText("A U-turn is fine here.")).toBeNull();
  });

  it("still finds the move after a phase name", () => {
    expect(parseMoveFromTutorText("For the F2L pair, do R' now.")).toBe("R'");
  });

  it("does not read the d of a contraction as a D move", () => {
    expect(parseMoveFromTutorText("I'd suggest looking at the cube first.")).toBeNull();
    expect(parseMoveFromTutorText("We'd do R now.")).toBe("R");
  });

  it("keeps the first move of a hyphenated sequence", () => {
    expect(parseMoveFromTutorText("Try R-U-R' for this case.")).toBe("R");
  });
});
