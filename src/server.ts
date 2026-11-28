import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PncpClient, PncpError, type CompraRef, type PncpClientOptions } from "pncp-client";
import { z } from "zod";
import * as fmt from "./format.js";

export const VERSION = "0.1.0";

export interface ServerOptions {
  /** Cliente do PNCP a usar. Padrão: `new PncpClient(clientOptions)`. */
  client?: PncpClient;
  /** Opções do cliente quando `client` não é passado. */
  clientOptions?: PncpClientOptions;
}

const data = (descricao: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "use AAAA-MM-DD")
    .describe(`${descricao} (AAAA-MM-DD)`);

const licitacao = z
  .string()
  .min(1)
  .describe(
    'Licitação: número de controle do PNCP ("00394718000100-1-000021/2026"), link do edital no PNCP ou "CNPJ/ANO/SEQUENCIAL"',
  );

const modalidade = z.union([z.number().int(), z.string()]);

const uf = z
  .string()
  .regex(/^[A-Za-z]{2}$/, "sigla da UF, ex.: SP")
  .transform((s) => s.toUpperCase())
  .describe("Sigla da UF, ex.: SP");

const cnpj = z
  .string()
  .transform((s) => s.replace(/\D/g, ""))
  .pipe(z.string().length(14, "CNPJ com 14 dígitos"))
  .describe("CNPJ do órgão (com ou sem pontuação)");

const texto = z
  .string()
  .min(2)
  .describe("Palavras que devem aparecer no objeto (sem diferenciar acento e maiúsculas). A API não busca por texto: o servidor percorre as páginas e filtra.");

const limite = (padrao: number, max: number) =>
  z.number().int().min(1).max(max).default(padrao).describe(`Quantos registros devolver (padrão ${padrao}, máximo ${max})`);

const LEITURA = { readOnlyHint: true, openWorldHint: true, idempotentHint: true } as const;

/** Resposta JSON para o modelo. */
const json = (valor: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(valor, null, 2) }] });

const falha = (mensagem: string): CallToolResult => ({ content: [{ type: "text", text: mensagem }], isError: true });

function erroParaResultado(err: unknown): CallToolResult {
  if (err instanceof PncpError) {
    const corpo = err.body ? `: ${err.body.slice(0, 300)}` : "";
    const quem = err.status === null ? "sem resposta (rede ou timeout)" : `HTTP ${err.status}`;
    return falha(`A API do PNCP falhou (${quem})${corpo}`);
  }
  if (err instanceof RangeError) return falha(`Parâmetro inválido: ${err.message}`);
  throw err;
}

class EntradaInvalida extends Error {}

function exigirLicitacao(ref: string): CompraRef {
  const c = fmt.lerLicitacao(ref);
  if (!c) throw new EntradaInvalida(`Não reconheci a licitação "${ref}". Use o número de controle do PNCP (ex.: 00394718000100-1-000021/2026) ou CNPJ/ANO/SEQUENCIAL.`);
  return c;
}

function exigirModalidade(valor: number | string): number {
  const m = fmt.lerModalidade(valor);
  if (m === null) throw new EntradaInvalida(`Modalidade "${valor}" não existe. Opções: ${fmt.listaModalidades()}.`);
  return m;
}

/** Executa a ferramenta convertendo erros esperados em resposta de erro para o modelo. */
async function executar(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return json(await fn());
  } catch (err) {
    if (err instanceof EntradaInvalida) return falha(err.message);
    return erroParaResultado(err);
  }
}

/**
 * Percorre um iterador do PNCP filtrando por texto até achar `limite` registros ou
 * esgotar `maxPaginas`. Devolve também quantos registros foram lidos.
 */
async function filtrar<T>(iter: AsyncIterable<T>, aceita: (x: T) => boolean, limite: number) {
  const achados: T[] = [];
  let lidos = 0;
  for await (const x of iter) {
    lidos++;
    if (aceita(x)) {
      achados.push(x);
      if (achados.length >= limite) return { achados, lidos, completo: false };
    }
  }
  return { achados, lidos, completo: true };
}

const TAMANHO_BUSCA = 50;
/** A consulta de atas por vigência costuma passar de 30 s. */
const TIMEOUT_ATAS = 90_000;

