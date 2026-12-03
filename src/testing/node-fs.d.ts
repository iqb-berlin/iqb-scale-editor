/** Minimal typing for reading example files in tests (the project has no @types/node). */
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array<ArrayBuffer>;
}
