import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, VERSION } from "./server.js";

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  console.log(VERSION);
  process.exit(0);
}
if (args.includes("--help") || args.includes("-h")) {
  console.log(`pncp-mcp ${VERSION}: servidor MCP (stdio) para a API pública do PNCP.

Uso: npx -y pncp-mcp

Variáveis de ambiente:
  PNCP_TIMEOUT_MS   timeout de cada requisição (padrão 30000)
  PNCP_RETRIES      novas tentativas em 429, 5xx e erro de rede (padrão 3)`);
  process.exit(0);
}

const numero = (nome: string) => {
  const v = process.env[nome];
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`${nome} inválido: ${v}`);
    process.exit(1);
  }
  return n;
};

const timeoutMs = numero("PNCP_TIMEOUT_MS");
const retries = numero("PNCP_RETRIES");

const server = createServer({
  clientOptions: {
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(retries !== undefined && { retries }),
    // stdout é do protocolo MCP: avisos vão para stderr.
    onRetry: ({ url, attempt, status, delayMs }) => console.error(`[pncp-mcp] ${status ?? "rede"} em ${url}: tentativa ${attempt}, esperando ${delayMs} ms`),
  },
});

await server.connect(new StdioServerTransport());
