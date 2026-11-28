// Chamada real à API do PNCP por todas as ferramentas (uso manual: node scripts/live.mjs).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../dist/index.js";

const [a, b] = InMemoryTransport.createLinkedPair();
await createServer().connect(a);
const client = new Client({ name: "live", version: "0" });
await client.connect(b);

async function chamar(name, args) {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  console.log(`\n== ${name} ${JSON.stringify(args)} (${Date.now() - t} ms)${r.isError ? " ERRO" : ""}`);
  console.log(text.length > 1500 ? `${text.slice(0, 1500)}…` : text);
  return r.isError ? null : JSON.parse(text);
}

const abertas = await chamar("buscar_licitacoes_abertas", { uf: "SP", modalidade: "pregão eletrônico", limite: 2 });
await chamar("buscar_licitacoes_abertas", { limite: 1 });
await chamar("buscar_licitacoes_abertas", { uf: "MG", texto: "merenda", limite: 2, maxPaginas: 3 });
const pub = await chamar("buscar_licitacoes_publicadas", { de: "2026-11-02", ate: "2026-11-03", modalidade: 6, uf: "RJ", limite: 1 });
const id = pub?.licitacoes?.[0]?.id ?? abertas?.licitacoes?.[0]?.id;
await chamar("detalhar_licitacao", { licitacao: id });
await chamar("listar_itens", { licitacao: id, limite: 3 });
await chamar("resultados_licitacao", { licitacao: id, maxItens: 2 });
await chamar("listar_arquivos", { licitacao: id });
await chamar("buscar_atas", { de: "2026-11-20", ate: "2026-11-27", limite: 2 });
await chamar("detalhar_licitacao", { licitacao: "nada" });
await client.close();
