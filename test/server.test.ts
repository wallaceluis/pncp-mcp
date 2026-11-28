import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PncpClient } from "pncp-client";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createServer, VERSION } from "../src/index.js";
import { diaBrt } from "../src/format.js";
import { rawAta, rawContratacao, rawItem, rawResultado } from "./fixtures/pncp.js";
import { empty, json, mockFetch, urlOf } from "./helpers.js";

type Fetch = ReturnType<typeof mockFetch>;

async function conectar(f: Fetch) {
  const server = createServer({ client: new PncpClient({ fetch: f as unknown as typeof fetch, retries: 0 }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "teste", version: "0" });
  await client.connect(b);
  return client;
}

async function chamar(f: Fetch, name: string, args: Record<string, unknown>) {
  const client = await conectar(f);
  const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  await client.close();
  const text = r.content[0]!.text;
  return { isError: r.isError ?? false, text, dados: r.isError ? null : JSON.parse(text) };
}

const pagina = (data: unknown[], totalPaginas = 1, totalRegistros = data.length) => json({ data, totalPaginas, totalRegistros });

describe("servidor", () => {
  it("declara as ferramentas como somente leitura", async () => {
    const client = await conectar(mockFetch(empty));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "buscar_atas",
      "buscar_licitacoes_abertas",
      "buscar_licitacoes_publicadas",
      "detalhar_licitacao",
      "listar_arquivos",
      "listar_itens",
      "resultados_licitacao",
    ]);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
    expect(client.getServerVersion()).toMatchObject({ name: "pncp", version: VERSION });
    await client.close();
  });

  it("usa a versão do package.json", () => {
    expect(VERSION).toBe(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  });
});

describe("buscar_licitacoes_abertas", () => {
  it("monta a consulta e devolve registros compactos no horário de Brasília", async () => {
    const f = mockFetch(() =>
      pagina([rawContratacao(), rawContratacao({ numeroControlePNCP: "00394718000100-1-000022/2026", sequencialCompra: 22, informacaoComplementar: "-" })], 5, 47),
    );
    const r = await chamar(f, "buscar_licitacoes_abertas", { modalidade: "pregão eletrônico", uf: "sp", limite: 1 });

    const url = urlOf(f);
    expect(url.pathname).toBe("/api/consulta/v1/contratacoes/proposta");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      dataFinal: diaBrt(30).replace(/-/g, ""),
      codigoModalidadeContratacao: "6",
      uf: "SP",
      pagina: "1",
      tamanhoPagina: "10",
    });
    expect(r.dados).toEqual({
      totalRegistros: 47,
      pagina: 1,
      totalPaginas: 5,
      licitacoes: [
        {
          id: "00394718000100-1-000021/2026",
          objeto: "Contratação de empresa para prestação de serviços de limpeza e conservação predial",
          orgao: "MUNICIPIO DE CAMPINAS",
          unidade: "Secretaria de Administração",
          municipio: "Campinas",
          uf: "SP",
          modalidade: "Pregão - Eletrônico",
          situacao: "Divulgada no PNCP",
          numeroCompra: "12/2026",
          processo: "2026.001",
          valorEstimado: 250000.5,
          registroDePreco: false,
          aberturaPropostas: "2026-10-10T08:00-03:00",
          encerramentoPropostas: "2026-10-25T09:30-03:00",
          publicacao: "2026-10-09T14:12-03:00",
          informacaoComplementar: "Inclui fornecimento de material de limpeza",
          link: "https://pncp.gov.br/app/editais/00394718000100/2026/21",
          sistemaOrigem: "https://compras.exemplo.gov.br/12-2026",
        },
      ],
    });
  });

  it("filtra por texto percorrendo as páginas até o limite", async () => {
    const f = mockFetch((url) => {
      const p = Number(url.searchParams.get("pagina"));
      const objeto = p === 2 ? "Aquisição de GÊNEROS alimentícios para merenda escolar" : "Serviços de limpeza";
      return pagina([rawContratacao({ numeroControlePNCP: `00394718000100-1-00000${p}/2026`, sequencialCompra: p, objetoCompra: objeto })], 4);
    });
    const r = await chamar(f, "buscar_licitacoes_abertas", { texto: "generos merenda", limite: 1, ate: "2026-12-31" });

    expect(f).toHaveBeenCalledTimes(2);
    expect(urlOf(f).searchParams.get("tamanhoPagina")).toBe("50");
    expect(urlOf(f).searchParams.get("dataFinal")).toBe("20261231");
    expect(r.dados).toMatchObject({ encontradas: 1, registrosLidos: 2, buscaCompleta: false });
    expect(r.dados.licitacoes[0].id).toBe("00394718000100-1-000002/2026");
  });

  it("diz quando a busca por texto leu tudo", async () => {
    const f = mockFetch(() => pagina([rawContratacao()], 1));
    const r = await chamar(f, "buscar_licitacoes_abertas", { texto: "merenda" });
    expect(r.dados).toEqual({ encontradas: 0, registrosLidos: 1, buscaCompleta: true, licitacoes: [] });
  });

  it("recusa modalidade inexistente sem chamar a API", async () => {
    const f = mockFetch(empty);
    const r = await chamar(f, "buscar_licitacoes_abertas", { modalidade: "leilão de carros" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("6 = Pregão eletrônico");
    expect(f).not.toHaveBeenCalled();
  });

  it("converte erro da API em resposta de erro", async () => {
    const r = await chamar(mockFetch(() => json({ message: "fora do ar" }, 500)), "buscar_licitacoes_abertas", {});
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain("HTTP 500");
    expect(r.text).toContain("fora do ar");
  });
});

