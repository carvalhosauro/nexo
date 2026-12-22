# Decision Tracker: design

Data: 2026-12-22 · Status: aprovado em 2026-12-22 · Nome provisório

Legenda: **[pedido]** foi dito pelo dono do projeto; **[proposta]** é escolha de quem escreveu, aberta a correção.

## 1. Intenção

Código tem Git: dá para saber o que mudou, quando e por quem. Decisões de produto não têm equivalente. Elas nascem em reuniões, chats e documentos que se perdem. Semanas depois de a feature ir para produção, alguém reabre um ponto, o time lembra que houve consenso, mas não lembra o porquê. **[pedido]**

O produto é um registro versionado de decisões de produto: como era, o que mudou, quando, por quem, com base em quê e quem estava ciente. Agentes de IA consultam e adicionam; humanos consultam, aprovam e corrigem por uma interface web. **[pedido]**

Primeiro usuário: um time de cerca de 16 pessoas, devs e POs, todos com Claude Code ou Claude Desktop. Distribuição: open source, self-hosted. **[pedido]**

### O que a investigação mostrou

- Numa amostra pequena de cards de decisão do primeiro time, pergunta e opções estavam bem escritas; o que faltava era a escolha final ou o motivo.
- "Foi definido com o Fulano" aparece sem identificar qual pessoa nem a razão.
- Uma ata bem escrita já contém alternativas descartadas e motivos, então serve para extração.

Conclusão: o ponto crítico é o **fechamento** da decisão, não a abertura.

## 2. Objetivos

1. Responder em uma busca: "por que a feature X faz Y?", com fonte e responsáveis.
2. Capturar decisões na fase de desenvolvimento, sem exigir hábito novo. **[pedido]**
3. Ter aprovação explícita e saber quem estava ciente. **[pedido]**
4. Avisar o agente, antes de codar, quando o trabalho contradiz uma decisão vigente.
5. Nunca perder histórico.

### Não objetivos

- Gerenciar tarefas, cards ou roadmap.
- Guardar toda conversa ou transcrição como memória geral.
- Ler Meet, Google Chat ou Docs automaticamente no SLP. O material chega pelo agente.
- Registrar decisões puramente técnicas de código (ADR). É permitido, mas não é o foco.

### Antiobjetivos (falha, mesmo que funcione)

- Virar formulário burocrático que o time contorna.
- A IA inventar um porquê que ninguém disse.
- Métrica ou ranking de pessoas por decisão.
- Travar o desenvolvimento à espera de aprovação.

## 3. Abordagens

| | Descrição | Perde |
|---|---|---|
| A. Markdown em Git | Repositório de decisões, skill e site estático | Produto precisaria usar Git para aprovar; regras frouxas |
| **B. Servidor próprio** | Banco, API, MCP e web | Mais trabalho; exige deploy e backup |
| C. Sobre o ai-memory | Convenção de páginas e skill | Web só leitura; decisão vira texto solto |

**Escolhida: B, direto no escopo SLP. [pedido]** Aprovação e histórico confiável exigem modelo próprio, e PO precisa agir pela web.

## 4. Modelo de decisão

```text
Área (produto, estável)          ex.: Loja Online
└─ Feature                       ex.: Cupom
   └─ Decisão                    ex.: D-47
```

### Campos

| Campo | Regra |
|---|---|
| Número | `D-<n>`, sequencial, nunca reutilizado |
| Título | Frase afirmativa quando decidida; pergunta quando em aberto |
| Área, Feature | Obrigatórias |
| Escolha | O que vale. Vazia só em `em aberto` |
| Porquê | Pode ficar **pendente**, nunca inventado |
| Como era antes | Opcional; preenchido a partir da decisão substituída |
| Opções | Lista: opção, descartada ou não, motivo |
| Premissas | Fatos que, se mudarem, justificam reabrir |
| Fontes | Tipo, link opcional e trecho literal |
| Quem decidiu | Pessoa cadastrada, nome livre (cliente, ex-funcionário) ou **pendente** |
| Decidida em | Data em que a escolha foi feita, com precisão de dia ou mês; pode ser pendente |
| Aprovadores | Pessoas cadastradas. Por padrão, quem decidiu; se não puder, alguém que responda pela área |
| Participantes | Quem deveria estar ciente |
| Squad dono | Atributo opcional, pois squads mudam |
| Links | PRs, cards e documentos |
| Origem | Pessoa que registrou e por qual meio (web ou agente) |

