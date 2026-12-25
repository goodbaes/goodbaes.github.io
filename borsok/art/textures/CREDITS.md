# Источники и лицензии фототекстур

Все файлы лежат локально; в рантайме внешних запросов нет.

## Оптимизация (2026-12-26)

Оригиналы Poly Haven — 1K JPEG; из них сделаны уменьшенные копии в WebP
(lossy, `libwebp`, quality 68–80, lanczos downscale). Итог по 13 текстурам:
**11 219 КБ → 675 КБ (−94%)**, а с учётом `art/key_art.webp` (1440×900,
было 2 076 КБ PNG → 170 КБ WebP) текстуры + key art — **13 295 КБ → 845 КБ**.
Меньше и вес по сети, и память GPU: 1024² → 512²/256². Сами исходные материалы
Poly Haven распространяются под CC0; производные от шырдака — под CC BY-SA 3.0
(атрибуция ниже сохранена). Оригиналы не входят в поставку игры.

| Новый файл | Размер | Откуда |
|---|---:|---|
| `leafy_grass_diff.webp` | 512×512, 68 088 Б | Poly Haven `leafy_grass` diff |
| `withered_grass_diff.webp` | 512×512, 68 944 Б | Poly Haven `withered_grass` diff |
| `withered_grass_nor_gl.webp` | 512×512, 98 558 Б | Poly Haven `withered_grass` normal (GL) |
| `rock_face_03_diff.webp` | 512×512, 38 658 Б | Poly Haven `rock_face_03` diff |
| `rock_face_03_nor_gl.webp` | 512×512, 75 806 Б | Poly Haven `rock_face_03` normal (GL) |
| `snow_02_diff.webp` | 512×512, 6 694 Б | Poly Haven `snow_02` diff |
| `bark_brown_02_diff.webp` | 256×256, 16 780 Б | Poly Haven `bark_brown_02` diff |
| `bark_brown_02_nor_gl.webp` | 256×256, 21 540 Б | Poly Haven `bark_brown_02` normal (GL) |
| `mossy_rock_diff.webp` | 512×512, 66 626 Б | Poly Haven `mossy_rock` diff |
| `poly_wool_herringbone_diff.webp` | 512×512, 41 598 Б | Poly Haven `poly_wool_herringbone` diff |
| `poly_wool_herringbone_nor_gl.webp` | 512×512, 37 686 Б | Poly Haven `poly_wool_herringbone` normal (GL) |
| `shyrdak_floor.webp` | 768×576, 128 740 Б | Wikimedia Commons, см. ниже |
| `shyrdak_band.webp` | 768×86, 21 540 Б | производная от `shyrdak_floor` (кроп + поворот) |

`_nor_gl` — карты нормалей в OpenGL-конвенции (sRGB выключен в коде).
`art/key_art.webp` — сжатый key art титульного экрана, исходный PNG — рендер
сцены проекта (1440×900 → 1440×900 WebP quality 82).

## Poly Haven — CC0 (public domain), атрибуция не обязательна

Разрешение оригинала 1K. Источник: <https://polyhaven.com/a/<имя_ассета>`
(`leafy_grass`, `withered_grass`, `rock_face_03`, `snow_02`, `bark_brown_02`,
`mossy_rock`, `poly_wool_herringbone`).

Назначение: трава — тайл земли, кроны елей, кусты; ковыль — основа тайла земли
и normal; скала/снег — горы и шапки; кора — стволы; замшелый камень — валуны и
кольцо костра; серая шерсть herringbone — войлок юрты (боз үй).

## Wikimedia Commons — CC BY-SA (обязательная атрибуция)

| Файл | Оригинал | Автор | Лицензия |
|---|---|---|---|
| `shyrdak_floor.webp` | [File:Shyrdak on floor.jpg](https://commons.wikimedia.org/wiki/File:Shyrdak_on_floor.jpg) | Firespeaker (commons user) | CC BY-SA 3.0 |
| `shyrdak_band.webp` | производная от `shyrdak_floor` (кроп + поворот) | Firespeaker | CC BY-SA 3.0 |

`shyrdak_band.webp` — орнаментальный пояс «кочкор мүйүз» (бараньи рога) для
юрт; `shyrdak_floor.webp` — текстура шырдака у костра. Производные (включая
уменьшенные WebP-копии) распространяются под той же CC BY-SA 3.0.
