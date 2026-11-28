// Testa o pacote construído: o binário responde ao handshake MCP por stdio e lista as ferramentas.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const proc = spawn(process.execPath, [cli], { stdio: ["pipe", "pipe", "inherit"] });

const send = (msg) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
let buffer = "";
const timer = setTimeout(() => {
  console.error("timeout esperando o servidor");
  proc.kill();
  process.exit(1);
}, 10_000);

proc.stdout.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\n")) >= 0) {
    const msg = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    if (msg.id === 1) {
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    } else if (msg.id === 2) {
      const names = msg.result.tools.map((t) => t.name);
      if (names.length !== 7) throw new Error(`esperava 7 ferramentas, veio ${names}`);
      console.log(`ok: ${names.length} ferramentas`);
      clearTimeout(timer);
      proc.kill();
    }
  }
});

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } },
});
