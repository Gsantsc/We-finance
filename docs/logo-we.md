# Logo WeFinance

A marca é o **"We" do jeito que já estava no app**: Instrument Serif
itálica dourada, com "Finance" em Instrument Serif regular ao lado.
O nome não muda e o desenho não foi refeito à mão: os vetores das letras
vivem em `src/lib/logoWe.ts` e alimentam o componente `LogoWe` e o
gerador de imagens.

## Variações

| Uso | Arquivo |
| --- | --- |
| Logo horizontal para fundo escuro (verde-pinho/grafite) | `public/logo-we-fundo-escuro.svg` / `.png` |
| Logo horizontal para fundo claro (marfim/creme) | `public/logo-we-fundo-claro.svg` / `.png` |
| Símbolo "We" escuro | `public/logo-we-simbolo-escuro.svg` / `.png` |
| Símbolo "We" claro | `public/logo-we-simbolo-claro.svg` / `.png` |
| Favicon | `public/favicon-we-v2.svg`, `favicon-we-v2.ico`, `favicon-we-v2-16.png`, `favicon-we-v2-32.png` |
| Ícone do app (PWA/Android) | `public/icone-we-v2-192.png`, `icone-we-v2-512.png`, `icone-we-v2-maskable-512.png` (manifest `manifest-we-v2.webmanifest`) |
| Ícone do iPhone | `public/apple-touch-icon-we-v2.png` |
| Splash do iPhone/iPad instalado | `public/splash/splash-*.png` |

Os PNG horizontais têm fundo transparente: a variação "fundo-escuro" é a
arte clara (We dourado claro + Finance creme) para aplicar sobre fundo
escuro; a "fundo-claro" é a arte escura (We dourado profundo + Finance
verde-pinho) para fundo claro.

## Cores

- Verde-pinho profundo `#14261F`, verde-pinho `#1C3A31`, verde-pinho 700 `#274B40`
- Dourado claro `#E7B75A` (sobre escuro), dourado profundo `#A9711C` (sobre claro)
- Creme `#FBF8F1`, marfim `#F4EFE4`

## Regenerar

```bash
npm run icones
```

Isso recria ícones, favicon, logos PNG, símbolos e splash a partir dos
vetores de `src/lib/logoWe.ts`. Os SVG em `public/` são a mesma arte em
vetor para uso direto.

Os nomes `*-we-v2*` são o cache bust do ícone: o iOS guarda o ícone da
tela inicial pelo caminho do `apple-touch-icon`, então a arte nova ganhou
nome novo. Mesmo assim, ícone já instalado no iPhone pode não trocar
sozinho — nesse caso é remover o atalho da tela inicial e adicionar de
novo pelo Safari (Compartilhar › Adicionar à Tela de Início).
