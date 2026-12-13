# Benchmarks locais | open-ooxml-juridico-br v2.0.0

Medições executadas localmente com `npm run bench -- --json` sobre a versão `2.0.0` do auditor `open-ooxml-juridico-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579). O benchmark avalia o custo real de construção sintética (`buildDocx`), leitura estrutural ZIP/OPC/XML (`readDocx`) e validação completa pelo perfil `sobrio-br` (`validateDocx`).

## Ambiente e metodologia

Todas as medições rodam inteiramente em memória e sem rede, usando o script [scripts/bench.mjs](../scripts/bench.mjs). Cada caso executa 10 iterações de aquecimento antes da coleta individual com `performance.now()`. Os documentos são 100% sintéticos, com parágrafos em Arial 12 pt, margens de 850 twips (1,5 cm) e um caso com desvios propositais (link CommonMark literal, placeholder `[INSERIR DADO]` e margem esquerda em 900 twips).

- **Runtime:** Node.js `v24.16.0` (`win32` / `x64`), com `micromark@4.0.2` como única dependência de produção.
- **Processador e memória:** AMD Ryzen 7 5800XT 8-Core Processor (16 threads), 32 GiB de RAM.
- **Tamanhos dos pacotes sintéticos:** 5.742 bytes (`20p STORE`), 1.884 bytes (`20p DEFLATE`), 1.992 bytes (`20p DEFLATE com achados`) e 2.446 bytes (`200p DEFLATE`).

## Resultados medidos

Os números abaixo foram coletados em 12 de dezembro de 2026 com 200 iterações para documentos de 20 parágrafos e 50 iterações para o documento de 200 parágrafos.

| Operação | Iterações | Ops/s | Média (ms) | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `buildDocx_20p_deflate` | 200 | 1.418 | 0,7034 | 0,3947 | 1,6340 | 8,6796 |
| `readDocx_20p_deflate` | 200 | 636 | 1,5701 | 0,9523 | 5,1347 | 16,3538 |
| `validateDocx_20p_store_approved` | 200 | 1.011 | 0,9878 | 0,6752 | 2,0635 | 5,9209 |
| `validateDocx_20p_deflate_approved` | 200 | 546 | 1,8297 | 0,7705 | 3,1302 | 18,9620 |
| `validateDocx_20p_deflate_findings` | 200 | 298 | 3,3577 | 2,2431 | 10,3272 | 18,7488 |
| `validateDocx_200p_deflate_approved` | 50 | 186 | 5,3846 | 4,5742 | 10,5871 | 13,4099 |

A diferença entre `validateDocx_20p_deflate_approved` (0,77 ms na mediana) e `validateDocx_20p_deflate_findings` (2,24 ms na mediana) reflete o acionamento do parser CommonMark `micromark` quando há indícios de sintaxe de link no texto reconstruído. Mesmo peças extensas de 200 parágrafos são auditadas em 4,57 ms na mediana, viabilizando conferência em lote e portões de CI sem impacto perceptível no fluxo de revisão.

## Reprodução local

A partir de uma cópia do repositório com `npm ci` já executado, rode os comandos abaixo. No PowerShell do Windows, use `npm.cmd`.

```sh
npm run bench
npm run bench -- --json
npm run bench -- --iterations 20 --json
```

O workflow `.github/workflows/ci.yml` executa `--iterations 20 --json` em Ubuntu e Windows com Node.js 22 e 24.

## Limites de interpretação

Estes benchmarks medem o tempo decorrido (`performance.now()`) de `buildDocx`, `readDocx` e `validateDocx` em buffers já carregados na memória (e registram apenas o total de RAM da máquina no cabeçalho, sem perfilamento isolado de alocação ou ciclos de CPU por operação), sem incluir leitura de disco ou descompressão de mídia incorporada. Documentos reais com dezenas de cabeçalhos, tabelas extensas, temas complexos ou centenas de milhares de caracteres aumentam o tempo proporcionalmente ao número de elementos XML até os tetos de proteção descritos em [SECURITY.md](SECURITY.md).
