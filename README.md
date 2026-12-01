# Panvel CLI

Requer Node.js 22 ou superior e Google Chrome. Instale com `npm install -g github:FarmaFaro/panvel-cli`.

    panvel search paracetamol --uf RS --page 1 --limit 24
    panvel product 612980 --uf RS --json
    panvel info 612980 --uf RS
    panvel compare paracetamol --uf RS
    panvel stores --uf RS --city "Porto Alegre"

O executável abre uma sessão temporária de Chrome, usa a busca do próprio site e consulta o catálogo regional e o diretório. A sessão se encerra no fim. O modo padrão usa janela visível. A opção --headless depende do suporte do site no ambiente utilizado. O catálogo exige UF explícita. Resultados patrocinados podem elevar a contagem acima do tamanho de página solicitado; os resultados preservam ofertas publicadas e deduplicam panvelCode dentro da página.

Compare ordena candidatos pelo preço regional da unidade; descontos condicionais ficam em price.pack no JSON. A equivalência de apresentações exige conferência. O sinal stockStatus é regional. O diretório lista lojas por cidade, com localização e horários publicados.

    import {openPanvel} from 'panvel-cli';
    const api = await openPanvel();
    try { console.log(await api.product('612980',{uf:'RS'})); }
    finally { await api.close(); }

Execute npm test para testes offline. Para repetir os testes reais, execute os exemplos acima. Em Porto Alegre, em 01/12/2026, a busca por paracetamol reportou 216 itens e o diretório retornou 121 lojas. O catálogo do SKU 612980 informou preço original de R$ 40,18. Esses valores variam.
