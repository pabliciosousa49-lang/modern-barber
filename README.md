# Pole Barber

Landing page responsiva para uma barbearia, feita com HTML, CSS e JavaScript puro.

## Prévia

O site reúne apresentação da barbearia, equipe, serviços e preços, trabalhos recentes, depoimentos, galeria de imagens e contato pelo WhatsApp.

## Recursos

- Layout responsivo para desktop e dispositivos móveis.
- Menu móvel com abertura e fechamento acessíveis.
- Carrossel de cortes com navegação manual, rolagem automática quando a seção está visível e zoom sutil nas imagens.
- Carrossel de depoimentos.
- Animações de entrada durante a rolagem, respeitando a preferência por movimento reduzido do sistema.
- Vídeo de corte em destaque.
- Atalho de contato pelo WhatsApp.

## Tecnologias

- HTML5
- CSS3
- JavaScript sem bibliotecas externas

## Executar localmente

Não é necessário instalar dependências nem compilar o projeto.

1. Clone o repositório:
   ```bash
   git clone https://github.com/pabliciosousa49-lang/moern-barber.git
   cd moern-barber
   ```
2. Abra `index.html` no navegador. Para desenvolvimento, também é possível usar uma extensão de servidor local, como Live Server no VS Code.

## Personalização antes da publicação

Alguns conteúdos ainda são demonstrativos. Atualize-os para os dados reais da barbearia:

1. **WhatsApp:** em `index.html`, substitua `5500000000000` pelo número correto no formato internacional, somente com dígitos (55 + DDD + número).
2. **Sobre a barbearia:** personalize o texto genérico da seção “Sobre nós” com a história, localização e diferenciais reais.
3. **Equipe:** substitua as descrições genéricas dos profissionais por nomes e informações verdadeiras; não apresente qualificações ou experiências que não tenham sido confirmadas.
4. **Serviços e preços:** confirme se os valores exibidos continuam corretos.
5. **Identidade visual:** ajuste nome, título e descrição da página se a marca usar outros dados.

As imagens e o vídeo ficam nas pastas `assets/images/` e `assets/videos/`. O HTML referencia esses arquivos localmente.

## Publicação

O projeto é estático e pode ser hospedado em serviços como GitHub Pages ou Vercel, sem comando de build. No GitHub Pages, configure a publicação a partir da branch `main` e da pasta raiz do repositório.

## Estrutura

```text
.
├── assets/
│   ├── images/
│   └── videos/
├── css/
│   └── style.css
├── js/
│   └── main.js
└── index.html
```

## Licença

Nenhuma licença foi definida neste repositório. Defina uma licença antes de permitir formalmente o uso, modificação ou redistribuição do código.
