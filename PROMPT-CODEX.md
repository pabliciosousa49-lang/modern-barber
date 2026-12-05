# Prompt para o Codex — Landing page da barbearia

## Contexto
Este repositório contém uma base inicial em HTML, CSS e JavaScript puro. O objetivo é reconstruir a landing page de referência:
https://landing-page-barbearia-moderna.vercel.app/

As imagens serão anexadas por mim no contexto do Codex. Use os arquivos de imagem fornecidos e não invente imagens substitutas.

## Instruções principais
1. Antes de editar, inspecione a estrutura existente e abra a referência no navegador, se a ferramenta de navegação estiver disponível.
2. Analise a referência visualmente: estrutura, ordem das seções, tipografia, cores, espaçamentos, dimensões, composição, imagens, efeitos de hover, animações de entrada e comportamento durante a rolagem.
3. Compare a referência com a base atual. A base é apenas um ponto de partida: não presuma que suas seções, textos ou estilos correspondem ao site de referência.
4. Reproduza o modelo com a maior fidelidade visual e funcional possível em desktop e mobile. Não crie um design alternativo nem acrescente seções que não existam na referência, salvo se forem necessárias para completar uma interação observada.
5. Implemente tudo com HTML semântico, CSS e JavaScript puro. Não use React, Vue, Angular, Bootstrap ou Tailwind. Não adicione bibliotecas de animação sem justificar uma limitação real do CSS/JavaScript nativo.
6. As imagens serão fornecidas por mim. Identifique os arquivos disponíveis, escolha o uso correto de cada um e mantenha os caminhos organizados em `assets/images/`. Se faltar uma imagem necessária, deixe um espaço claramente identificado e informe qual arquivo está faltando; não busque nem gere outra imagem.
7. Reproduza as animações observadas. Priorize `transition`, `@keyframes`, `IntersectionObserver` e eventos nativos. Respeite `prefers-reduced-motion`.
8. Faça a navegação, botões, links, menu mobile e chamadas para ação funcionarem. Não invente telefone, endereço, preço, redes sociais ou dados comerciais. Use placeholders explícitos quando esses dados não forem fornecidos.
9. Garanta responsividade real: sem rolagem horizontal, textos cortados ou elementos sobrepostos em larguras pequenas.
10. Preserve a simplicidade de execução: o projeto deve funcionar abrindo `index.html` ou usando uma extensão de servidor local, sem processo de build.

## Padrão obrigatório de organização do código
- Use IDs únicos para seções e elementos que precisem de referência direta.
- Use classes com nomes descritivos e consistentes, preferencialmente em português e no padrão `bloco__elemento--modificador`.
- Evite classes genéricas como `.item`, `.box` ou `.text` quando um nome semântico for possível.
- Separe CSS por seções, com comentários objetivos e um índice no início do arquivo.
- Separe JavaScript por responsabilidade. Se `main.js` ficar grande, crie módulos como `menu.js`, `animacoes.js` e `interacoes.js`, mantendo a inicialização centralizada.
- Não use estilos inline, atributos `onclick`, código duplicado ou seletores excessivamente específicos.
- Não use `!important`, exceto para acessibilidade de movimento reduzido quando realmente necessário.
- Mantenha HTML legível, indentação consistente e nomes fáceis de localizar.
- Não minifique os arquivos.
- Evite abstrações desnecessárias: prefira funções pequenas, com uma responsabilidade clara.
- Inclua comentários apenas quando explicarem uma decisão ou uma parte que não seja óbvia.

## Processo de trabalho
1. Faça primeiro a análise da referência e liste brevemente as seções e interações identificadas.
2. Mapeie as imagens fornecidas para cada área da página.
3. Implemente a estrutura HTML.
4. Ajuste o CSS para corresponder à referência, incluindo estados responsivos.
5. Implemente e teste as interações e animações.
6. Revise em larguras desktop e mobile.
7. Ao terminar, informe os arquivos alterados, as animações implementadas, os dados que ficaram como placeholder e qualquer diferença da referência que não foi possível reproduzir.

## Critérios de qualidade
- Fidelidade visual à referência, não apenas uma página de barbearia genericamente bonita.
- Código limpo, organizado, compreensível e fácil de alterar por um iniciante.
- HTML semântico e acessível.
- Responsividade consistente.
- Animações suaves e sem prejudicar a navegação.
- Nenhuma dependência ou funcionalidade desnecessária.

**Importante:** não comece redesenhando livremente. Primeiro observe e descreva a referência; depois implemente com base no que realmente foi observado.
