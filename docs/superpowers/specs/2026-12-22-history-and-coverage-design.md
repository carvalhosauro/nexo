# História, importação e cobertura: design

Data: 2026-12-22 · Status: aprovado em 2026-12-22 · Complementa `2026-12-22-decision-tracker-design.md`

Legenda: **[pedido]** foi dito pelo dono do projeto; **[proposta]** é escolha de quem escreveu, aberta a correção.

## 1. Intenção

Quatro perguntas que a busca sozinha não responde:

1. **Como chegamos aqui?** A pessoa acha a decisão pela busca e quer ver o caminho até ela. **[pedido]**
2. **O que mudou agora?** Para algo recente, ela vai direto à linha do tempo. **[pedido]**
3. **O que está bem mapeado e onde há falhas?** **[pedido]**
4. **O que parou de ser atualizado?** Produtos ou áreas sem decisão há muito tempo. **[pedido]**

E uma forma de não começar do zero: trazer do Linear o que já foi decidido. **[pedido]**

### Não objetivos

- Sincronização automática entre servidor e Linear.
- Métrica ou ranking de pessoas. Tudo aqui é por feature e área.
- Nota única de "qualidade" da área: esconde o que falta fazer.

## 2. Abordagens

**Mapa**

| | Ganha | Perde |
|---|---|---|
| **A. Nós agrupados por área, posição fixa** | Compara áreas e mostra ligações | Menos livre que o Obsidian |
| B. Grafo livre, como no Obsidian | Bonito de explorar | Nós mudam de lugar; difícil comparar áreas |
| C. Grade de blocos | Mais fácil de ler com muitas features | Não mostra ligações |

Escolhida: **A**. **[pedido]**

**Linear**

| | Ganha | Perde |
|---|---|---|
| **A. O agente lê e propõe** | Usa a confirmação e a aprovação que já existem; sem chave no servidor | Alguém precisa pedir |
| B. O servidor sincroniza | Automático | Chave, manutenção, e traz cards sem decisão junto |

Escolhida: **A**. **[pedido]**

## 3. Features e história da decisão

- **Features** entra no menu principal. A página lista as features por área, com quantidade de decisões, data da última decisão e saúde (seção 6). Cadastrar, renomear e mesclar continuam na Administração. **[proposta]**
- A página da decisão ganha **"Como chegamos aqui"**: a linha do tempo da feature com a decisão atual destacada. Cada troca mostra o motivo. **[proposta]**
- Com mais de 5 decisões na feature, aparecem a cadeia de trocas da decisão atual e um link para a história completa. **[proposta]**

## 4. Linha do tempo geral

- Item no menu. Da mais recente para a mais antiga, agrupada por mês, com filtro por área e feature.
- Cada linha traz data, feature, escolha, estado e, se houver, o que substituiu.
- Usa a data em que a decisão foi **tomada**. Sem essa data, usa a do registro e avisa. Assim uma importação não faz decisão antiga parecer nova.
- Carrega 50 por vez, com botão "Mais antigas".

## 5. Importação do Linear

Funciona com o conector do Linear que a própria pessoa já tem no Claude. O servidor não fala com o Linear nem guarda chave.

**Etapa 1, features.** O agente lê labels e projetos e propõe uma lista: labels de produto como áreas, projetos como **sugestão** de features. Projeto de entrega ("Refatoração de…", "Correções…") não vira feature. A pessoa corrige a lista e confirma uma vez. Áreas continuam sendo criadas só por administrador.

**Etapa 2, decisões.** Para um projeto ou período escolhido pela pessoa, o agente lê cards e **comentários**, onde a decisão final costuma estar, e separa em três grupos:

| O card traz | O que acontece |
|---|---|
| Escolha e porquê | Proposta completa |
| Escolha sem porquê | Proposta com porquê pendente |
| Só a pergunta | Proposta em aberto, sem escolha |

