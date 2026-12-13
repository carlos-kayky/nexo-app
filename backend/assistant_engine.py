"""Motor local do Meu Assistente de Vendas.

Importante:
- Este módulo funciona 100% offline com regras heurísticas e acervo comercial
  estruturado localmente. Não simula IA externa nem envia dados a terceiros.
- Todas as orientações respeitam transparência financeira, LGPD e ética comercial
  (sem pressão psicológica, falsas urgências ou promessas sem comprovação).
"""

from __future__ import annotations

import unicodedata
from typing import Any


def _normalize(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    ascii_text = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    return ascii_text.lower().strip()


SCENARIOS: list[dict[str, Any]] = [
    {
        "id": "golpe_desconfianca",
        "label": "Receio de golpe / desconfiança de atendimento remoto",
        "keywords": ["golpe", "confiar", "desconfi", "fraude", "seguro", "medo", "clon", "verdade", "antecipado", "deposito", "senha"],
        "diagnosis": "O cliente está cauteloso com segurança digital e precisa de validação transparente antes de compartilhar qualquer dado.",
        "strategy_tips": [
            "Valide a postura do cliente: cautela com crédito é saudável e mostra prudência.",
            "Deixe claro que não há cobrança de taxa antecipada, depósito prévio ou pedido de senha pessoal.",
            "Explique o passo a passo antes de pedir qualquer dado e respeite o canal oficial da empresa.",
            "Evite insistência ou frases defensivas.",
        ],
        "replies": {
            "Consultivo": "Você está certíssimo em ter cuidado, {{nome}}. No nosso atendimento nunca pedimos pagamento antecipado, depósito prévio nem senha bancária. Primeiro eu te explico como funciona o {{produto}} e mostro uma simulação clara; você só avança se sentir total segurança.",
            "Direto": "Entendo totalmente, {{nome}}. Aqui não cobramos nada antecipado e nunca pedimos senha pessoal. Posso te explicar os números do {{produto}} sem compromisso para você avaliar com calma.",
            "Acolhedor": "Faz muito bem em perguntar, {{nome}}! Segurança vem em primeiro lugar. A gente não pede depósito antecipado nem senha de aplicativo. Se quiser, te explico passo a passo como funciona e você decide no seu tempo.",
        },
        "next_step": "Enviar explicação curta do processo oficial e confirmar se o cliente prefere seguir por texto ou ligação.",
    },
    {
        "id": "juros_altos",
        "label": "Objeção sobre taxa de juros ou parcela alta",
        "keywords": ["caro", "juros", "taxa", "alto", "alta", "pesad", "parcela", "cet", "pagar muito", "desconto"],
        "diagnosis": "O cliente percebeu o custo total ou a parcela como elevados, ou está comparando apenas o valor bruto sem analisar prazo e CET.",
        "strategy_tips": [
            "Nunca invente redução mágica de taxa nem prometa desconto não confirmado.",
            "Separe claramente o que é parcela mensal, prazo total, taxa de juros e CET.",
            "Investigue se a prioridade do cliente é diminuir a parcela mensal (prazo/taxa) ou reduzir o custo total.",
            "Para quem já tem contrato caro, avalie se portabilidade faz sentido comparando o saldo restante.",
        ],
        "replies": {
            "Consultivo": "Entendo seu ponto, {{nome}}. Para saber se faz sentido, o ideal é olharmos juntos o CET e o prazo, não só a parcela isolada. Se me disser qual valor de parcela fica confortável no seu orçamento, vejo se existe cenário realista dentro das opções disponíveis.",
            "Direto": "Justo, {{nome}}. Qual valor de parcela ficaria adequado para você hoje? Com essa referência eu confiro se alguma condição de {{produto}} realmente compensa sem apertar seu mês.",
            "Acolhedor": "Super compreensível, {{nome}}. Crédito só vale a pena quando cabe bem no orçamento. Me conta qual parcela faria sentido para você e analisamos com transparência se vale avançar ou não.",
        },
        "next_step": "Usar o Simulador Financeiro para comparar 2 cenários (prazo menor vs. parcela menor) com transparência de CET.",
    },
    {
        "id": "vou_pensar",
        "label": "Cliente pediu tempo ('vou pensar' / 'falar com família')",
        "keywords": ["pensar", "depois", "esposa", "marido", "filho", "filha", "familia", "conversar", "semana que vem", "calma", "ver ainda"],
        "diagnosis": "O cliente não recusou, mas precisa de segurança racional ou alinhamento familiar antes de decidir.",
        "strategy_tips": [
            "Jamais crie urgência artificial ('só vale até hoje às 18h') se não houver regra real comprovada.",
            "Facilite a conversa com a família enviando um resumo escrito claro (valor, parcela, prazo e aviso de estimativa).",
            "Combine um dia e horário específico de retorno para não perder o acompanhamento.",
        ],
        "replies": {
            "Consultivo": "Faz todo sentido alinhar com calma antes, {{nome}}. Para facilitar sua análise, posso deixar resumido aqui o valor de referência, prazo e parcela estimada. Qual dia fica melhor para eu retornar e tirar eventuais dúvidas?",
            "Direto": "Combinado, {{nome}}. Vou te mandar os números resumidos por escrito para você avaliar tranquilo. Posso te chamar na quinta-feira para saber o que decidiu?",
            "Acolhedor": "Com certeza, {{nome}}! Decisão financeira precisa ser tomada com tranquilidade. Vou deixar os pontos principais anotados aqui para você. Quando fica bom eu dar um oi novamente?",
        },
        "next_step": "Agendar follow-up na Agenda com data e hora combinadas.",
    },
    {
        "id": "concorrente",
        "label": "Comparação com outro banco ou correspondente",
        "keywords": ["outro banco", "concorrente", "ofereceram", "menor", "proposta melhor", "ja fiz", "outro lugar", "financeira"],
        "diagnosis": "O cliente tem ou mencionou outra cotação e precisa de critério técnico para comparar em bases iguais.",
        "strategy_tips": [
            "Não fale mal da concorrência; ajude o cliente a comparar parâmetros equivalentes.",
            "Peça para verificar se a outra oferta tem o mesmo prazo, mesmo valor líquido e se já inclui seguros/taxas no CET.",
            "Se a outra proposta for genuinamente melhor e transparente, reconheça com honestidade — isso gera confiança de longo prazo.",
        ],
        "replies": {
            "Consultivo": "Ótimo você estar pesquisando, {{nome}}. Para comparar de forma justa, vale checar três itens na outra proposta: valor líquido liberado, prazo exato e o CET anual. Se quiser, comparamos lado a lado para você ter certeza de qual realmente compensa.",
            "Direto": "Perfeito, {{nome}}. Na outra simulação o prazo e o CET ficaram iguais ou só olharam a parcela? Se quiser comparar os dois cenários ponto a ponto, me passa os dados básicos que conferimos juntos.",
            "Acolhedor": "Fico feliz que esteja comparando com cuidado, {{nome}}. Às vezes duas propostas parecem parecidas na parcela, mas mudam bastante no prazo ou no CET. Se quiser, analisamos juntos sem compromisso.",
        },
        "next_step": "Abrir a aba 'Comparador de Propostas' no Simulador e comparar lado a lado.",
    },
    {
        "id": "sem_margem_ou_contrato",
        "label": "Cliente já tem empréstimo ou acha que está sem margem",
        "keywords": ["sem margem", "margem", "ja tenho", "descontando", "cheio", "nao tenho limite", "negativ", "contrato ativo"],
        "diagnosis": "O cliente acredita não ter espaço para novo consignado, mas pode estar buscando reorganização (portabilidade/refinanciamento) ou esclarecimento sobre margem.",
        "strategy_tips": [
            "Investigue se o objetivo é levantar recurso novo, reduzir parcelas atuais ou quitar um contrato.",
            "Explique a diferença entre consignado novo (margem livre), portabilidade (redução de custo) e refinanciamento (mesmo banco).",
            "Não prometa existência de margem antes de verificação formal do cliente/convênio.",
        ],
        "replies": {
            "Consultivo": "Entendi, {{nome}}. Quando a margem para contrato novo está comprometida, às vezes o caminho nem é pegar outro empréstimo, e sim avaliar se uma portabilidade ou reorganização do contrato atual faz sentido para aliviar a parcela. Qual é o seu objetivo principal hoje?",
            "Direto": "Certo, {{nome}}. Seu objetivo hoje seria reduzir o valor que já desconta todo mês ou tentar levantar algum valor? Entendendo isso já vejo se portabilidade ou refinanciamento se aplicam ao seu caso.",
            "Acolhedor": "Obrigado por avisar, {{nome}}. Mesmo quando não há margem livre para um contrato novo, em alguns casos vale analisar os contratos atuais para ver se há como melhorar a condição. Você busca aliviar a parcela mensal ou outro objetivo?",
        },
        "next_step": "Qualificar necessidade (alívio mensal vs. recurso) e registrar no CRM.",
    },
    {
        "id": "cliente_sumido",
        "label": "Cliente parou de responder / retomada de contato",
        "keywords": ["sumiu", "nao responde", "visualizou", "parado", "vacuo", "dias sem", "retomar", "reativar"],
        "diagnosis": "O contato esfriou por falta de tempo, prioridade alterada ou dúvida não dita.",
        "strategy_tips": [
            "Evite cobrança passivo-agressiva ('ainda está interessado??').",
            "Use mensagem curta, leve e que dê uma saída elegante ao cliente.",
            "Se após 2 ou 3 tentativas espaçadas não houver resposta, pause ou encerre o ciclo de forma cordial.",
        ],
        "replies": {
            "Consultivo": "Oi, {{nome}}, tudo bem? Como conversamos sobre {{produto}} há alguns dias, passei apenas para saber se ainda está avaliando opções ou se decidiu resolver de outra forma. Sem pressa, fico à disposição.",
            "Direto": "Olá, {{nome}}, tudo certo? Ainda faz sentido conversarmos sobre {{produto}} ou prefere deixar para outro momento?",
            "Acolhedor": "Oi, {{nome}}! Não quis ficar mandando várias mensagens, mas lembrei do nosso papo sobre {{produto}}. Se ainda precisar de apoio para simular ou tirar dúvidas, é só me dar um sinal por aqui.",
        },
        "next_step": "Enviar mensagem curta e definir data limite no CRM caso continue sem retorno.",
    },
    {
        "id": "duvida_portabilidade_refin",
        "label": "Dúvida entre Portabilidade, Refinanciamento, Amortização ou Quitação",
        "keywords": ["portabilidade", "refin", "amortiz", "quitac", "diferenca", "como funciona", "qual melhor", "troco"],
        "diagnosis": "O cliente precisa entender qual solução financeira resolve melhor o problema atual dele.",
        "strategy_tips": [
            "Explique em português simples, sem jargões bancários.",
            "Portabilidade = troca de banco buscando taxa menor; Refin = mesmo banco renovando prazo/troco; Amortização = abater saldo antes; Quitação = encerrar dívida.",
            "Confirme o objetivo do cliente antes de sugerir qualquer caminho.",
        ],
        "replies": {
            "Consultivo": "Vou resumir de forma simples, {{nome}}: na portabilidade a gente leva seu contrato para outro banco buscando taxa menor; no refinanciamento renegocia no mesmo banco; já amortização ou quitação servem para antecipar pagamentos com desconto de juros. Qual dessas situações parece mais com o que você busca hoje?",
            "Direto": "{{nome}}, resumindo: portabilidade troca de banco para tentar baixar custo; refinanciamento renova no mesmo banco; amortização/quitação antecipam o pagamento. Hoje você quer reduzir parcela, pegar troco ou abater a dívida?",
            "Acolhedor": "Ótima pergunta, {{nome}}! Muita gente confunde mesmo. Em resumo: portabilidade muda de banco para buscar condição melhor, refinanciamento atualiza no mesmo banco, e amortizar/quitar é pagar antes para reduzir juros. O que seria mais útil para sua realidade agora?",
        },
        "next_step": "Consultar ficha correspondente na Base de Conhecimento se precisar de detalhes.",
    },
    {
        "id": "pedido_simulacao",
        "label": "Cliente pediu simulação ou valores iniciais",
        "keywords": ["simul", "quanto fica", "valor", "quanto libera", "cotacao", "orcamento", "fazer conta", "parcela de"],
        "diagnosis": "O cliente demonstrou interesse ativo em ver números. Momento ideal para qualificar antes de calcular.",
        "strategy_tips": [
            "Pergunte o objetivo (quanto precisa ou qual parcela cabe no bolso) e o convênio/vínculo.",
            "Sempre entregue a simulação deixando claro que é uma estimativa sujeita à análise formal e averbação.",
        ],
        "replies": {
            "Consultivo": "Claro, {{nome}}, monto uma simulação estimativa para você agora. Para ficar bem ajustado ao que precisa: qual valor você tem em mente (ou qual parcela mensal ficaria confortável) e qual é o seu convênio/órgão pagador?",
            "Direto": "Faço sim, {{nome}}. Me passa só dois pontos para eu calcular certinho: valor aproximado desejado (ou parcela alvo) e qual seu convênio/tipo de benefício.",
            "Acolhedor": "Com certeza, {{nome}}! Para eu preparar uma simulação bem clara para você, me conta qual valor gostaria de avaliar e qual é o seu vínculo/convênio. Lembrando que a simulação é sem compromisso.",
        },
        "next_step": "Preencher o Simulador Financeiro e salvar como 'Simulação' no histórico do cliente.",
    },
    {
        "id": "fechamento_documentos",
        "label": "Avanço para proposta formal / fechamento",
        "keywords": ["fechar", "contratar", "quero fazer", "aceito", "documento", "proximo passo", "assinar", "enviar dados"],
        "diagnosis": "O cliente sinalizou intenção de avançar. Hora de conduzir com organização, clareza e segurança LGPD.",
        "strategy_tips": [
            "Confirme que o cliente entendeu valor liberado, parcela, prazo e CET.",
            "Solicite apenas a documentação oficial prevista pela empresa e pelos canais autorizados.",
            "Não armazene documentos sensíveis ou senhas no CRM local.",
        ],
        "replies": {
            "Consultivo": "Perfeito, {{nome}}! Antes de seguirmos com os documentos, só confirmo com você os pontos principais da condição: produto {{produto}}, parcela, prazo e CET apresentados. Estando tudo de acordo, te passo o checklist oficial pelos nossos canais seguros.",
            "Direto": "Combinado, {{nome}}. Conferidos parcela, prazo e CET, vou te enviar o checklist dos documentos necessários e explicar como funciona a etapa de formalização.",
            "Acolhedor": "Que ótimo, {{nome}}! Vamos fazer tudo com calma e transparência. Vou te passar a lista certinha do que precisa e acompanhar cada etapa com você até a conclusão.",
        },
        "next_step": "Mover lead para 'Proposta enviada' ou 'Em negociação' e seguir o checklist de fechamento.",
    },
]

DEFAULT_SCENARIO = {
    "id": "atendimento_consultivo_geral",
    "label": "Atendimento consultivo / qualificação inicial",
    "diagnosis": "Situação aberta de atendimento. A melhor abordagem é acolher, fazer 1 ou 2 perguntas objetivas para entender a necessidade real e explicar o próximo passo sem pressão.",
    "strategy_tips": [
        "Mostre escuta ativa antes de oferecer produto.",
        "Identifique o objetivo real: reduzir parcela atual, obter recurso ou quitar/amortizar dívida.",
        "Use mensagens curtas (2 a 4 linhas) para facilitar a leitura no WhatsApp.",
    ],
    "replies": {
        "Consultivo": "Entendi, {{nome}}. Para eu te orientar da melhor forma sobre {{produto}}, me conta qual é a sua prioridade hoje: aliviar o valor pago por mês ou avaliar um recurso específico? Assim te explico o caminho mais transparente.",
        "Direto": "Certo, {{nome}}. Para ser objetivo com você: hoje você busca diminuir parcela existente ou simular um novo valor em {{produto}}?",
        "Acolhedor": "Obrigado por compartilhar, {{nome}}! Quero entender certinho sua necessidade para não te passar nada fora do que faz sentido. Hoje o que mais te ajudaria: reduzir parcelas ou avaliar uma nova condição?",
    },
    "next_step": "Registrar resumo do contato no CRM e definir próximo retorno.",
}


def analyze_situation(
    situation_text: str,
    client_name: str = "",
    product: str = "",
    stage: str = "",
    tone: str = "Consultivo",
) -> dict[str, Any]:
    if not situation_text or not situation_text.strip():
        raise ValueError("Descreva a mensagem do cliente ou a situação para receber orientação.")

    norm = _normalize(situation_text)
    best_match = None
    best_score = 0

    for sc in SCENARIOS:
        score = sum(1 for kw in sc["keywords"] if kw in norm)
        if score > best_score:
            best_score = score
            best_match = sc

    chosen = best_match if best_match and best_score > 0 else DEFAULT_SCENARIO

    name_fill = client_name.strip() if client_name and client_name.strip() else "tudo bem"
    prod_fill = product.strip() if product and product.strip() else "essa solução financeira"
    chosen_tone = tone if tone in ("Consultivo", "Direto", "Acolhedor") else "Consultivo"

    def _fill(tpl: str) -> str:
        msg = tpl.replace("{{produto}}", prod_fill)
        if client_name and client_name.strip():
            msg = msg.replace("{{nome}}", client_name.strip())
        else:
            # Remove vocativo vazio de forma limpa
            msg = msg.replace(", {{nome}}", "").replace("{{nome}}, ", "").replace("{{nome}}", "tudo bem")
        return msg

    replies_list = [
        {
            "tone": chosen_tone,
            "recommended": True,
            "text": _fill(chosen["replies"][chosen_tone]),
        }
    ]
    for other_tone, tpl in chosen["replies"].items():
        if other_tone != chosen_tone:
            replies_list.append(
                {
                    "tone": other_tone,
                    "recommended": False,
                    "text": _fill(tpl),
                }
            )

    stage_note = f" (Etapa atual no funil: {stage})" if stage else ""

    return {
        "engine_mode": "Motor Local Baseado em Regras (Offline)",
        "detected_scenario": chosen["label"],
        "confidence": "Alta" if best_score >= 2 else ("Média" if best_score == 1 else "Geral"),
        "diagnosis": chosen["diagnosis"] + stage_note,
        "strategy_tips": chosen["strategy_tips"],
        "suggested_replies": replies_list,
        "recommended_next_step": chosen["next_step"],
        "compliance_note": (
            "Lembrete: adapte a mensagem ao contexto real e nunca informe taxas, prazos ou "
            "aprovação bancária antes da conferência oficial."
        ),
    }


def get_playbook() -> dict[str, Any]:
    """Acervo estruturado do Assistente Comercial."""
    return {
        "engine_info": {
            "mode": "Biblioteca Inteligente Local (100% Offline)",
            "ai_status": "Não há integração com API externa de IA configurada.",
            "note": (
                "Todas as sugestões são geradas localmente sem enviar dados de clientes "
                "para fora do seu computador."
            ),
        },
        "objections": [
            {
                "objection": "Os juros estão muito altos / A parcela ficou pesada",
                "what_happens": "O cliente olha apenas o valor final sem comparar prazo, CET ou alternativa real.",
                "how_to_handle": "Valide a percepção, investigue qual parcela cabe no orçamento e explique taxa nominal vs. CET.",
                "sample_reply": "Entendo sua preocupação. Antes de decidir, vamos olhar juntos qual parcela cabe confortável no seu mês e conferir o CET total, sem compromisso.",
                "avoid": "Dizer 'é o menor do mercado' sem comprovação ou pressionar para fechar.",
            },
            {
                "objection": "Tenho medo de cair em golpe",
                "what_happens": "Clientes de consignado são muito visados por fraudes; desconfiança é natural.",
                "how_to_handle": "Reforce que não existe pagamento antecipado, depósito prévio ou pedido de senha, e use apenas canais oficiais.",
                "sample_reply": "Você está certíssimo em ter cautela. Nunca pedimos dinheiro antecipado nem senha de banco. Só avançamos depois de você conferir tudo.",
                "avoid": "Demonstrar irritação ou pedir documentos sensíveis logo na primeira mensagem.",
            },
            {
                "objection": "Vou pensar / Vou falar com meu filho(a) ou cônjuge",
                "what_happens": "Cliente precisa validar a decisão com quem ajuda nas finanças da casa.",
                "how_to_handle": "Apoie a decisão em família, mande um resumo limpo por escrito e agende retorno específico.",
                "sample_reply": "Faz muito bem em conversar com a família. Vou te mandar o resumo escrito com parcela, prazo e aviso de estimativa. Posso te chamar na sexta para saber o que acharam?",
                "avoid": "Falsa escassez ('a taxa vai subir amanhã').",
            },
            {
                "objection": "Outro banco me ofereceu uma parcela menor",
                "what_happens": "Às vezes a parcela é menor porque o prazo foi alongado ou há diferença de valor líquido.",
                "how_to_handle": "Ensine o cliente a comparar em bases iguais: valor líquido, número de parcelas e CET.",
                "sample_reply": "Ótimo que você comparou! Vale só conferir se o prazo e o valor líquido são os mesmos e comparar o CET das duas opções. Se quiser, olhamos juntos.",
                "avoid": "Desqualificar o concorrente sem base.",
            },
            {
                "objection": "Não tenho margem / Já tenho muitos descontos",
                "what_happens": "O cliente acha que a única opção é contrato novo.",
                "how_to_handle": "Investigue se ele precisa de dinheiro novo ou de alívio mensal para avaliar se portabilidade/organização faz sentido.",
                "sample_reply": "Entendido. Hoje sua principal necessidade seria diminuir o que já desconta todo mês ou buscar um recurso extra? Assim avaliamos se existe alternativa viável.",
                "avoid": "Prometer liberação sem checar regras do convênio.",
            },
        ],
        "call_scripts": [
            {
                "title": "Roteiro 1 — Ligação de Primeiro Contato (Lead Receptivo)",
                "goal": "Criar rapport em 20 segundos, confirmar contexto e descobrir a necessidade.",
                "steps": [
                    "Abertura: 'Olá [Nome], aqui é [Seu Nome]. Tudo bem? Vi seu contato sobre [produto] e te liguei rapidinho para entender o que você precisa.'",
                    "Pergunta aberta: 'Hoje você está buscando reduzir alguma parcela atual, levantar um valor específico ou só tirar uma dúvida sobre como funciona?'",
                    "Escuta e confirmação: repita o objetivo com as palavras do cliente para confirmar entendimento.",
                    "Próximo passo: 'Perfeito. Vou verificar os cenários possíveis dentro das condições vigentes e te retorno por WhatsApp/ligação até [horário].'",
                ],
            },
            {
                "title": "Roteiro 2 — Qualificação para Portabilidade / Refinanciamento",
                "goal": "Coletar informações básicas para avaliar vantagem real sem prometer milagres.",
                "steps": [
                    "Contextualização: 'Para saber se vale a pena mexer no seu contrato atual, precisamos comparar os números reais antes de qualquer coisa.'",
                    "Dados de referência: perguntar valor aproximado da parcela atual, quantas parcelas faltam e se sabe o saldo devedor aproximado.",
                    "Alinhamento de expectativa: 'Só recomendo seguir se a conta fizer sentido claro para você no prazo e no custo total.'",
                ],
            },
            {
                "title": "Roteiro 3 — Apresentação de Simulação / Proposta",
                "goal": "Explicar números com clareza diferenciando estimativa de aprovação formal.",
                "steps": [
                    "Resumo direto: 'Preparei a simulação considerando o valor de referência de R$ X, em Y parcelas estimadas de R$ Z.'",
                    "Transparência: 'A taxa mensal simulada é A%, e quando somamos encargos olhamos sempre o CET.'",
                    "Aviso obrigatório: 'Lembrando que esta é uma simulação estimativa — só vira contrato se você aprovar e o banco formalizar.'",
                    "Pergunta de fechamento leve: 'Dentro do seu orçamento mensal, essa parcela fica confortável ou prefere avaliarmos outro prazo?'",
                ],
            },
            {
                "title": "Roteiro 4 — Retomada de Cliente Parado",
                "goal": "Reabrir conversa parada há mais de 5 dias de forma respeitosa.",
                "steps": [
                    "Checagem rápida: 'Oi [Nome], aqui é [Seu Nome]. Passando sem pressa sobre nossa conversa de [dia/produto].'",
                    "Porta aberta: 'Ainda faz sentido olharmos aquela opção ou sua necessidade mudou?'",
                    "Encerramento limpo se não houver interesse: agradeça e deixe contato à disposição para o futuro.",
                ],
            },
        ],
        "negotiation_prep": {
            "before_contact": [
                "Revisar histórico do cliente no CRM (origem, produto, última conversa e objeções anteriores).",
                "Definir 1 objetivo claro para o contato (qualificar, apresentar simulação ou alinhar decisão).",
                "Preparar 2 cenários no Simulador Financeiro (ex.: menor parcela vs. menor prazo) sem prometer aprovação.",
                "Verificar na Base de Conhecimento se há alguma regra pendente de confirmação oficial.",
            ],
            "during_service": [
                "Fazer mais perguntas do que afirmações nos primeiros minutos.",
                "Nunca confundir taxa de juros nominal com CET.",
                "Registrar resumo imediatamente no CRM após desligar ou finalizar no WhatsApp.",
                "Encerrar todo atendimento com próximo passo e data de retorno definidos.",
            ],
            "recovery_strategies": [
                "Segmentar leads parados há mais de 5 dias na aba 'Sem acompanhamento' do CRM.",
                "Primeiro contato de retomada: curto, humano e sem cobrança.",
                "Segundo contato (3 a 5 dias depois): entregar algo útil (ex.: explicação curta sobre diferença entre portabilidade e refinanciamento).",
                "Respeitar LGPD: se o cliente pedir para não receber mais contato, marcar como Perdido e não insistir.",
            ],
        },
        "product_explanations": [
            {
                "product": "Empréstimo Consignado",
                "simple_pitch": "Crédito com parcela descontada direto do benefício ou salário, o que costuma gerar juros menores e parcelas previsíveis.",
                "key_care": "Conferir margem disponível e CET antes de assumir compromisso.",
            },
            {
                "product": "Portabilidade de Crédito",
                "simple_pitch": "Transferir a dívida de um banco para outro que cobre juros menores, buscando reduzir o custo ou a parcela.",
                "key_care": "Comparar total restante atual vs. total da nova operação; cuidar com alongamento de prazo.",
            },
            {
                "product": "Refinanciamento",
                "simple_pitch": "Renegociação de contrato existente no mesmo banco, podendo liberar valor adicional ('troco') conforme regras vigentes.",
                "key_care": "Avaliar se vale reiniciar o prazo para obter o troco.",
            },
            {
                "product": "Amortização e Quitação",
                "simple_pitch": "Pagamento parcial (amortização) ou integral (quitação) antecipado do saldo devedor com abatimento proporcional dos juros futuros.",
                "key_care": "Confirmar emissão do boleto oficial e prazo de atualização de margem.",
            },
            {
                "product": "Taxa de Juros vs. CET",
                "simple_pitch": "Taxa de juros é apenas o custo base do dinheiro; CET (Custo Efetivo Total) soma juros + encargos/seguros/tarifas da operação.",
                "key_care": "Sempre comparar propostas pelo CET, não apenas pela taxa nominal.",
            },
        ],
    }