export function createServer(options: ServerOptions = {}): McpServer {
  const pncp = options.client ?? new PncpClient({ userAgent: `pncp-mcp/${VERSION}`, ...options.clientOptions });
  const server = new McpServer(
    { name: "pncp", title: "PNCP", version: VERSION },
    {
      instructions:
        "Consulta a API pública do PNCP (Portal Nacional de Contratações Públicas), onde órgãos públicos do Brasil publicam licitações, contratações diretas, itens, resultados e atas de registro de preço. " +
        "Fluxo comum: buscar_licitacoes_abertas ou buscar_licitacoes_publicadas → detalhar_licitacao → listar_itens / listar_arquivos / resultados_licitacao. " +
        "Valores em reais. Horários no fuso de Brasília. A API não tem busca por texto: o parâmetro `texto` filtra as páginas lidas.",
    },
  );

  server.registerTool(
    "buscar_licitacoes_abertas",
    {
      title: "Licitações com propostas abertas",
      description:
        "Licitações que estão recebendo propostas agora, com encerramento até `ate`. Filtre por UF, município, órgão, modalidade e palavras do objeto. " +
        `Modalidades: ${fmt.listaModalidades()}.`,
      inputSchema: {
        ate: data("Encerramento das propostas até esta data. Padrão: daqui a 30 dias").optional(),
        modalidade: modalidade.optional().describe("Código ou nome da modalidade, ex.: 6 ou \"pregão eletrônico\""),
        uf: uf.optional(),
        codigoMunicipioIbge: z.string().regex(/^\d{7}$/).optional().describe("Código IBGE do município (7 dígitos)"),
        cnpj: cnpj.optional(),
        texto: texto.optional(),
        limite: limite(20, 50),
        pagina: z.number().int().min(1).default(1).describe("Página (só quando não há `texto`)"),
        maxPaginas: z.number().int().min(1).max(20).default(10).describe("Com `texto`: quantas páginas de 50 percorrer no máximo"),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const params = {
          dataFinal: args.ate ?? fmt.diaBrt(30),
          ...(args.modalidade !== undefined && { modalidade: exigirModalidade(args.modalidade) }),
          ...(args.uf && { uf: args.uf }),
          ...(args.codigoMunicipioIbge && { codigoMunicipioIbge: args.codigoMunicipioIbge }),
          ...(args.cnpj && { cnpj: args.cnpj }),
        };
        if (args.texto) {
          const termo = args.texto;
          const r = await filtrar(
            pncp.iterarPropostasAbertas({ ...params, tamanhoPagina: TAMANHO_BUSCA }, { maxPaginas: args.maxPaginas }),
            (c) => fmt.contemTermos(`${c.objeto} ${c.informacaoComplementar ?? ""}`, termo),
            args.limite,
          );
          return {
            encontradas: r.achados.length,
            registrosLidos: r.lidos,
            buscaCompleta: r.completo && r.lidos < args.maxPaginas * TAMANHO_BUSCA,
            licitacoes: r.achados.map(fmt.contratacao),
          };
        }
        const pagina = await pncp.propostasAbertas({ ...params, pagina: args.pagina, tamanhoPagina: Math.max(10, args.limite) });
        return {
          totalRegistros: pagina.totalRegistros,
          pagina: pagina.pagina,
          totalPaginas: pagina.totalPaginas,
          licitacoes: pagina.dados.slice(0, args.limite).map(fmt.contratacao),
        };
      }),
  );

  server.registerTool(
    "buscar_licitacoes_publicadas",
    {
      title: "Licitações publicadas num período",
      description:
        "Contratações (licitações, dispensas, inexigibilidades...) publicadas no PNCP entre duas datas, de uma modalidade. Inclui as já encerradas. " +
        `Modalidades: ${fmt.listaModalidades()}.`,
      inputSchema: {
        de: data("Publicadas a partir de"),
        ate: data("Publicadas até"),
        modalidade: modalidade.describe("Código ou nome da modalidade (a API exige uma), ex.: 8 ou \"dispensa\""),
        uf: uf.optional(),
        codigoMunicipioIbge: z.string().regex(/^\d{7}$/).optional().describe("Código IBGE do município (7 dígitos)"),
        cnpj: cnpj.optional(),
        texto: texto.optional(),
        limite: limite(20, 50),
        pagina: z.number().int().min(1).default(1).describe("Página (só quando não há `texto`)"),
        maxPaginas: z.number().int().min(1).max(20).default(10).describe("Com `texto`: quantas páginas de 50 percorrer no máximo"),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const params = {
          dataInicial: args.de,
          dataFinal: args.ate,
          modalidade: exigirModalidade(args.modalidade),
          ...(args.uf && { uf: args.uf }),
          ...(args.codigoMunicipioIbge && { codigoMunicipioIbge: args.codigoMunicipioIbge }),
          ...(args.cnpj && { cnpj: args.cnpj }),
        };
        if (args.texto) {
          const termo = args.texto;
          const r = await filtrar(
            pncp.iterarPublicacoes({ ...params, tamanhoPagina: TAMANHO_BUSCA }, { maxPaginas: args.maxPaginas }),
            (c) => fmt.contemTermos(`${c.objeto} ${c.informacaoComplementar ?? ""}`, termo),
            args.limite,
          );
          return {
            encontradas: r.achados.length,
            registrosLidos: r.lidos,
            buscaCompleta: r.completo && r.lidos < args.maxPaginas * TAMANHO_BUSCA,
            licitacoes: r.achados.map(fmt.contratacao),
          };
        }
        const pagina = await pncp.publicacoes({ ...params, pagina: args.pagina, tamanhoPagina: Math.max(10, args.limite) });
        return {
          totalRegistros: pagina.totalRegistros,
          pagina: pagina.pagina,
          totalPaginas: pagina.totalPaginas,
          licitacoes: pagina.dados.slice(0, args.limite).map(fmt.contratacao),
        };
      }),
  );

  server.registerTool(
    "detalhar_licitacao",
    {
      title: "Detalhes de uma licitação",
      description: "Dados completos de uma licitação: objeto, órgão, valores, datas, situação e link do edital.",
      inputSchema: { licitacao },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const c = await pncp.contratacao(exigirLicitacao(args.licitacao));
        if (!c) throw new EntradaInvalida(`Licitação ${args.licitacao} não encontrada no PNCP.`);
        return fmt.contratacao(c);
      }),
  );

  server.registerTool(
    "listar_itens",
    {
      title: "Itens de uma licitação",
      description: "Itens de uma licitação: descrição, quantidade, unidade e valor estimado. Indica quais já têm resultado.",
      inputSchema: { licitacao, texto: texto.describe("Palavras que devem aparecer na descrição do item").optional(), limite: limite(100, 500) },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const c = exigirLicitacao(args.licitacao);
        const termo = args.texto;
        const r = await filtrar(pncp.iterarItens(c), (i) => !termo || fmt.contemTermos(i.descricao, termo), args.limite);
        return { quantidade: r.achados.length, todosLidos: r.completo, itens: r.achados.map(fmt.item) };
      }),
  );

  server.registerTool(
    "resultados_licitacao",
    {
      title: "Vencedores e valores homologados",
      description:
        "Fornecedores vencedores e valores homologados dos itens de uma licitação. Passe `numeroItem` para um item só; sem ele, percorre os itens que já têm resultado. CPF de pessoa física vem mascarado.",
      inputSchema: {
        licitacao,
        numeroItem: z.number().int().min(1).optional().describe("Número do item"),
        maxItens: z.number().int().min(1).max(200).default(50).describe("Sem `numeroItem`: quantos itens com resultado consultar no máximo (padrão 50)"),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const c = exigirLicitacao(args.licitacao);
        if (args.numeroItem !== undefined) {
          const resultados = await pncp.resultados(c, args.numeroItem);
          return { numeroItem: args.numeroItem, resultados: resultados.map(fmt.resultado) };
        }
        const itens: unknown[] = [];
        let completo = true;
        for await (const { item, resultados } of pncp.iterarResultados(c)) {
          if (itens.length >= args.maxItens) {
            completo = false;
            break;
          }
          itens.push({ numero: item.numero, descricao: item.descricao, quantidade: item.quantidade, resultados: resultados.map(fmt.resultado) });
        }
        return { itensComResultado: itens.length, todosLidos: completo, itens };
      }),
  );

  server.registerTool(
    "listar_arquivos",
    {
      title: "Arquivos de uma licitação",
      description: "Edital, termo de referência, anexos e demais arquivos publicados na licitação, com o link para baixar.",
      inputSchema: { licitacao },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const arquivos = await pncp.arquivos(exigirLicitacao(args.licitacao));
        return { quantidade: arquivos.length, arquivos: arquivos.map(fmt.arquivo) };
      }),
  );

  server.registerTool(
    "buscar_atas",
    {
      title: "Atas de registro de preço",
      description:
        "Atas de registro de preço com vigência no período. Útil para achar atas que aceitam adesão (\"carona\"). Filtre por órgão (CNPJ) e palavras do objeto.",
      inputSchema: {
        de: data("Vigência a partir de"),
        ate: data("Vigência até"),
        cnpj: cnpj.optional(),
        texto: texto.optional(),
        limite: limite(20, 50),
        pagina: z.number().int().min(1).default(1).describe("Página (só quando não há `texto`)"),
        maxPaginas: z.number().int().min(1).max(20).default(5).describe("Com `texto`: quantas páginas de 100 percorrer no máximo"),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const params = { dataInicial: args.de, dataFinal: args.ate, ...(args.cnpj && { cnpj: args.cnpj }) };
        if (args.texto) {
          const termo = args.texto;
          const r = await filtrar(
            pncp.iterarAtas({ ...params, tamanhoPagina: 100 }, { maxPaginas: args.maxPaginas, timeoutMs: TIMEOUT_ATAS }),
            (a) => fmt.contemTermos(a.objeto, termo),
            args.limite,
          );
          return { encontradas: r.achados.length, registrosLidos: r.lidos, buscaCompleta: r.completo && r.lidos < args.maxPaginas * 100, atas: r.achados.map(fmt.ata) };
        }
        const pagina = await pncp.atas({ ...params, pagina: args.pagina, tamanhoPagina: Math.max(10, args.limite) }, { timeoutMs: TIMEOUT_ATAS });
        return {
          totalRegistros: pagina.totalRegistros,
          pagina: pagina.pagina,
          totalPaginas: pagina.totalPaginas,
          atas: pagina.dados.slice(0, args.limite).map(fmt.ata),
        };
      }),
  );

  return server;
}