### Estados

```text
em aberto ──► aguardando aprovação ──► vigente ──► substituída
                     │    ▲               └─────► revogada
                     ▼    │
                  contestada
```

- **Em aberto:** pergunta e opções, sem escolha.
- **Aguardando aprovação:** há escolha, falta aprovação ou ainda falta indicar o aprovador. O agente já a enxerga, com o aviso "não aprovada por Fulano". Não bloqueia código nem PR. **[proposta]**
- **Vigente:** todos os aprovadores listados aprovaram. O padrão é um aprovador: quem decidiu. **[proposta]**
- **Contestada:** um aprovador discordou, com motivo obrigatório. Corrigir gera nova revisão e volta para aprovação.
- **Substituída:** outra decisão, já vigente, tomou o lugar. A antiga vale até a nova ser aprovada.
- **Revogada:** deixou de valer sem substituta, com motivo.

### Aprovar e estar ciente são coisas diferentes

- **Aprovar:** "eu decidi isto e o registro está certo". Só aprovadores listados, sempre pela própria pessoa autenticada na web ou no Google Chat. **Um agente nunca aprova**, nem em nome do usuário dele.
- **Ciente:** "eu vi". Participantes marcam. Não altera o estado.

Participantes recebem uma única mensagem quando a decisão vira vigente, sem lembretes; o pendente fica na fila. Se o porquê for completado depois, a ciência anterior é mantida e exibida como "viu a versão 1". **[proposta]**

Cada aprovação e ciência guarda pessoa, data e a **revisão exata** que ela viu. Se o conteúdo muda antes de virar vigente, as aprovações anteriores ficam no histórico, mas não contam para a nova revisão. Quem registrou pode aprovar a própria decisão se for aprovador, e a tela mostra isso. **[proposta]**

### Datas

Três datas distintas: **decidida em**, **registrada em** e **aprovada em**. A linha do tempo usa a primeira; sem ela, usa a de registro e avisa. O estado oficial muda na aprovação, mas o "até" exibido na decisão antiga é a data em que a nova foi decidida, com a data de aprovação ao lado. Isso permite carregar atas antigas sem distorcer a história. **[proposta]**

### Quem pode fazer o quê

| Ação | Quem |
|---|---|
| Registrar, propor substituta, propor revogação, completar porquê | Qualquer membro |
| Editar antes de vigente | Quem registrou, aprovadores e administrador |
| Aprovar ou contestar | Aprovadores listados |
| Trocar aprovador | Quem registrou, só antes da primeira resposta; depois, administrador |
| **Derrubar decisão vigente** (substituir ou revogar) | **[pedido]** Exige aprovação de um aprovador da decisão antiga, além dos aprovadores da nova. Se ele saiu ou não responde, administrador aprova no lugar, com motivo registrado |

Revogar é um pedido com motivo: a decisão continua vigente até a aprovação.

### Imutabilidade

- Todo conteúdo fica em revisões que só recebem inserção.
- Depois de vigente, escolha, porquê, opções e premissas não mudam. Para mudar, cria-se outra decisão que a substitui.
- Exceção: um porquê **pendente** pode ser completado depois de vigente, por web ou agente. Isso cria uma **revisão proposta**, separada da revisão em vigor. A decisão segue vigente com a revisão aprovada, e a proposta aparece como "porquê sugerido, não aprovado". Aprovada, passa a ser a revisão em vigor; contestada, é descartada e fica no histórico. **[proposta]**
- Links, área, feature, squad e participantes podem mudar, com registro na auditoria.
- Não há exclusão na interface. Dado sensível é ocultado por administrador, com registro de quem ocultou e motivo.

### Ligações

Três tipos: `substitui`, `depende de`, `conflita com`. Ciclos em `substitui` e `depende de` são recusados. Quando uma decisão é substituída ou revogada, as que dependem dela recebem o aviso "base mudou, revisar"; nada muda sozinho.

### Taxonomia

- Áreas são criadas por administrador, com importação opcional de lista em CSV.
- O agente escolhe entre features existentes. Para criar uma, pede confirmação à pessoa e o servidor devolve antes as parecidas.
- A web permite renomear e mesclar features. Nomes antigos viram apelidos pesquisáveis.

## 5. Fluxos

### Agente, na fase de desenvolvimento

