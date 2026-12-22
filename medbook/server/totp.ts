// Одноразовые коды для входа в два шага (2FA) — как в Google Authenticator.
//
// Как это работает (стандарт TOTP, RFC 6238):
// - у пользователя и у сервера есть общий секрет (строка base32, например JBSWY3DPEHPK3PXP);
// - время делится на отрезки по 30 секунд;
// - код = HMAC-SHA1(секрет, номер отрезка) → 6 цифр.
// Телефон и сервер считают код независимо — если секрет и время совпадают, совпадёт и код.
// Поэтому в автотесте код можно посчитать самой (библиотекой otplib), зная секрет.
import crypto from "node:crypto";

const STEP_SECONDS = 30;

function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error("Секрет не в формате base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secret: string, timeMs = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 1000 / STEP_SECONDS)));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1] & 0x0f;
  const n = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, "0");
}

// Принимаем код текущего отрезка и соседних (±30 с) — часы телефона могут чуть отставать
export function checkTotp(secret: string, code: unknown): boolean {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  return [-1, 0, 1].some(d => totp(secret, Date.now() + d * STEP_SECONDS * 1000) === code);
}
