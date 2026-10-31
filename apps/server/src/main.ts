import { startServer } from "./server.js";

const server = await startServer();
const address = server.httpServer.address();
const port =
  address && typeof address !== "string"
    ? address.port
    : Number(process.env.PORT ?? 4000);
console.log(`Petals API listening on http://127.0.0.1:${port}`);
let closing: Promise<void> | undefined;
const close = () => {
  if (closing) return;
  closing ??= server.close();
  void closing.then(
    () => process.exit(0),
    () => {
      console.error("Petals shutdown failed.");
      process.exit(1);
    },
  );
};
process.once("SIGINT", close);
process.once("SIGTERM", close);
