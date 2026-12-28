// Compare complete turns. A suffix can change the direction or add another move.
export function transcriptKey(text) {
  return String(text || "")
    .normalize("NFC")
    .replace(/[‘’′]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
