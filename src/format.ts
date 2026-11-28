import { MODALIDADES, linkEdital, parseNumeroControle, type Arquivo, type Ata, type CompraRef, type Contratacao, type Item, type Resultado } from "pncp-client";

/** Remove acentos, caixa e espaços repetidos. */
export const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Todas as palavras do termo aparecem no texto (sem acento, sem caixa). */
export function contemTermos(texto: string, termo: string): boolean {
  const alvo = normalizar(texto);
  return normalizar(termo)
    .split(" ")
    .filter(Boolean)
    .every((p) => alvo.includes(p));
}

/** Data de hoje (AAAA-MM-DD) no horário de Brasília, somando `dias`. */
export function diaBrt(dias = 0, agora = Date.now()): string {
  return new Date(agora - 3 * 3_600_000 + dias * 86_400_000).toISOString().slice(0, 10);
}

/** ISO UTC → "2026-12-01T10:00-03:00" (horário de Brasília, que é o que o usuário espera ler). */
export function horaBrt(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return `${new Date(ms - 3 * 3_600_000).toISOString().slice(0, 16)}-03:00`;
}

/**
 * Aceita o número de controle do PNCP ("00394718000100-1-000021/2026"), o link do edital
 * ("https://pncp.gov.br/app/editais/00394718000100/2026/21") ou "CNPJ/ANO/SEQUENCIAL".
 */
export function lerLicitacao(ref: string): CompraRef | null {
  const texto = ref.trim();
  const porControle = parseNumeroControle(texto);
  if (porControle) return porControle;
  const m = /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})\D+(\d{4})\D+0*(\d+)\s*$/.exec(texto);
  if (!m) return null;
  const cnpj = m[1]!.replace(/\D/g, "");
  if (cnpj.length !== 14) return null;
  return { cnpj, ano: Number(m[2]), sequencial: Number(m[3]) };
}

const NOMES_MODALIDADE = Object.entries(MODALIDADES).map(([id, nome]) => [Number(id), normalizar(nome)] as const);

/** Código da modalidade a partir do número (6) ou do nome ("pregão eletrônico", "pregao_eletronico"). */
export function lerModalidade(valor: number | string): number | null {
  if (typeof valor === "number") return MODALIDADES[valor as keyof typeof MODALIDADES] ? valor : null;
  const t = normalizar(valor.replace(/[_-]/g, " "));
  if (/^\d+$/.test(t)) return lerModalidade(Number(t));
  const exata = NOMES_MODALIDADE.find(([, nome]) => nome === t);
  if (exata) return exata[0];
  const parcial = NOMES_MODALIDADE.filter(([, nome]) => nome.includes(t));
  return parcial.length === 1 ? parcial[0]![0] : null;
}

export const listaModalidades = () =>
  Object.entries(MODALIDADES)
    .map(([id, nome]) => `${id} = ${nome}`)
    .join(", ");

/** Tira campos nulos/vazios para economizar contexto do modelo. */
export function compactar<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === "") continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export const contratacao = (c: Contratacao) =>
  compactar({
    id: c.id,
    objeto: c.objeto,
    orgao: c.orgao,
    unidade: c.unidade,
    municipio: c.municipio,
    uf: c.uf,
    modalidade: c.modalidadeNome,
    situacao: c.situacao,
    numeroCompra: c.numeroCompra,
    processo: c.processo,
    // 0 é "não informado" (orçamento sigiloso ou não preenchido).
    valorEstimado: c.valorEstimado || null,
    valorHomologado: c.valorHomologado || null,
    registroDePreco: c.srp,
    aberturaPropostas: horaBrt(c.dataAbertura),
    encerramentoPropostas: horaBrt(c.dataEncerramento),
    publicacao: horaBrt(c.dataPublicacao),
    informacaoComplementar: c.informacaoComplementar && /[\p{L}\p{N}]/u.test(c.informacaoComplementar) ? c.informacaoComplementar : null,
    link: linkEdital(c),
    sistemaOrigem: c.linkSistemaOrigem,
  });

export const item = (i: Item) =>
  compactar({
    numero: i.numero,
    descricao: i.descricao,
    quantidade: i.quantidade,
    unidade: i.unidade,
    valorUnitarioEstimado: i.valorUnitarioEstimado,
    valorTotal: i.valorTotal,
    tipo: i.tipo,
    situacao: i.situacao,
    criterioJulgamento: i.criterioJulgamento,
    orcamentoSigiloso: i.sigiloso || null,
    temResultado: i.temResultado,
  });

/** CPF de pessoa física aparece mascarado (***.456.789-**), como no Portal da Transparência. */
export function mascararDocumento(ni: string | null, tipoPessoa: string | null): string | null {
  if (!ni) return null;
  const digitos = ni.replace(/\D/g, "");
  if (digitos.length === 11 || tipoPessoa === "PF") {
    return digitos.length === 11 ? `***.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-**` : "***";
  }
  return digitos;
}

export const resultado = (r: Resultado) =>
  compactar({
    numeroItem: r.numeroItem,
    fornecedor: r.nomeFornecedor,
    documento: mascararDocumento(r.niFornecedor, r.tipoPessoa),
    tipoPessoa: r.tipoPessoa,
    porte: r.porteFornecedor,
    quantidadeHomologada: r.quantidadeHomologada,
    valorUnitarioHomologado: r.valorUnitarioHomologado,
    valorTotalHomologado: r.valorTotalHomologado,
    classificacaoSrp: r.ordemClassificacaoSrp,
    situacao: r.situacao,
    data: horaBrt(r.dataResultado),
    cancelado: r.cancelado || null,
  });

export const arquivo = (a: Arquivo) =>
  compactar({
    titulo: a.titulo,
    tipo: a.tipo,
    url: a.url,
    publicacao: horaBrt(a.dataPublicacao),
    ativo: a.ativo ? null : false,
  });

export const ata = (a: Ata) =>
  compactar({
    id: a.id,
    numero: a.numero,
    ano: a.ano,
    objeto: a.objeto,
    orgao: a.orgao,
    unidade: a.unidade,
    cnpj: a.cnpj,
    vigenciaInicio: a.vigenciaInicio,
    vigenciaFim: a.vigenciaFim,
    assinatura: a.dataAssinatura,
    cancelada: a.cancelada || null,
    permiteAdesao: a.adesao,
    licitacao: a.compraId,
  });
