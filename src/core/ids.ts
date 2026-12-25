// Short random ids. Collisions are checked by the store on insert, so 12 base-36 characters (about 62 bits)
// are plenty for documents of a few hundred thousand entities.

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function newId(prefix: string): string {
  const bytes = randomBytes(12);
  let s = prefix;
  for (const b of bytes) s += ALPHABET[b % 36];
  return s;
}

/** Ids accepted in files: short, printable, no whitespace or markup characters. */
export const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}
