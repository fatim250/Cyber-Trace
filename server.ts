import "dotenv/config";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { createApp, type CreateAppOptions } from "./src/app.ts";
import { closePool } from "./src/db/index.ts";

export const app = createApp();

export interface StartServerOptions {
  port?: number;
  host?: string;
  appOptions?: CreateAppOptions;
  registerSignalHandlers?: boolean;
}

export async function startServer(options: StartServerOptions = {}) {
  const isDesktopMode = process.env.CYBERTRACE_DESKTOP_MODE === "1";
  const envPort = process.env.PORT !== undefined && process.env.PORT !== "" ? Number(process.env.PORT) : undefined;
  const port = options.port ?? (envPort !== undefined && Number.isInteger(envPort) && envPort >= 0 ? envPort : 3000);
  const host = options.host ?? process.env.HOST?.trim() ?? (isDesktopMode ? "127.0.0.1" : "0.0.0.0");

  const targetApp = options.appOptions ? createApp(options.appOptions) : app;
  const server = http.createServer(targetApp);

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });

  const addr = server.address() as AddressInfo | null;
  const actualPort = addr?.port ?? port;
  console.log(`CyberTrace server listening on http://${host}:${actualPort}`);
  console.log(`CYBERTRACE_READY ${JSON.stringify({ host, port: actualPort })}`);

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}; shutting down CyberTrace server gracefully.`);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await closePool();
    process.exit(0);
  };

  if (options.registerSignalHandlers ?? true) {
    process.once("SIGTERM", () => void shutdown("SIGTERM"));
    process.once("SIGINT", () => void shutdown("SIGINT"));
  }

  return { server, host, port: actualPort };
}

if (process.env.CYBERTRACE_NO_AUTO_START !== "1") {
  startServer().catch((err) => {
    console.error("Failed to start CyberTrace server:", err);
    process.exit(1);
  });
}
