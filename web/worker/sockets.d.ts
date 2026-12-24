declare module "cloudflare:sockets" {
  export function connect(address: {
    hostname: string;
    port: number;
  }): import("./certificate.ts").RawSocket;
}
