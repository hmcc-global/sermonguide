type Answer = Record<string, unknown> & { status?: number };
export type Fake = {
  state: { prompts: string[]; gemini: ((prompt: string) => Answer | undefined) | null; githubDown: boolean; claims: Record<string, unknown> };
  seed(repo: string, files?: Record<string, string>): void;
  files(repo: string): Record<string, string>;
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
};
export function createFake(options?: { publishDelay?: number }): Fake;
export function envFor(port: number): Record<string, string>;
export function googleEnv(port: number): Record<string, string>;
export const PEOPLE: { email: string }[];
export function realGuides(dir: string): Record<string, string>;
export function sampleVtt(): string;
