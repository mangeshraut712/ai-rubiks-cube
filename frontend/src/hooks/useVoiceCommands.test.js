import { describe, expect, it } from "vitest";

import { parseCommand } from "./useVoiceCommands";

describe("parseCommand", () => {
  it("keeps prime and double modifiers instead of the shorter face phrase", () => {
    expect(parseCommand("up prime")).toBe("U'");
    expect(parseCommand("turn up prime")).toBe("U'");
    expect(parseCommand("right prime")).toBe("R'");
    expect(parseCommand("up twice")).toBe("U2");
    expect(parseCommand("turn right twice")).toBe("R2");
  });

  it("still recognizes plain moves and control commands", () => {
    expect(parseCommand("up")).toBe("U");
    expect(parseCommand("please scramble the cube")).toBe("SCRAMBLE");
    expect(parseCommand("r prime")).toBe("R'");
  });
});
it.each(["I need support", "The background is dark", "That looks bright", "resolve this", "backup"])(
  "does not treat part of an ordinary word as a command: %s",
  (text) => expect(parseCommand(text)).toBeNull()
);

it("keeps complete commands and modifiers through punctuation and spacing", () => {
  expect(parseCommand("Please, turn   right twice!")).toBe("R2");
  expect(parseCommand("R counter-clockwise")).toBe("R'");
  expect(parseCommand("R counterexample")).toBeNull();
  expect(parseCommand("U network")).toBeNull();
});

it.each(["U know what", "I got a B today", "Vitamin D twice daily", "Plan B please", "R and D"])(
  "ignores isolated face letters in conversation: %s",
  (text) => expect(parseCommand(text)).toBeNull()
);

it.each([
  ["U", "U"], ["Please turn R twice", "R2"], ["F prime please", "F'"],
  ["D counter-clockwise", "D'"], ["rotate B", "B"], ["L double", "L2"],
])("recognizes a letter command: %s", (text, expected) => {
  expect(parseCommand(text)).toBe(expected);
});

it.each(["R prime twice", "R twice prime", "please turn F clockwise counter-clockwise"])(
  "ignores multiple modifiers on one face letter instead of guessing a move: %s",
  (text) => expect(parseCommand(text)).toBeNull()
);
