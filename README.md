# pncp-mcp

Servidor [MCP](https://modelcontextprotocol.io) para a [API pública do PNCP](https://pncp.gov.br/api/consulta/swagger-ui/index.html) (Portal Nacional de Contratações Públicas). Com ele, Claude, Cursor, VS Code e outros assistentes de IA consultam licitações do Brasil inteiro: propostas abertas, publicações por período, itens, vencedores, editais e atas de registro de preço.

Exemplos do que dá para pedir:

- "Quais pregões eletrônicos de material de limpeza estão abertos em SP?"
- "Detalhe a licitação 00394718000100-1-000021/2026 e liste os itens."
- "Quem ganhou cada item dessa licitação e por quanto?"
- "Ache atas vigentes de medicamentos que aceitam adesão."

Não precisa de chave de API. Usa o pacote [pncp-client](https://www.npmjs.com/package/pncp-client), com timeout e retry automático quando a API devolve 429 ou 5xx.

> Projeto independente, sem vínculo com o Governo Federal.

## Instalação

Precisa de Node.js 20 ou mais novo. O assistente executa o servidor com `npx`, então não é preciso instalar nada antes.

### Claude Code

```sh
claude mcp add pncp -- npx -y pncp-mcp
```

### Claude Desktop

Em **Configurações → Desenvolvedor → Editar configuração**, acrescente ao `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pncp": {
      "command": "npx",
      "args": ["-y", "pncp-mcp"]
    }
  }
}
```

### Cursor, VS Code e outros

Use a mesma configuração: comando `npx` com os argumentos `-y pncp-mcp`, transporte stdio. No Cursor, o arquivo é `~/.cursor/mcp.json` (mesmo formato do Claude Desktop). No VS Code, o arquivo é `.vscode/mcp.json`:

```json
{
  "servers": {
    "pncp": { "type": "stdio", "command": "npx", "args": ["-y", "pncp-mcp"] }
  }
}
```

## Ferramentas

| Ferramenta | O que faz |
| --- | --- |
| `buscar_licitacoes_abertas` | Licitações recebendo propostas, com encerramento até uma data (padrão: próximos 30 dias). Filtros: modalidade, UF, município (IBGE), CNPJ do órgão e texto do objeto. |
| `buscar_licitacoes_publicadas` | Contratações publicadas num período, de uma modalidade, incluindo as encerradas, dispensas e inexigibilidades. Mesmos filtros. |
| `detalhar_licitacao` | Dados completos de uma licitação e o link do edital. |
| `listar_itens` | Itens com descrição, quantidade, unidade e valor estimado. Filtro por texto. |
| `resultados_licitacao` | Fornecedores vencedores e valores homologados, de um item ou de todos os que já têm resultado. |
| `listar_arquivos` | Edital, termo de referência e anexos, com o link para baixar. |
| `buscar_atas` | Atas de registro de preço vigentes num período, com indicação de adesão. Filtros: CNPJ e texto do objeto. |

Uma licitação pode ser indicada pelo número de controle do PNCP (`00394718000100-1-000021/2026`), pelo link do edital (`https://pncp.gov.br/app/editais/00394718000100/2026/21`) ou por `CNPJ/ANO/SEQUENCIAL`.

A modalidade aceita o código ou o nome: `6`, `"pregão eletrônico"`, `"dispensa"`.

Os horários vêm no fuso de Brasília (`2026-12-08T10:00-03:00`) e os valores em reais. Campos vazios são omitidos para economizar contexto. CPF de fornecedor pessoa física aparece mascarado (`***.456.789-**`).

### Busca por texto

A API do PNCP não busca por palavra. Quando a ferramenta recebe `texto`, o servidor percorre as páginas (até `maxPaginas`, 10 por padrão, com 50 registros cada) e filtra pelo objeto, sem diferenciar acentos e maiúsculas. Todas as palavras precisam aparecer. A resposta informa quantos registros foram lidos e se a busca chegou ao fim (`buscaCompleta`).

Combine o texto com UF, modalidade ou CNPJ para reduzir o volume: sem filtros há dezenas de milhares de licitações abertas.

## Configuração

Variáveis de ambiente opcionais:

| Variável | Padrão | |
| --- | --- | --- |
| `PNCP_TIMEOUT_MS` | `30000` | Timeout de cada requisição. A consulta de atas usa 90 s. |
| `PNCP_RETRIES` | `3` | Novas tentativas em 429, 5xx, timeout e erro de rede. |

No Claude Desktop, coloque as variáveis em `"env": { "PNCP_RETRIES": "5" }` ao lado de `args`.

## Uso como biblioteca

Para embutir o servidor em outra aplicação ou usar outro transporte:

```ts
import { createServer } from "pncp-mcp";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = createServer({ clientOptions: { timeoutMs: 60_000 } });
await server.connect(new StdioServerTransport());
```

`createServer` aceita `client` (uma instância de `PncpClient`) ou `clientOptions` (as opções do `pncp-client`).

## Desenvolvimento

```sh
npm install
npm test          # vitest, sem acesso à rede
npm run check     # typecheck + testes + build + handshake MCP do binário
node scripts/live.mjs   # chama a API real por todas as ferramentas
```

Para testar no [MCP Inspector](https://github.com/modelcontextprotocol/inspector): `npm run build && npx @modelcontextprotocol/inspector node dist/cli.js`.

## Licença

[MIT](LICENSE)