- Cada decisão guarda o trecho que a sustenta e o link do card.
- A pessoa confirma o texto de cada decisão. Lotes de no máximo 10, para que alguém leia de verdade. **[proposta]**
- Proposta escrita num comentário não é decisão. O agente só trata como escolha o que o texto diz que foi decidido.
- Um card já importado não entra de novo: o servidor responde com a decisão que tem aquele link. Um card com duas decisões continua possível, com confirmação.
- A aprovação segue a regra de sempre. Estado do card, como "em produção", não aprova nada.

O texto da skill fala em "cards", sem depender de nomes de um time. Outras ferramentas com conector podem usar o mesmo caminho.

## 6. Mapa de cobertura

Cada área é um grupo e cada feature é um nó. O tamanho indica quantas decisões ela tem. As linhas ligam features cujas decisões dependem uma da outra ou conflitam.

Vale o primeiro estado que servir:

| Saúde | Regra |
|---|---|
| Vermelho: em disputa | Decisão contestada, ou conflito entre duas vigentes |
| Amarelo: incompleta | Vigente sem porquê, em aberto, ou aprovação esperando há mais de 5 dias úteis |
| Verde: registrada | Ao menos uma vigente, nada pendente |
| Cinza vazado: vazia | Nenhuma decisão vigente nem pendente |

- Cor nunca aparece sozinha: cada estado tem ícone e texto.
- Clicar no nó abre um resumo com o que falta e o link da feature.
- Ao lado, a lista **"O que falta"** traz as mesmas informações em texto, cada item com a ação que resolve. É a visão padrão no celular e para leitor de tela.
- Cinza quer dizer "nada registrado", não "errado". A tela diz isso.
- O mapa só mostra features cadastradas. A tela também diz isso.

## 7. Última decisão

- **Última decisão** de uma feature é a data mais recente entre as decisões aprovadas (data em que foram tomadas) e as revogações. A da área é a mais recente das suas features.
- Aparece em Features, na linha do tempo filtrada e no mapa: "Última decisão há 8 meses".
- Mais de 6 meses recebe a marca **"Parada"**. O nó fica esmaecido, sem mudar a cor de saúde. **[proposta]**

**Parada não é o mesmo que abandonada.** Uma feature estável pode passar um ano sem decisão nova e estar certa. O que indica problema é haver **trabalho** sem decisão. O sinal disponível hoje é o agente consultar a feature antes de mexer nela, então: **[proposta]**

| Última decisão | Consultada por agente nos últimos 30 dias | Mostra |
|---|---|---|
| Há mais de 6 meses, ou nenhuma | Sim | **"Em uso, sem decisão nova"**, no topo de "O que falta" |
| Há mais de 6 meses | Não | "Parada", só informativo |
| Recente | Tanto faz | Nada |

O servidor passa a guardar, por feature, só o **dia da última consulta** feita por agente. Não guarda quem consultou nem o texto. Consulta sem feature informada não conta, então o sinal pode falhar para menos.

## 8. Critérios de aceite

1. Da busca, dois cliques levam ao caminho completo de uma decisão, com o motivo de cada troca.
2. Uma decisão antiga importada hoje aparece no mês em que foi tomada.
3. Importar o mesmo card duas vezes não cria duplicata sem confirmação.
4. Card só com pergunta nunca vira decisão com escolha.
5. Feature sem decisão aparece no mapa e na lista.
6. Tudo que o mapa mostra também está na lista, em texto.
7. Consultar uma feature parada pelo agente a leva para o topo de "O que falta".
8. Nenhuma tela mostra quem consultou.

Exemplos e testes usam apenas dados fictícios.

## 9. Ordem de entrega

1. Features no menu, história na decisão e data da última decisão.
2. Linha do tempo geral.
3. Importação: features, depois decisões.
4. Mapa, lista "O que falta" e sinal de uso.

Cada etapa é útil sozinha. O mapa fica por último porque depende das features cadastradas.

## 10. Livre para quem constrói

Como desenhar o mapa, cálculo das posições, nomes de rotas e tabelas, textos finais e ícones, dentro do `DESIGN.md`.