describe("buscar_licitacoes_publicadas", () => {
  it("exige modalidade e período", async () => {
    const f = mockFetch(empty);
    const r = await chamar(f, "buscar_licitacoes_publicadas", { de: "2026-11-01", ate: "2026-11-02" });
    expect(r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("consulta por período", async () => {
    const f = mockFetch(() => pagina([rawContratacao({ valorTotalEstimado: 0 })]));
    const r = await chamar(f, "buscar_licitacoes_publicadas", { de: "2026-11-01", ate: "2026-11-02", modalidade: 8, cnpj: "00.394.718/0001-00" });
    const url = urlOf(f);
    expect(url.pathname).toBe("/api/consulta/v1/contratacoes/publicacao");
    expect(url.searchParams.get("dataInicial")).toBe("20261101");
    expect(url.searchParams.get("cnpj")).toBe("00394718000100");
    expect(r.dados.licitacoes[0]).not.toHaveProperty("valorEstimado");
  });
});

describe("licitação", () => {
  const link = "https://pncp.gov.br/app/editais/00394718000100/2026/21";

  it("detalha pelo link do edital", async () => {
    const f = mockFetch(() => json(rawContratacao()));
    const r = await chamar(f, "detalhar_licitacao", { licitacao: link });
    expect(urlOf(f).pathname).toMatch(/\/v1\/orgaos\/00394718000100\/compras\/2026\/21$/);
    expect(r.dados.id).toBe("00394718000100-1-000021/2026");
  });

  it("avisa quando não existe", async () => {
    const r = await chamar(mockFetch(() => json({}, 404)), "detalhar_licitacao", { licitacao: link });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("não encontrada");
  });

  it("recusa referência que não reconhece", async () => {
    const f = mockFetch(empty);
    const r = await chamar(f, "listar_itens", { licitacao: "pregão 12" });
    expect(r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("lista itens filtrando pela descrição", async () => {
    const f = mockFetch((url) =>
      url.searchParams.get("pagina") === "1"
        ? json([rawItem(1, { descricao: "Papel A4" }), rawItem(2, { descricao: "Caneta azul", orcamentoSigiloso: true, valorUnitarioEstimado: 0 })])
        : json([]),
    );
    const r = await chamar(f, "listar_itens", { licitacao: "00394718000100/2026/21", texto: "caneta" });
    expect(r.dados).toEqual({
      quantidade: 1,
      todosLidos: true,
      itens: [
        expect.objectContaining({ numero: 2, descricao: "Caneta azul", orcamentoSigiloso: true, temResultado: false }),
      ],
    });
    expect(r.dados.itens[0]).not.toHaveProperty("valorUnitarioEstimado");
  });

  it("traz os vencedores dos itens com resultado, com CPF mascarado", async () => {
    const f = mockFetch((url) => {
      if (url.pathname.endsWith("/resultados")) {
        return json([rawResultado({ numeroItem: 2, niFornecedor: "12345678901", tipoPessoa: "PF", nomeRazaoSocialFornecedor: "FULANO DE TAL" })]);
      }
      return url.searchParams.get("pagina") === "1" ? json([rawItem(1), rawItem(2, { temResultado: true })]) : json([]);
    });
    const r = await chamar(f, "resultados_licitacao", { licitacao: "00394718000100-1-000021/2026" });
    expect(r.dados).toEqual({
      itensComResultado: 1,
      todosLidos: true,
      itens: [
        {
          numero: 2,
          descricao: "Item 2",
          quantidade: 10,
          resultados: [
            expect.objectContaining({ numeroItem: 2, fornecedor: "FULANO DE TAL", documento: "***.456.789-**", valorUnitarioHomologado: 20 }),
          ],
        },
      ],
    });
  });

  it("consulta o resultado de um item só", async () => {
    const f = mockFetch(() => json([rawResultado()]));
    const r = await chamar(f, "resultados_licitacao", { licitacao: link, numeroItem: 1 });
    expect(urlOf(f).pathname).toMatch(/\/itens\/1\/resultados$/);
    expect(r.dados.resultados[0]).toMatchObject({ fornecedor: "EMPRESA EXEMPLO LTDA", documento: "12345678000199", data: "2026-11-01T10:00-03:00" });
  });

  it("lista os arquivos", async () => {
    const f = mockFetch(() => json([{ sequencialDocumento: 1, titulo: "Edital", tipoDocumentoNome: "Edital", url: "https://x/1" }]));
    const r = await chamar(f, "listar_arquivos", { licitacao: link });
    expect(r.dados).toEqual({ quantidade: 1, arquivos: [{ titulo: "Edital", tipo: "Edital", url: "https://x/1" }] });
  });
});

describe("buscar_atas", () => {
  it("busca por vigência", async () => {
    const f = mockFetch(() => pagina([rawAta()], 1));
    const r = await chamar(f, "buscar_atas", { de: "2026-11-01", ate: "2026-11-30", limite: 5 });
    const url = urlOf(f);
    expect(url.pathname).toBe("/api/consulta/v1/atas");
    expect(url.searchParams.get("dataFinal")).toBe("20261130");
    expect(r.dados.atas[0]).toMatchObject({
      id: "00394718000100-1-000021/2026-000001",
      objeto: "Registro de preços para material de limpeza",
      permiteAdesao: true,
      licitacao: "00394718000100-1-000021/2026",
    });
  });

  it("recusa data em outro formato", async () => {
    const f = mockFetch(empty);
    const r = await chamar(f, "buscar_atas", { de: "01/11/2026", ate: "2026-11-30" });
    expect(r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
});
