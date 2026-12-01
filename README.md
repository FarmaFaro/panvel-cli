# Panvel CLI

Requer Node.js 22 ou superior e Google Chrome. Instale com `npm install -g github:FarmaFaro/panvel-cli`.

    panvel search paracetamol --uf RS --page 1 --limit 24
    panvel product 612980 --uf RS --json
    panvel info 612980 --uf RS
    panvel compare paracetamol --uf RS
    panvel compare 612980 --uf RS --brand-only
    panvel info 612980 --uf RS --brazil --json
    panvel stores --uf RS --city "Porto Alegre"

O executável abre uma sessão temporária de Chrome, usa a busca do próprio site e consulta o catálogo regional e o diretório. A sessão se encerra no fim. O modo padrão usa janela visível. A opção --headless depende do suporte do site no ambiente utilizado. O catálogo exige UF explícita. Resultados patrocinados podem elevar a contagem acima do tamanho de página solicitado; os resultados preservam ofertas publicadas e deduplicam panvelCode dentro da página.

A busca reproduz os resultados classificados pelo site. Em um teste com um termo sem sentido, a API retornou cinco produtos de outras categorias. Confirme o nome, o SKU ou o EAN da apresentação antes de usar um resultado.

Compare pede o SKU quando a busca encontra embalagens diferentes. Para um SKU, a verificação compartilhada com a CLI da Drogasil cruza o EAN e a apresentação com a oferta regional da Panvel. O resultado informa campos ausentes e fontes que falharam. Use `--brand-only` para consultar apenas a apresentação escolhida. Promoções por quantidade ficam separadas do preço unitário. O sinal `stockStatus` da ficha é regional. Em `info`, o catálogo identifica a própria Panvel como fonte de cada ficha por meio do link do produto. A opção `--brazil` acrescenta as fontes nacionais disponíveis.

## Filiais próximas

    panvel stores --cep "$CEP" --limit 5
    panvel stores --lat "$LAT" --lon "$LON" --limit 5
    panvel stores --store 4 --json

A consulta por coordenadas calcula distâncias em linha reta no próprio processo, entre as filiais do diretório distribuído com a CLI. O CEP é consultado na BrasilAPI e usa o ponto aproximado retornado. Se faltarem coordenadas para o CEP, a saída identifica as lojas do município e deixa a distância desconhecida. Com UF e cidade explícitas, o comando consulta o diretório ao vivo no Chrome, com horários e serviços.

Em 01/12/2026, os 159 municípios do localizador da Panvel publicaram 645 IDs distintos com coordenadas. Foram 402 no RS, 123 no PR, 104 em SC e 16 em SP. Na base paulista, 15 ficavam na capital e uma em Taboão da Serra. O relatório de resultados do 3T26 informou 677 lojas operacionais. Cada consulta local inclui a data da coleta para identificar sua cobertura. [Localizador da Panvel](https://www.panvel.com/panvel/nossas-lojas) · [Resultados da Panvel, 3T26, p. 5](https://filemanager-cdn.mziq.com/published/d19425c2-0ba6-490e-af3b-87fc04d4fc88/0c09ff02-2144-4f7c-936f-68487a2e6a14#page=5)

Para atualizar o cadastro no checkout Git, execute `npm run refresh:stores`, revise o diff de `data/stores.json` e rode `npm test`. O gerador lê todos os municípios antes de substituir o arquivo. A biblioteca exporta `storeDirectory()`, `resolveOrigin({cep})` e `nearbyStores(origin,{limit})`.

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
    panvel stock 612980 --min-qty 2 --cep "$CEP" --store nearest
    panvel stock 612980 --min-qty 2 --lat "$LAT" --lon "$LON" --limit 5

Informe os códigos e as quantidades exatas da cesta preparada. A CLI abre a expedição, confere todas as linhas e só então consulta as opções de retirada. Uma cesta diferente ou dividida impede a cotação. O comando preserva o carrinho e usa o endereço selecionado no checkout. O JSON inclui município, UF, vendedor e preços por linha, total da cesta e a promessa textual de cada filial. Uma opção futura pode trazer `deadline` de 30 minutos. Saldo físico permanece desconhecido.

Com uma origem, a CLI ordena as filiais oferecidas para aquela cesta. O JSON traz o total cotado, a quantidade de filiais localizadas e a origem das coordenadas. O filtro `--store ID` seleciona o ID da resposta do checkout. `--store nearest` seleciona a opção cotada mais próxima com coordenadas conhecidas. A consulta usa a localidade de retirada já selecionada na conta.

O botão “Informe seu CEP” na ficha do produto atualizou os preços na sessão de teste. O localizador continuou pedindo UF e cidade. A busca do catálogo e a cotação usam as respostas JSON das requisições feitas pela interface do site. O produto e o diretório municipal usam requisições JSON feitas do próprio Chrome. A ordenação por coordenadas no diretório distribuído funciona offline.

Em 01/12/2026, em Porto Alegre, o executável instalado recebeu 130 opções para duas caixas do SKU 612980. Com mais uma caixa do SKU 156550, o checkout cotou R$ 76,74 e R$ 9,49 nas duas linhas, total de R$ 86,23. A filial 2 anunciou retirada a partir de 30 minutos após o pagamento e a filial 28 anunciou sábado (05/12) a partir das 19h. Ambos os textos foram conferidos na tela de retirada. Para reproduzir, confirme a composição da sua cesta em `panvel cart`, execute o exemplo correspondente e confira as promessas atuais no checkout.
