import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const saltBytes = 16;
const keyBytes = 64;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const format = "scrypt-v1";
const dummySalt = Buffer.alloc(saltBytes);
const dummyKey = Buffer.alloc(keyBytes);

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyBytes, scryptOptions, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(saltBytes);
  const key = await derive(password, salt);
  return [format, salt.toString("hex"), key.toString("hex")].join("$");
}

export async function verifyPassword(password: string, stored?: string | null) {
  const [version, saltHex, keyHex, ...extra] = stored?.split("$") ?? [];
  const valid =
    version === format &&
    extra.length === 0 &&
    saltHex !== undefined &&
    /^[0-9a-f]{32}$/.test(saltHex) &&
    keyHex !== undefined &&
    /^[0-9a-f]{128}$/.test(keyHex);
  const actual = await derive(
    password,
    valid ? Buffer.from(saltHex, "hex") : dummySalt,
  );
  const matches = timingSafeEqual(
    actual,
    valid ? Buffer.from(keyHex, "hex") : dummyKey,
  );
  return valid && matches;
}
