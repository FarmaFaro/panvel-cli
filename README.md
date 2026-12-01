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

Use `panvel login` e entre no Chrome dedicado. O site oferece “Receber código de acesso” por e-mail e também aceita senha com verificação. O perfil fica em `~/.panvel-cli/chrome` ou no caminho definido por `PANVEL_PROFILE`. Abra `panvel cart`, prepare a cesta e o endereço no site e feche a aba antes de cotar a retirada.

    panvel stock 612980 --min-qty 2
    panvel plan 612980 156550 --quantity A=2 --json
    panvel plan 612980 156550 --quantity A=2 --store 28

Informe os códigos e as quantidades exatas da cesta preparada. A CLI abre a expedição, confere todas as linhas e só então consulta as opções de retirada. Uma cesta diferente ou dividida impede a cotação. O comando preserva o carrinho e usa o endereço selecionado no checkout. O JSON inclui município, UF, vendedor e preços por linha, total da cesta e a promessa textual de cada filial. Uma opção futura pode trazer `deadline` de 30 minutos. Saldo físico permanece desconhecido.

Em 01/12/2026, em Porto Alegre, o executável instalado recebeu 130 opções para duas caixas do SKU 612980. Com mais uma caixa do SKU 156550, o checkout cotou R$ 76,74 e R$ 9,49 nas duas linhas, total de R$ 86,23. A filial 2 anunciou retirada a partir de 30 minutos após o pagamento e a filial 28 anunciou sábado (05/12) a partir das 19h. Ambos os textos foram conferidos na tela de retirada. Para reproduzir, confirme a composição da sua cesta em `panvel cart`, execute o exemplo correspondente e confira as promessas atuais no checkout.
