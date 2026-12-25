# Шрифты

## Balsamiq Sans

- Начертания: `BalsamiqSans-Regular.ttf`, `BalsamiqSans-Bold.ttf`,
  `BalsamiqSans-Italic.ttf`, `BalsamiqSans-BoldItalic.ttf` (TTF, 406 / 368 /
  379 / 350 КБ; переданы владельцем проекта для замены шрифтов).
- Автор / правообладатель: The Balsamiq Sans Project Authors
  (<https://github.com/balsamiq/balsamiqsans>), распространяется по
  **SIL Open Font License 1.1** — полный текст в `OFL.txt`.
- Покрытие: латиница, русская и кыргызская кириллица (`ң`, `ө`, `ү`, `ә`, `і`
  и др.), цифры, типографские знаки. Символ `♪` и цветные эмодзи-иконки
  усилений в шрифте отсутствуют — для них в CSS оставлен системный fallback
  (`Segoe UI Symbol`, `Segoe UI Emoji`, `Apple Color Emoji`, `Noto Color Emoji`).
- Как подключено: `@font-face` в `styles.css` (400 normal, 700 normal,
  400 italic, 700 italic), локальные файлы `art/fonts/*.ttf`; preload Regular и
  Bold в `index.html`. Внешних/CDN-запросов нет. Значения `--serif` и `--sans`
  теперь оба указывают на `Balsamiq Sans` с прежними системными fallback-ами.
