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

## Retirada autenticada

Use `panvel login` e entre no Chrome dedicado. O perfil fica em ~/.panvel-cli/chrome ou no caminho definido por PANVEL_PROFILE. Prepare o endereço e a cesta nesse perfil. Para reabrir o perfil manualmente, inicie o Chrome com --user-data-dir apontando para o mesmo diretório e feche a janela antes de executar a CLI.

    panvel stock 612980 --min-qty 2
    panvel plan 612980 12345 --quantity A=2 --json

O segundo SKU é ilustrativo. Informe os códigos e as quantidades exatas da cesta preparada. A CLI abre a expedição, confere todas as linhas e só então consulta as opções de retirada. Uma cesta diferente ou dividida impede a cotação. O comando preserva o carrinho e usa o endereço selecionado no checkout. O prazo vem da descrição publicada por filial, que pode indicar uma data futura mesmo com deadline de 30 minutos. Saldo físico permanece desconhecido.
