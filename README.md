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

O GitHub Actions atualiza o cadastro nas segundas-feiras às 03h17 de Recife (06h17 UTC). O [workflow de atualização](https://github.com/FarmaFaro/panvel-cli/actions/workflows/refresh-stores.yml) também aceita execução manual e registra a duração e a cobertura de cada coleta. Ele percorre todos os municípios, roda os testes e publica `data/stores.json` na `main` quando os dados mudam. Uma coleta idêntica preserva o arquivo e a data da última alteração. Para rodar localmente, use `npm run refresh:stores`.

A coleta faz uma requisição para listar os municípios e outra por município, com uma pausa de 300 ms antes de cada consulta municipal. Filiais novas em municípios já cobertos aumentam o volume de dados processados. Cada novo município acrescenta uma pausa e uma chamada de rede.

A biblioteca exporta `storeDirectory()`, `resolveOrigin({cep})` e `nearbyStores(origin,{limit})`.

    import {openPanvel} from 'panvel-cli';
    const api = await openPanvel();
    try { console.log(await api.product('612980',{uf:'RS'})); }
    finally { await api.close(); }

Execute npm test para testes offline. Para repetir os testes reais, execute os exemplos acima. Em Porto Alegre, em 01/12/2026, a busca por paracetamol reportou 216 itens e o diretório retornou 121 lojas. O catálogo do SKU 612980 informou preço original de R$ 40,18. Esses valores variam.

## Retirada por SKU e quantidade

Faça login uma vez com `panvel login`. O site aceita código por e-mail ou senha com verificação. A CLI reutiliza a sessão no perfil `~/.panvel-cli/chrome` (configurável com `PANVEL_PROFILE`). Para consultar uma retirada, basta informar o produto, a quantidade e a origem.

    panvel stock 612980 --quantity 2 --cep "$CEP" --limit 5
    panvel stock 612980 --quantity 2 --lat "$LAT" --lon "$LON" --store nearest
    panvel stock 612980 --quantity 2 --lat "$LAT" --lon "$LON" --store 813 --json

A opção `--min-qty N` continua aceita e cota exatamente N unidades. A resposta traz o endereço de cada filial, a promessa de retirada publicada pela Panvel e, quando há coordenadas, a distância em linha reta. O checkout pode anunciar retirada após o pagamento ou em uma data e hora específicas. O saldo físico por filial fica como `branchQuantity: null`. Os preços são os da etapa de expedição da conta. A Panvel confirma a retirada ao processar o pedido.

Com CEP, a CLI consulta o município e a UF resolvidos pela BrasilAPI. Com latitude e longitude, usa o município da filial georreferenciada mais próxima no diretório. O checkout recebe o município e a UF. A CLI ordena as opções devolvidas para esse município pela distância à origem. Perto de uma divisa, uma loja de outro município pode ficar mais perto. Se o CEP vier sem coordenadas, a consulta ainda pode listar retiradas por município. `--store nearest` precisa de uma origem georreferenciada. `--store ID` filtra as opções que o checkout ofereceu para a quantidade solicitada.

### Como a cesta é preservada

A CLI usa as APIs do checkout na sessão autenticada do Chrome. Ela marca temporariamente os outros itens como “comprar depois”, adiciona ou ajusta o SKU solicitado e confere se a expedição contém exatamente a quantidade pedida. Em seguida, consulta as filiais e reverte as alterações em ordem inversa. A conferência inclui identificadores das linhas, quantidades, seleção, vendedores, preços, descontos, totais e dados comerciais da cesta. O JSON só inclui `cartRestored: true` após a conferência. A consulta não finaliza um pedido.

A CLI coordena suas próprias consultas no mesmo computador e grava as alterações pendentes em `~/.panvel-cli/transactions`. Se o processo for interrompido, a próxima consulta por SKU com origem tenta concluir a restauração na mesma cesta. Evite editá-la simultaneamente em outro dispositivo. Se uma edição impedir a restauração, a CLI informa a divergência e mantém as operações pendentes para nova conferência. Cestas com linhas ambíguas para o mesmo SKU ou expedição dividida geram erro.

### Cesta preparada e vários SKUs

    panvel cart
    panvel stock 612980 --min-qty 2
    panvel plan 612980 156550 --quantity A=2 --json

O comando `plan` e o comando `stock` sem origem continuam usando a cesta preparada e a localidade selecionada no checkout. Abra `panvel cart` para preparar essa cesta. A CLI confere as quantidades de todas as linhas antes de exibir as opções.

### Verificação

Em 01/12/2026, com uma unidade do SKU 156550 já na cesta de teste, o checkout devolveu 130 opções para duas unidades desse SKU pelo CEP de Porto Alegre. Para duas unidades de outro SKU, 612980, as coordenadas de São Paulo retornaram 17 opções. A filial 813 anunciou retirada em 07/12 a partir de 01h30. A filial 815 anunciou retirada a partir de 30 minutos após a confirmação do pagamento. Essas promessas variam a cada consulta. Repetimos o teste com dois produtos já na cesta, um selecionado e o outro salvo para comprar depois. A cesta recuperou as duas linhas e suas seleções tanto no sucesso quanto após um HTTP 503 simulado na retirada.

Para repetir a verificação em um checkout Git, use uma conta de teste autenticada com outro SKU já selecionado. O comando abaixo faz uma cotação real e repete a consulta simulando HTTP 503 apenas na resposta de retirada, depois das alterações reais na cesta. Uma nova leitura do checkout compara a cesta ao estado inicial após cada execução.

    node scripts/check-live-stock.js 612980 --quantity 2 --cep "$CEP"

A biblioteca exporta `quoteStock(sku, {quantity, origin, storeId, limit})`. Obtenha `origin` com `await resolveOrigin({cep})` ou `await resolveOrigin({lat, lon})`. O código de saída da CLI é 0 para opções encontradas, 3 para nenhuma opção correspondente, 1 para entrada inválida e 2 para falha operacional.
