# Instruções para futuras sessões

Estas regras são obrigatórias em todas as sessões deste repositório.

## 1. Leitura econômica via ARQUITETURA.md

- Antes de ler arquivos de código para responder dúvidas ou planejar ajustes, consultar primeiro o `ARQUITETURA.md`, especialmente o **Mapa de Manutenção**.
- Abrir apenas os arquivos estritamente necessários para a tarefa.

## 2. Padrão de cabeçalho

- Todo novo arquivo de código criado no projeto deve conter, no topo, um cabeçalho descritivo curto, seguindo o padrão dos arquivos existentes na raiz.

## 3. Atualização automática do ARQUITETURA.md

- Sempre que uma alteração criar, renomear, modificar ou remover qualquer um dos itens abaixo, atualizar imediatamente as seções afetadas do `ARQUITETURA.md` na mesma entrega:
  - funções;
  - variáveis globais;
  - campos do Firestore/API KMM;
  - IDs e classes de DOM;
  - ordem de scripts;
  - regras de negócio relevantes.
- Manter o formato telegráfico: sem blocos de código e sem texto prolixo.
- Nunca expor chaves ou credenciais.
