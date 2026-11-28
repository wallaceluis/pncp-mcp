import { describe, expect, it } from "vitest";
import { contemTermos, diaBrt, horaBrt, lerLicitacao, lerModalidade, mascararDocumento } from "../src/format.js";

describe("lerLicitacao", () => {
  const ref = { cnpj: "00394718000100", ano: 2026, sequencial: 21 };

  it.each([
    "00394718000100-1-000021/2026",
    "https://pncp.gov.br/app/editais/00394718000100/2026/21",
    "00394718000100/2026/21",
    "00.394.718/0001-00 2026 000021",
    "00394718000100-2026-21",
  ])("lê %s", (s) => expect(lerLicitacao(s)).toEqual(ref));

  it.each(["", "nada", "123/2026/1", "00394718000100"])("recusa %j", (s) => expect(lerLicitacao(s)).toBeNull());
});

describe("lerModalidade", () => {
  it("aceita código e nome", () => {
    expect(lerModalidade(6)).toBe(6);
    expect(lerModalidade("6")).toBe(6);
    expect(lerModalidade("pregão eletrônico")).toBe(6);
    expect(lerModalidade("pregao_eletronico")).toBe(6);
    expect(lerModalidade("Dispensa")).toBe(8);
    expect(lerModalidade("inexigibilidade")).toBe(9);
  });

  it("recusa o que não existe ou é ambíguo", () => {
    expect(lerModalidade(99)).toBeNull();
    expect(lerModalidade("pregão")).toBeNull();
    expect(lerModalidade("xyz")).toBeNull();
  });
});

describe("texto e datas", () => {
  it("compara sem acento e exige todas as palavras", () => {
    expect(contemTermos("Aquisição de GÊNEROS alimentícios para merenda", "generos merenda")).toBe(true);
    expect(contemTermos("Aquisição de gêneros alimentícios", "generos merenda")).toBe(false);
  });

  it("converte para o horário de Brasília", () => {
    expect(horaBrt("2026-10-25T12:30:00.000Z")).toBe("2026-10-25T09:30-03:00");
    expect(horaBrt(null)).toBeNull();
    expect(diaBrt(0, Date.parse("2026-11-28T02:00:00Z"))).toBe("2026-11-27");
    expect(diaBrt(30, Date.parse("2026-11-28T12:00:00Z"))).toBe("2026-12-28");
  });

  it("mascara CPF e mantém CNPJ", () => {
    expect(mascararDocumento("123.456.789-01", "PF")).toBe("***.456.789-**");
    expect(mascararDocumento("12345678901", null)).toBe("***.456.789-**");
    expect(mascararDocumento("12.345.678/0001-99", "PJ")).toBe("12345678000199");
    expect(mascararDocumento(null, "PF")).toBeNull();
  });
});
