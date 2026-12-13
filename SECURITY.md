# Política de segurança | open-ooxml-juridico-br

Esta política documenta versões mantidas, limites defensivos de leitura OOXML/ZIP e o canal reservado de relato de vulnerabilidades do `open-ooxml-juridico-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579).

## Versões suportadas

Correções de segurança, ajustes de limites de parsing e atualizações de conformidade são aplicados apenas na versão estável mais recente.

| Versão | Suporte ativo | Observação |
| --- | --- | --- |
| `2.0.x` | Sim | Linha atual recomendada para uso em CLI, bibliotecas e CI |
| `1.0.x` | Não | Atualize para `2.0.0` ou superior |
| `< 1.0.0` | Não | Versões preliminares sem suporte |

## Relato privado de vulnerabilidades

Não reporte falhas de parser ZIP, negação de serviço em XML, bypass de regras ou risco de vazamento em issues públicas. Use o recurso **Security > Report a vulnerability** no GitHub quando habilitado ou escreva em caráter reservado para [enzopresbiteris@adv.oabsp.org.br](mailto:enzopresbiteris@adv.oabsp.org.br).

Inclua no relato a versão do pacote, a versão do Node.js, o sistema operacional, o impacto esperado e um arquivo DOCX sintético mínimo que reproduza o comportamento. Nunca envie peças de clientes, documentos processuais reais, credenciais ou caminhos pessoais no reporte.

## Modelo de execução e limites defensivos

O auditor lê pacotes DOCX inteiramente em memória e nunca grava o conteúdo de entrada em disco durante `check` ou `batch`. A execução ocorre 100% offline após a instalação das dependências, sem consultas externas nem resolução de hiperlinks.

- **Limites do contêiner ZIP:** máximo de 64 MiB para o arquivo compacto, 32 MiB por entrada individual, 128 MiB descompactados no total e 4.096 entradas no diretório central. Entradas com CRC32 divergente, ZIP multidisco ou nomes inválidos são bloqueadas antes da leitura de regras.
- **Limites do parser XML 1.0:** profundidade máxima de 128 elementos, teto de 300.000 elementos no documento e até 256 atributos por elemento. Declarações DTD e referências a entidades externas (XXE) são rejeitadas de imediato.
- **Limites da análise CommonMark:** o texto reconstruído de cada parte com indício de link é limitado a 500.000 unidades UTF-16; acima desse teto, a regra registra `markdown-input-limit`. Ao expor a biblioteca a documentos de terceiros em serviço web, isole o processo com limites de tempo e memória.

## Privacidade e LGPD

Os relatórios da CLI e de `validateDocx` indicam regra, parte OOXML e índice de parágrafo ou seção sem copiar trechos literais do texto auditado, reduzindo o risco de exposição em logs de CI sob a Lei 13.709/2018 (LGPD). Já `readDocx` e `readDocxFile` devolvem o texto extraído em memória; controle a retenção desse retorno na aplicação chamadora.
