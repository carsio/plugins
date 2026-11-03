# plugins

Marketplace público de plugins para **Cursor**, **Claude Code** e **Bithub**.

O catálogo vive em três manifests na raiz do repositório. Mantenha os arrays `plugins` alinhados ao adicionar um plugin novo.

| Produto | Manifesto |
| --- | --- |
| Cursor | [`.cursor-plugin/marketplace.json`](.cursor-plugin/marketplace.json) |
| Claude Code | [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) |
| Bithub | [`.bithub-plugin/marketplace.json`](.bithub-plugin/marketplace.json) |

Cada plugin fica em `plugins/<nome>` e precisa de um manifesto próprio (`.cursor-plugin/plugin.json`, `.claude-plugin/plugin.json` e/ou `.bithub-plugin/plugin.json`), além dos recursos em `skills/`, `commands/`, `agents/`, `rules/`, `hooks/` e `mcp.json` quando existirem.

## Plugins

- **Sharingan** — cataloga, replica e transplanta funcionalidades de um projeto autorizado, com skills especializadas, subagentes e comandos `$sharingan`.
- **Não grita** — impede que o agente assine commits, merge requests ou qualquer texto com o próprio nome, ou mencione uso de IA.
- **Estou cansado, chefe** — toca o áudio e chama o subagente John Coffey quando o uso está alto, a cota perto do fim ou o contexto perto do limite. Não dispara se a cota já acabou.
- **FeedbackBoard** — sobe o MCP remoto do FeedbackBoard; pede o token MCP na instalação (`userConfig`) e expõe as tools da fila de feedbacks.
- **Sem Rodeios** — comandos rápidos para ajustar tamanho (curto/longo) e tom (técnico, negócio, didático, apenas código) da resposta, eliminando enrolação.
- **Run, Forrest, Run!** — analisa o projeto, verifica dependências, diagnostica e configura a máquina do usuário, recomenda ajustes e instala tudo para rodar o projeto com gate obrigatório de confirmação.
- **Mãozinha** — oferece controle local do computador ao agente, com acessibilidade, mouse, teclado e capturas de tela. Suporte inicial a macOS; adaptadores separados para expansão futura.

## Como adicionar este marketplace

**Cursor** — em Customize, adicione `https://github.com/carsio/plugins`.

**Claude Code**

```text
/plugin marketplace add https://github.com/carsio/plugins.git
```

**Bithub** — em Personalizar › Explorar, importe a mesma URL do repositório.

## Estrutura

```text
.cursor-plugin/marketplace.json
.claude-plugin/marketplace.json
.bithub-plugin/marketplace.json
plugins/
  <plugin>/
    .cursor-plugin/plugin.json
    .claude-plugin/plugin.json
    .bithub-plugin/plugin.json
    skills/
    commands/
    agents/
    rules/
    hooks/
    mcp.json
```
