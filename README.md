# Pole Barber — Landing page para barbearia

Uma página para apresentar a barbearia, seus profissionais e serviços, destacar cortes feitos em clientes e facilitar o agendamento pelo WhatsApp. O projeto usa uma identidade visual escura com detalhes dourados e se adapta a computadores, tablets e celulares.

<p align="center">
  <img src="assets/images/preview-site.png" alt="Prévia da landing page Pole Barber no navegador" width="900">
</p>

## Sobre o projeto

A landing page organiza as principais informações da barbearia em uma única página: apresentação, equipe, serviços e valores, cortes recentes, depoimentos, galeria e contato. As imagens e o vídeo são arquivos do próprio projeto, sem dependência de serviços externos para exibição da mídia.

## O que você encontra

- **Apresentação:** chamada principal com vídeo de um corte em destaque.
- **Sobre a barbearia:** seção de apresentação do espaço e da experiência oferecida.
- **Profissionais:** cartões com retratos e especialidades da equipe.
- **Serviços:** corte, barba, combo e sobrancelha, com descrições e preços.
- **Trabalhos recentes:** carrossel de cortes com navegação manual, rolagem automática enquanto a seção está visível e zoom sutil nas imagens.
- **Depoimentos:** comentários de clientes com fotos de perfil e avaliação.
- **Galeria:** imagens do ambiente e dos atendimentos.
- **Agendamento:** botões de contato pelo WhatsApp.
- **Animações:** elementos aparecem durante a rolagem e respeitam a preferência do dispositivo por movimento reduzido.

## Tecnologias

| Tecnologia | Uso no projeto |
| --- | --- |
| HTML5 | Estrutura semântica, conteúdo, navegação e vídeo. |
| CSS3 | Identidade visual, layouts com Grid e Flexbox, responsividade e animações. |
| JavaScript ES6+ | Menu mobile, carrosséis, movimento automático, ano do rodapé e animações de rolagem. |
| Intersection Observer | Detecção de visibilidade para animações e controle do carrossel automático. |

O site é estático: não exige instalação de dependências nem etapa de build.

## Executar localmente

Abra `index.html` no navegador. Para desenvolvimento, você também pode iniciar um servidor local, por exemplo com a extensão **Live Server** no VS Code.

## Personalização antes de divulgar

- **WhatsApp:** substitua `5500000000000` em `index.html` pelo telefone correto, incluindo código do país e DDD, somente com números.
- **História e localização:** troque o texto demonstrativo da seção “Sobre nós” pelas informações reais da barbearia.
- **Equipe:** acrescente nomes e descrições verdadeiras dos profissionais. Confirme especialidades e experiências antes de publicá-las.
- **Preços e contato:** confirme os valores, endereço e horários de atendimento.
- **Marca:** atualize o nome, título e descrição da página caso a identidade final seja diferente de “Pole Barber”.

As imagens estão em `assets/images/` e o vídeo em `assets/videos/`. Ao trocar um arquivo, mantenha o caminho no HTML/CSS ou atualize também a referência correspondente.

## Publicação

Como o projeto não precisa de build, pode ser hospedado como site estático na **Vercel** ou no **GitHub Pages**. Para o GitHub Pages, selecione a branch `main` e a pasta raiz do repositório nas configurações de Pages.

## Visualizar projeto

Acesse a versão publicada: [**Pole Barber — visualizar site**](https://modern-barber-phi.vercel.app/).

## Estrutura de pastas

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

## Direitos autorais e uso

© 2026 José Pablicio Sousa Viana. Todos os direitos reservados sobre o código e os materiais originais deste projeto. Este repositório não concede uma licença de código aberto; copiar, modificar, redistribuir ou utilizar o projeto, no todo ou em parte, requer autorização prévia por escrito do titular dos direitos.

Imagens, vídeos, marcas e outros materiais de terceiros permanecem sujeitos aos direitos de seus respectivos titulares e não são licenciados por este aviso.
