<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.png">
  <img src="docs/images/logo-light.png" alt="Nexo" width="220">
</picture>

<h1>Toda decisão tem uma história.</h1>

O Nexo guarda a história das decisões de produto do seu time: o que mudou, quem aprovou<br>
e <b>por quê</b>, mesmo semanas depois da entrega. Código aberto, no seu servidor.

[Experimentar](#experimentar) · [Usar com o time](#usar-com-o-time) · [Conectar os agentes](#conectar-os-agentes) · [English](README.md)

<a href="https://github.com/carvalhosauro/nexo/actions/workflows/ci.yml"><img src="https://github.com/carvalhosauro/nexo/actions/workflows/ci.yml/badge.svg" alt="CI"></a>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/decision-pt-dark.webp">
  <img src="docs/images/decision-pt-light.webp" alt="Uma decisão no Nexo: como era antes, como é agora, o porquê, as opções descartadas e quem aprovou">
</picture>

## O que ele faz

- **Registra durante o desenvolvimento.** Um plugin para Claude Code e Claude Desktop consulta as
  decisões antes de o agente mexer numa feature, avisa conflitos e propõe o que registrar.
- **Quem aprova é gente.** O agente propõe. Só uma pessoa aprova, no site ou no Google Chat, e cada
  aprovação aponta para o texto exato que ela viu.
- **Nada se perde.** Uma decisão nunca é sobrescrita: ganha uma versão nova ou uma substituta. Quem
  aprovou a antiga precisa concordar com a troca.
- **Mostra o caminho.** Cada decisão conta de onde veio, e uma linha do tempo mostra o que mudou no
  produto, no mês em que foi decidido.
- **Mostra o que falta.** Um mapa das features aponta conflitos, porquês pendentes, áreas paradas e o
  que os agentes usam sem decisão nova.
- **Nunca inventa o motivo.** Quando ninguém sabe o porquê, a decisão diz isso e mostra quem pode
  responder.

Um servidor por organização, hospedado por você. Nenhum modelo de linguagem roda no servidor. A busca
usa palavras e um pequeno modelo local, então nenhum texto vai para outro serviço.

## Veja como chegou até aqui

Cada feature tem a própria linha do tempo: cada escolha, quanto tempo durou e o motivo da troca.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/story-pt-dark.webp">
  <img src="docs/images/story-pt-light.webp" alt="Linha do tempo da feature Cupons: três decisões, cada uma substituindo a anterior, com o motivo da troca">
</picture>

## Saiba o que falta

O mapa mostra quais partes do produto têm decisão vigente e lista o que precisa de alguém: decisões
contestadas, porquês pendentes, aprovações atrasadas e features que os agentes usam sem decisão nova.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/map-pt-dark.webp">
  <img src="docs/images/map-pt-light.webp" alt="Mapa das features por área, ao lado da lista do que falta">
</picture>

## Experimentar

Precisa de Docker. Isto sobe um servidor descartável, onde qualquer e-mail entra.

```sh
docker compose -f docker-compose.try.yml up --build
```

1. Abra <http://localhost:3000> e entre como `you@example.com`, que ali é administrador.
2. Em **Features**, crie uma área, uma parte do produto como `Loja`. Dentro dela, crie uma feature.
3. Escolha **Nova decisão**, preencha, marque você mesmo em **Quem aprova** e salve.
4. Aprove. Ela passa a valer.

O Nexo detecta o idioma do navegador. Alterne entre português e inglês na tela de entrada ou
no menu da conta. A preferência da conta tem prioridade após o login. A exportação em Markdown
usa o idioma da interface e preserva o texto original das decisões. O primeiro início
baixa o modelo de busca (cerca de 130 MB). Até ele chegar, a busca usa só palavras.

Para apagar tudo: `docker compose -f docker-compose.try.yml down -v`.

## Usar com o time

Numa máquina Linux com Docker, com um domínio que aponta para ela:

```sh
./nexo setup --url https://decisoes.example.com --admin voce@example.com
```

Isso monta e inicia o servidor, obtém o certificado HTTPS, liga o backup diário, confere tudo e mostra um link
para o primeiro administrador. Também funciona com Tailscale ou com o seu proxy, e as pessoas podem entrar com
links de uso único ou com o Google Workspace: veja [docs/install.md](docs/install.md) (em inglês).

**Ou peça a um agente.** Abra este repositório com o Claude Code nessa máquina e diga "instale o Nexo para o
meu time". Ele pergunta o endereço e o e-mail do administrador, e faz o resto.

Depois, `./nexo check` diz o que funciona e o próximo passo, e `./nexo update` traz uma versão nova.

## Perfis de acesso

| Perfil        | O que pode                                                                       |
| ------------- | -------------------------------------------------------------------------------- |
| Leitor        | Consulta tudo. Aprova, contesta, explica ou dá ciência só quando alguém o indica |
| Colaborador   | Também registra, edita e substitui decisões                                      |
| Gestor        | Também cria áreas, organiza features e convida leitores e colaboradores          |
| Administrador | Também muda perfis, desativa acessos, oculta textos e exporta                    |

As regras valem igual no site, nos agentes e no Google Chat. Quem entra sem convite recebe o perfil de
`DEFAULT_ROLE`. Com o Google, só contas de
`ALLOWED_DOMAINS` entram, convidadas ou não. Com links, só entra quem foi convidado.

## Conectar os agentes

O próprio servidor entrega o plugin, já com o endereço dele. Ninguém precisa de acesso a este repositório.
Cada pessoa precisa do Node.js 18 ou mais novo e encontra isto pronto em **Primeiros passos**.

**Claude Code.** No terminal:

```sh
claude plugin marketplace add https://decisoes.example.com/plugin.git
claude plugin install decision-tracker@decision-tracker
```

Na primeira vez que precisar do servidor, o agente mostra um link e um código: abra o link, confira o código e
confirme. Depois de atualizar o servidor, `claude plugin marketplace update` traz o plugin novo.

**Claude Desktop.** Baixe `https://decisoes.example.com/nexo.mcpb` e abra com o Claude Desktop. Ele traz as
ferramentas, mas não o aviso de início de sessão que faz o Claude Code consultar sozinho.

O que o agente pode: buscar, ler, propor decisões, substituições e revogações, criar features e
adicionar ligações. O que não pode: aprovar, contestar ou marcar ciência. Não há ferramenta para isso, e
o servidor recusa.

## Importar decisões de cards

Com o conector do Linear (ou de outro gerenciador de cards) ligado no Claude, peça: "importe as decisões
do projeto X". O agente lê descrições e comentários, propõe primeiro as features e depois as decisões, em
lotes de até 10, e só grava o que você confirmar. Card com escolha e sem motivo entra com o porquê
pendente; card só com a pergunta entra em aberto; card já importado é apontado em vez de duplicado. Nada
vale até alguém aprovar.

O servidor não acessa o Linear nem guarda chave dele. No Claude Desktop, use o prompt `importar`.

## Bom saber

- Todos os membros leem todas as decisões. Não registre dados pessoais nem segredos. Um administrador
  pode ocultar o texto que não deveria estar ali, em todas as versões, mas não em mensagens já enviadas no
  Chat nem em backups.
- Guarde o trecho que sustenta a decisão e o link da fonte, não o documento inteiro.
- Para mostrar features em uso sem decisão nova, o servidor guarda o dia em que um agente consultou cada
  feature pela última vez. Não guarda quem consultou nem o que perguntou.
- **Administração → Exportar tudo** baixa todas as decisões em Markdown e JSON.
- `GET /healthz` responde 200 quando o servidor e o banco estão no ar.

Para desenvolver, veja [Develop](README.md#develop). Licença [MIT](LICENSE).
