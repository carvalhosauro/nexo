# Nexo

[English](README.md)

O Nexo guarda a história das decisões de produto do seu time. Consulte o que mudou, quem aprovou
e **por quê**, mesmo semanas depois da entrega.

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

![Nexo em tema escuro, com decisões e seus estados](docs/images/nexo-dark.png)

## Experimentar

Precisa de Docker. Isto sobe um servidor descartável, onde qualquer e-mail entra.

```sh
docker compose -f docker-compose.try.yml up --build
```

1. Abra <http://localhost:3000> e entre como `you@example.com`, que ali é administrador.
2. Em **Administração → Áreas**, adicione uma área, como `Loja`. Em **Features**, adicione uma feature.
3. Escolha **Nova decisão**, preencha, marque você mesmo em **Quem aprova** e salve.
4. Aprove. Ela passa a valer.

O Nexo detecta o idioma do navegador. Alterne entre português e inglês na tela de entrada ou
no menu da conta. A preferência da conta tem prioridade após o login. A exportação em Markdown
usa o idioma da interface e preserva o texto original das decisões. O primeiro início
baixa o modelo de busca (cerca de 130 MB). Até ele chegar, a busca usa só palavras.

Para apagar tudo: `docker compose -f docker-compose.try.yml down -v`.

## Usar com o time

Precisa de uma máquina com Docker, um domínio com HTTPS e uma organização no Google Workspace.

1. Crie as chaves de login do Google: [docs/google-setup.md](docs/google-setup.md) (em inglês).
2. `cp .env.example .env` e preencha `PUBLIC_URL`, `POSTGRES_PASSWORD`, `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `ALLOWED_DOMAINS` e `ADMIN_EMAILS`. Deixe `DEV_LOGIN` vazio.
3. `docker compose up -d --build`. O servidor escuta em `127.0.0.1:3000`.
4. Aponte seu proxy HTTPS para ele. Com o [Caddy](https://caddyserver.com):

   ```
   decisions.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

5. Entre com um endereço de `ADMIN_EMAILS`. A página **Primeiros passos** leva você a criar as áreas,
   convidar as pessoas com um perfil e copiar a mensagem para o grupo do time.
6. Configure o [backup](docs/backup.md) (em inglês).

Para atualizar: `git pull && docker compose up -d --build`. O banco é migrado na subida.

## Perfis de acesso

| Perfil        | O que pode                                                                       |
| ------------- | -------------------------------------------------------------------------------- |
| Leitor        | Consulta tudo. Aprova, contesta, explica ou dá ciência só quando alguém o indica |
| Colaborador   | Também registra, edita e substitui decisões                                      |
| Gestor        | Também cria áreas, organiza features e convida leitores e colaboradores          |
| Administrador | Também muda perfis, desativa acessos, oculta textos e exporta                    |

As regras valem igual no site, nos agentes e no Google Chat. Quem entra sem convite recebe o perfil de
`DEFAULT_ROLE`. Só contas de `ALLOWED_DOMAINS` entram, convidadas ou não.

## Conectar os agentes

Preencha `PLUGIN_REPO` no `.env` e cada pessoa encontra estes comandos prontos em **Primeiros passos**.

Cada pessoa precisa do Node.js 18 ou mais novo no computador.

**Claude Code.** Troque `DONO/REPO` pelo endereço deste repositório:

```
/plugin marketplace add DONO/REPO
/plugin install decision-tracker@decision-tracker
```

Informe o endereço do servidor quando for pedido. Na primeira vez que precisar do servidor, o agente
mostra um link e um código: abra o link, confira o código e confirme.

**Claude Desktop.** Rode `bun run build:desktop`, distribua `dist/decision-tracker.mcpb` e abra o arquivo
com o Claude Desktop. Ele traz as ferramentas, mas não o aviso de início de sessão que faz o Claude Code
consultar sozinho.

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