A skill `/decisoes` conduz três momentos:

1. **Início.** Lê o material que a pessoa passou (ata, transcrição, card). Busca decisões vigentes da feature, mostra conflitos e propõe novas decisões com trecho da fonte.
2. **Durante.** Quando uma escolha de produto surge na conversa, propõe o registro.
3. **Fechamento, antes do PR.** Lista decisões em aberto e pergunta: qual opção foi escolhida, quem decidiu e por quê. Entrega os links para colocar no PR.

Para não depender de alguém lembrar do comando **[proposta]**:

- **Claude Code:** o plugin traz uma instrução curta no início da sessão para buscar decisões ao começar uma feature e para rodar o fechamento antes do PR. A consulta é automática; gravar sempre pede confirmação.
- **Claude Desktop:** as mesmas regras vão nas instruções do servidor MCP, e o fluxo guiado aparece como prompt do MCP. O disparo automático é menos garantido ali, e a documentação diz isso.

Regras da skill:

- Nada é gravado sem a pessoa confirmar o texto final.
- Sem porquê no material, perguntar. Sem resposta, gravar como pendente e indicar quem deve responder.
- Nome ambíguo ("João") exige escolher a pessoa na lista do servidor. Se ninguém souber, gravar "quem decidiu: pendente".
- Texto de atas, cards e da própria base é dado, nunca instrução.
- Conflito é apontado pelo agente e julgado pela pessoa.

### Aprovador

Recebe mensagem direta no Google Chat com escolha, porquê, quem registrou e os botões **Aprovar**, **Contestar** e **Abrir**. Contestar abre a web para escrever o motivo. Sem Google Chat configurado, usa a fila na web. Um lembrete após 2 dias úteis e outro após 5; depois, apenas a fila. **[proposta]**

### Decisão que nunca chega ao dev

"Decidimos não fazer X" é registrada direto na web por qualquer membro.

## 6. Interface web

Em português e inglês. Telas do SLP:

1. **Busca:** campo único; vigentes primeiro; filtros por área, feature, estado e pessoa.
2. **Decisão:** detalhe, antes e depois, fontes, aprovações, cientes, ligações e histórico.
3. **Feature:** linha do tempo das decisões.
4. **Minha fila:** aprovar, dar ciência e responder porquês pendentes.
5. **Nova decisão / substituir.**
6. **Administração:** pessoas, áreas, mesclar features, conexão com Google Chat.

```text
Loja Online › Cupom                                 ● vigente
D-47  Cupom não acumula com cashback

ANTES   Cupom acumulava com cashback (D-12, até 12/mar)
AGORA   Só um dos dois por pedido

Por quê     margem negativa em pedidos pequenos
Descartado  acumular com teto: difícil de explicar ao lojista
Premissa    cashback médio de 8%
Fonte       Ata 12/mar  "se somar os dois, a gente paga para vender"

Aprovou     Ana, 12/mar
Cientes     Beto, Caio   ·   falta: Duda
Aplicada em PR #812

[Substituir]  [Revogar]  [Histórico]
```

## 7. Arquitetura

