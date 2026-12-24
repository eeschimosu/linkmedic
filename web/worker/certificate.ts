/**
 * Reads the certificate chain a server presents.
 *
 * Workers verify certificates inside fetch() but never expose them. In TLS 1.2 the server sends its
 * chain unencrypted, so a hand-written ClientHello over a plain socket is enough to read it: no keys
 * are exchanged and the handshake is dropped as soon as the chain has arrived.
 */
import { X509Certificate } from "node:crypto";

export interface Cert {
  subject: string;
  issuer: string;
  not_after: string;
  days_left: number;
}

export interface ReadChain {
  certs: X509Certificate[];
}

export interface RawSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close: () => Promise<void> | void;
}

const MAX_HANDSHAKE_BYTES = 64 * 1024;
const HANDSHAKE = 22;
const ALERT = 21;
const CERTIFICATE = 11;
const ALERT_PROTOCOL_VERSION = 70;

export class ChainUnreadable extends Error {}

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u24 = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const vec16 = (bytes: number[]) => [...u16(bytes.length), ...bytes];
const extension = (type: number, body: number[]) => [...u16(type), ...vec16(body)];

export function buildClientHello(host: string): Uint8Array<ArrayBuffer> {
  const name = [...new TextEncoder().encode(host)];
  // ECDSA first, like browsers, so servers with two certificates show the one visitors get.
  const ciphers = [
    0xc02b, 0xc02c, 0xcca9, 0xc02f, 0xc030, 0xcca8, 0xc013, 0xc014, 0x009c, 0x009d, 0x002f, 0x0035,
  ].flatMap(u16);
  const signatures = [
    0x0403, 0x0503, 0x0603, 0x0804, 0x0805, 0x0806, 0x0401, 0x0501, 0x0601,
  ].flatMap(u16);
  const extensions = [
    ...extension(0, vec16([0, ...vec16(name)])),
    ...extension(10, vec16([0x001d, 0x0017, 0x0018].flatMap(u16))),
    ...extension(11, [1, 0]),
    ...extension(13, vec16(signatures)),
  ];
  const body = [
    ...u16(0x0303),
    ...crypto.getRandomValues(new Uint8Array(32)),
    0,
    ...vec16(ciphers),
    1,
    0,
    ...vec16(extensions),
  ];
  const message = [1, ...u24(body.length), ...body];
  return new Uint8Array([HANDSHAKE, 3, 1, ...vec16(message)]);
}

/** Returns the DER certificates once the Certificate message is complete, null while more bytes are needed. */
export function parseCertificateMessage(bytes: Uint8Array): Uint8Array[] | null {
  const handshake: number[] = [];
  let at = 0;
  while (at + 5 <= bytes.length) {
    const type = bytes[at];
    const length = (bytes[at + 3] << 8) | bytes[at + 4];
    if (type === ALERT && at + 7 <= bytes.length) {
      throw new ChainUnreadable(
        bytes[at + 6] === ALERT_PROTOCOL_VERSION
          ? "the server only speaks TLS 1.3, which encrypts its certificate"
          : "the server declined the certificate request",
      );
    }
    if (type !== HANDSHAKE || bytes[at + 1] !== 3) {
      throw new ChainUnreadable("the server did not answer with TLS");
    }
    if (at + 5 + length > bytes.length) break;
    for (let i = at + 5; i < at + 5 + length; i++) handshake.push(bytes[i]);
    at += 5 + length;
  }

  const read24 = (i: number) => (handshake[i] << 16) | (handshake[i + 1] << 8) | handshake[i + 2];
  let m = 0;
  while (m + 4 <= handshake.length) {
    const type = handshake[m];
    const end = m + 4 + read24(m + 1);
    if (end > handshake.length) return null;
    if (type === CERTIFICATE) {
      const ders: Uint8Array[] = [];
      let c = m + 7;
      while (c + 3 <= end) {
        const size = read24(c);
        if (c + 3 + size > end) throw new ChainUnreadable("the server sent a damaged certificate");
        ders.push(new Uint8Array(handshake.slice(c + 3, c + 3 + size)));
        c += 3 + size;
      }
      return ders;
    }
    m = end;
  }
  return null;
}

export async function readChain(socket: RawSocket, host: string): Promise<ReadChain> {
  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();
  try {
    await writer.write(buildClientHello(host));
    let seen = new Uint8Array(0);
    for (;;) {
      const { value, done } = await reader.read();
      if (done || !value) throw new ChainUnreadable("the server closed the connection");
      const next = new Uint8Array(seen.length + value.length);
      next.set(seen);
      next.set(value, seen.length);
      seen = next;
      const ders = parseCertificateMessage(seen);
      if (ders) {
        if (ders.length === 0) throw new ChainUnreadable("the server sent no certificate");
        return { certs: ders.map((der) => new X509Certificate(der)) };
      }
      if (seen.length > MAX_HANDSHAKE_BYTES) {
        throw new ChainUnreadable("the server sent too much data");
      }
    }
  } finally {
    reader.releaseLock();
    writer.releaseLock();
    await Promise.resolve(socket.close()).catch(() => {});
  }
}

function displayName(distinguishedName: string): string {
  const fields = new Map(
    distinguishedName.split("\n").map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1)] as const;
    }),
  );
  return fields.get("CN") || fields.get("O") || "unnamed";
}

export function daysUntil(date: Date, now: Date): number {
  return Math.floor((date.getTime() - now.getTime()) / 86_400_000);
}

export function describe(cert: X509Certificate, now: Date): Cert {
  const notAfter = new Date(cert.validTo);
  const firstName = cert.subjectAltName?.match(/DNS:([^,\s]+)/)?.[1];
  const subject = displayName(cert.subject);
  return {
    subject: subject === "unnamed" && firstName ? firstName : subject,
    issuer: displayName(cert.issuer),
    not_after: notAfter.toISOString(),
    days_left: daysUntil(notAfter, now),
  };
}

const isoDay = (date: string) => new Date(date).toISOString().slice(0, 10);

/** Why fetch() refused this chain, as far as the certificates themselves tell. */
export function chainProblem(certs: X509Certificate[], host: string, now: Date): string | null {
  const [own, ...rest] = certs;
  if (new Date(own.validTo) < now) return `expired on ${isoDay(own.validTo)}`;
  if (new Date(own.validFrom) > now) return `not valid until ${isoDay(own.validFrom)}`;
  if (!own.checkHost(host)) return `not issued for ${host}`;
  if (own.checkIssued(own)) return "self-signed";
  const expired = rest.find((cert) => new Date(cert.validTo) < now);
  return expired ? `an intermediate certificate expired on ${isoDay(expired.validTo)}` : null;
}

/** A server may leave out the root, never an intermediate. */
export function isIncomplete(certs: X509Certificate[]): boolean {
  return certs.length === 1 && !certs[0].checkIssued(certs[0]);
}
