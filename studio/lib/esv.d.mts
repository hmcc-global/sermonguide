export type Passage = { canonical: string; passages: string[] };
export type PassageResult =
  | ({ status: "ok" } & Passage)
  | { status: "notfound" }
  | { status: "unavailable" };
export function readCached(reference: string): Passage | null;
export function writeCached(reference: string, found: Passage): void;
export function parseEsv(text: string): string[];
export function waitSeconds(header: string | null, body?: string): number;
export function fetchPassage(
  reference: string,
  key: string,
  options?: { patience?: number },
): Promise<PassageResult>;