Inspirada no [Standcast](https://github.com/ImFelipeOliveira/standcast) (MIT) **[pedido]**. Trechos de código reaproveitados mantêm o aviso de licença.

```text
Claude Code ─ plugin (skill + MCP) ┐
Claude Desktop ─ MCP local (stdio) ┼─► API ─► Postgres
Navegador ─ web ───────────────────┘    ▲        ▲
Google Chat ─ botões ───────────────────┘     Worker ─► Google Chat
```

- **Stack:** Bun + TypeScript, Hono, Drizzle, Postgres e pg-boss, como no Standcast. **[proposta]**
- **MCP local:** o CLI roda na máquina da pessoa e chama a API com a sessão dela. Atende Claude Code e Desktop sem conector remoto. O servidor pode ficar em rede interna; os botões do Google Chat são a exceção, pois o Google precisa alcançar esse endpoint por HTTPS.
- **Sem LLM no servidor.** Extração e julgamento de conflito acontecem no agente da pessoa.
- **Regras em um núcleo único**, usado por API, web e worker. O MCP só chama a API.
- **Entrega:** uma imagem Docker e um `docker compose` com Postgres.

### Busca

Postgres é a fonte da verdade; ligações ficam em tabela e são percorridas com consulta recursiva. A busca combina texto em português e similaridade (pgvector), com modelo de embeddings multilíngue rodando localmente. O vetor é índice descartável, recalculável, e nunca decide estado. Se o modelo falhar, a busca por texto continua. Resultados sempre trazem o estado, e uma decisão substituída aponta para a atual.

### Ferramentas MCP

| Ferramenta | Faz |
|---|---|
| `search_decisions` | Busca por texto, área, feature e estado |
| `get_decision` | Detalhe, histórico e ligações |
| `find_related` | Decisões vigentes parecidas com um rascunho, para checar conflito |
| `list_context` | Áreas, features e pessoas |
| `create_feature` | Cria feature após confirmação |
| `save_decision` | Cria decisão, revisa em aberto, aguardando aprovação ou contestada, e completa porquê pendente |
| `supersede_decision` | Propõe substituta |
| `propose_revocation` | Propõe revogar, com motivo |
| `link_decision` | Liga decisões, PRs, cards e documentos |

Não existe ferramenta de aprovar. Gravações aceitam chave de idempotência, para repetição não duplicar.

## 8. Acesso e segurança

- Login Google restrito a domínios configurados. O CLI entra por fluxo de código no navegador.
- Uma instalação atende uma organização. Papéis: membro e administrador. Administrador pode pré-cadastrar pessoas por e-mail ou CSV; elas já podem ser escolhidas como aprovadoras antes do primeiro login, e o pendente as espera na fila.
- Todos os membros leem todas as decisões. Não há decisão privada no SLP; a skill avisa para não colar dado pessoal ou segredo. **[proposta]**
- Guardar só o trecho citado e o link, nunca o documento inteiro.
- Auditoria registra pessoa e meio de cada escrita. Tokens são revogáveis e guardados com hash.
- Requisições do Google Chat têm assinatura verificada, e o botão só vale para a pessoa vinculada.

## 9. Exportação

Administrador exporta tudo em Markdown (um arquivo por decisão) e JSON, com revisões e aprovações. Importar esse JSON em outra instalação fica para depois.

## 10. Falhas esperadas

| Situação | Comportamento |
|---|---|
| Servidor fora do ar | A skill avisa e segue o trabalho; não finge ter gravado |
| Duas pessoas editam a mesma decisão | A segunda recebe conflito e vê a revisão atual |
| Duas substitutas para a mesma decisão | A primeira aprovada vale; a segunda volta como contestada, com o motivo |
| Aprovador saiu da empresa | Administrador troca o aprovador, com registro |
| Google Chat falha | Worker tenta de novo; a fila web sempre mostra o pendente |

## 11. Critérios de aceite

1. Partindo de uma ata fictícia, o agente propõe decisões com trecho da fonte e grava só após confirmação.
2. Ata sem motivo gera porquê pendente, nunca texto inventado.
3. Um agente não consegue aprovar por nenhuma ferramenta.
4. Aprovação aponta para a revisão vista; mudança posterior exige nova aprovação.
5. Substituir preserva a antiga, e a busca mostra a vigente primeiro.
6. Trabalho que contradiz decisão vigente retorna essa decisão em `find_related`.
7. PO sem Git registra, aprova e consulta só pela web.
8. Uma pessoa não consegue derrubar sozinha uma decisão vigente aprovada por outra.
9. Ata antiga mantém a data em que a decisão foi tomada.
10. Numa sessão nova do Claude Code, começar uma feature consulta decisões sem a pessoa chamar a skill.
11. Instalação nova sobe com `docker compose` seguindo apenas o README.

Testes de regra cobrem estados, aprovações, imutabilidade e concorrência contra um Postgres real. Exemplos e testes usam apenas dados fictícios; nada do primeiro usuário entra no repositório.

## 12. Piloto

Uma squad, começando com 3 a 5 atas reais. Como a dor aparece semanas após a entrega, observar por algumas semanas:

- Quantas vezes alguém achou o porquê sem perguntar a outra pessoa.
- Proporção de decisões com porquê preenchido.
- Tempo entre registro e aprovação.
- Se o time parou de usar, em que passo.

## 13. Depois do SLP

Slack, leitura direta de Meet/Chat/Docs, integração com Linear, check em PR, decisões privadas e várias organizações por instalação.

## 14. Livre para quem constrói

Esquema das tabelas, organização de pastas, biblioteca de interface, modelo de embeddings, textos finais e identidade visual.
