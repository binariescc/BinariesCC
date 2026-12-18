# AGENTS.md — Инженерный гайд `binaries.cc`

Практический контракт для AI-агентов и разработчиков, работающих с репозиторием `binaries.cc`.
Каждое правило ниже соответствует реальному состоянию кодовой базы — не нарушай зафиксированные контракты и не вноси «косметических» упрощений за счёт визуального качества или физики анимаций.

---

## 1. О проекте и стеке

- **Назначение:** статическая витрина Linux-бинарников, нативных игр и инструментов разработки (`binaries.cc`) с инструкциями подключения будущих GPG-подписанных пакетных репозиториев (`apt`, `pacman`, `dnf`, `apk`) на Cloudflare R2.
- **Деплой:** статическая сборка (`output: 'static'` в `web/astro.config.mjs`) → артефакты в `web/dist/` (деплой на Cloudflare Pages, автогенерация `sitemap-index.xml` через `@astrojs/sitemap`).
- **Жёсткий стек (менять запрещено):**
  - `astro` `^5.12.0` + Astro Content Collections (`zod` + `glob` loader)
  - `tailwindcss` `^4.1.0` + `@tailwindcss/vite` `^4.1.0`
  - `typescript` `^5.8.0` (`astro/tsconfigs/strict`) + `@astrojs/check`
  - `@lucide/astro` `^0.511.0`
  - `@fontsource-variable/inter` `^5.3.2` (полный кириллический сабсет) + `@fontsource-variable/jetbrains-mono` `^5.2.5`
  - `pnpm` workspace (`pnpm-workspace.yaml` → `packages: ['web']`)
  - **Zero React / Zero Vue / Zero клиентских фреймворков.** Весь интерактив — чистый TypeScript поверх статического HTML (`~8.6 kB gzip`).
- **Язык UI:** строго русский (`<html lang="ru">`). Технические метаданные в JSON-манифестах (`tagline`, `description`, `license`, имена пакетов) и CLI-команды — на английском; подписи интерфейса, `short_label`, тосты, заголовки и `aria-label` — на русском.
- **Команды из корня репозитория:**
  - `pnpm dev` — локальный dev-сервер Astro
  - `pnpm check` — `astro sync` + строгий `astro check`
  - `pnpm build` — production-сборка в `web/dist/`
  - `pnpm preview` — предпросмотр собранного `web/dist/`

---

## 2. Обязательные скиллы перед правками

Перед любыми изменениями в UI, CSS, компонентах или клиентской анимации агент **ОБЯЗАН** прочитать релевантные скиллы:

| Скилл | Когда читать | Зачем нужен |
| :--- | :--- | :--- |
| `apple-design` | Любые правки UI, жестов, пружин, типографики, `prefers-reduced-motion` | Принципы Apple Fluid Interfaces: прерываемость, наследование скорости, пространственная связность (`transform-origin`), отклик на нажатие, оптическая типографика |
| `animate` | Добавление или изменение любой анимации/перехода | Дисциплина выбора инструмента (CSS vs пружины), запрет `transition: all`, `ease-in`, `scale(0)`, тайминги до 300ms, обязательные `prefers-reduced-motion` и hover-гейтинг |
| `emil-design-eng` | Полировка компонентов, поповеров, тостов, копирования, задержек | Невидимые детали интерфейса: origin-aware поповеры, процентные `translate`, переходы вместо keyframes для прерываемых элементов, тактильное `:active` |
| `unslop` | Добавление новых секций, карточек или редизайн экранов | Защита от типичных AI-штампов: никаких фиолетовых градиентов, неона, свечений, эмодзи-лейблов, фейковых бейджей и «кричащей» декоративности |

---

## 3. Карта архитектуры и дисциплина модульности

### Полная карта файлов (`web/src/`)

| Файл | Ответственность |
| :--- | :--- |
| **Схема, данные и утилиты** | |
| `content.config.ts` | Строгая Zod-схема коллекции `items` (`glob` по `src/content/items/*.json`), импортирует `APP_ICON_KINDS` |
| `content/items/*.json` | 12 пакетных манифестов (`blender`, `btop`, `ghostty`, `krita`, `mindustry`, `neovim`, `obs-studio`, `ripgrep`, `supertuxkart`, `veloren`, `zed`, `zero-ad`) |
| `data/repos.ts` | Единый `PACKAGE_MANAGERS` (`['apt', 'pacman', 'dnf', 'apk']`) и 4 карточки `REPO_SETUP_CARDS` |
| `data/hero-slides.ts` | Типизированный `HERO_SLIDES` (`HeroSlideAction` / `HeroSlideVisual` discriminated unions) |
| `lib/icons.ts` | Единый `APP_ICON_KINDS` и `APP_ICON_META` (путь `/icons/*`, `clipSquare`, `opticalPad`) |
| `lib/catalog.ts` | Типы (`CatalogItem`, `RailSection`, `InstallTab`), `INSTALL_TABS`, `RAIL_SECTION_TITLES`, `sortCatalogEntries`, `serializeCatalogItem`, `groupCatalogEntries`, `getInstallCommand` (`curl -fsSLO`), единый `matchesCatalogQuery` |
| **Модульные стили (5 слоёв)** | |
| `styles/main.css` | Точка входа: `tailwindcss`, `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` и 4 слоя |
| `styles/tokens.css` | `@theme` (`--font-sans`, `--font-mono`, `--ease-out`) + палитры dark (default) и light |
| `styles/base.css` | `@layer base`: глобальное скрытие скроллбаров, сглаживание шрифтов, переходы темы, `:focus-visible`; `@layer utilities`: `.mono-num` |
| `styles/components.css` | `@layer components`: `.surface-tile`, `.surface-float`, `.pill-search`, `.pill-btn-*`, `.pill-badge`, `.kbd-cap`, `.pill-tabs-list`, `.code-strip`, `.code-scroll-fade`, бэкдропы/дропдауны/поповер/модалка/тост |
| `styles/motion.css` | `@layer components`: `.rail-active-pill`, `.rail-hover-pill`, `.reel-tooltip-*`, `.carousel-track`, `.tab-active-pill`, `.cmd-reel-*`, `.copy-roll-*`, `.cascade-enter`, `.brand-mark[data-pulse]`, `@keyframes cardCascade`/`brandPulse` и `@media (prefers-reduced-motion: reduce)` |
| **Лэйаут, страница и Astro-компоненты** | |
| `layouts/BaseLayout.astro` | HTML-оболочка (`lang="ru" data-theme="dark"`), импорт `main.css`, inline-скрипт синхронного восстановления темы из `localStorage` до первого рендера (0 FOUC) |
| `pages/index.astro` | Тонкая сборка секций каталога (`apps`, `games`, `devcli`, `repos`, `#empty-state`), сериализация `#catalog-data` JSON и запуск `initApp()` |
| `components/AppIcon.astro` | Рендер локальной официальной иконки по `APP_ICON_META` (`sm`/`md`/`lg`/`xl`, `rounded-[22%]` для `clipSquare`) |
| `components/CopyButton.astro` | Единая переиспользуемая кнопка с 2-слотным перекатом `Copy → Check` (repo-карточки, команда и SHA256 в модалке) |
| `components/LeftRail.astro` | Свободный `76px` десктоп-rail (`lg:flex`, без `border-r`), `#brand-home-btn`, 6 разделов (`⌘1`…`⌘6`), `#rail-hover-pill`, `#rail-active-pill`, `#rail-tooltip-anchor` |
| `components/MobileNav.astro` | Горизонтальная pill-полоса разделов для `< lg` (`Главная`, `Программы`, `Игры`, `CLI`, `Репозитории`) |
| `components/TopBar.astro` | Мобильный бренд-кнопка, WAI-ARIA combobox-поиск (`#catalog-search`, `#search-dropdown`), `#top-tooltip-anchor`, `#btn-catalog-theme`, `#btn-account`, `<AccountPopover />` |
| `components/AccountPopover.astro` | Origin-aware поповер (`#account-popover`): выбор `PACKAGE_MANAGERS`, `#account-distro-label`, кнопка `#account-open-saved` + `#saved-count-badge` |
| `components/HeroCarousel.astro` | Peeking-карусель по `HERO_SLIDES` + круглые `#carousel-prev` / `#carousel-next` снизу справа |
| `components/AppTileCard.astro` | Центрированная карточка программы/CLI (`64px` иконка, имя, версия, `short_label`) |
| `components/GameRowCard.astro` | Горизонтальная App Store-строка игры (`64px` иконка, имя + версия, `short_label`, `size · arch`, пилюля `Открыть`) |
| `components/RepoCard.astro` | Карточка подключения репозитория (`title`, `manager`, `note`, `.code-strip` + `.code-scroll-fade` + `<CopyButton />`) |
| `components/DetailModal.astro` | Диалог `520px` (`#detail-modal-scrim`/`sheet`/`inner`), табы `INSTALL_TABS` + `#modal-tab-pill`, 5-слотный одометр `#modal-cmd-track`, SHA256, зеркала, `Сохранить` + `Скачать` |
| `components/Toast.astro` | Нижний правый pill-тост (`#pill-toast`, `#pill-toast-text`) |
| **Клиентские TypeScript-контроллеры** | |
| `scripts/spring.ts` | `Spring1D` (3 подшага semi-implicit Euler), пресеты `SPRING_SNAPPY`, `SPRING_PLAYFUL` и demand-driven драйвер `createSpringLoop()` |
| `scripts/reel-tooltip.ts` | `ReelTooltipController` + `mountReelTooltipGroup()` для левого rail и верхних кнопок |
| `scripts/clipboard.ts` | `createFeedbackController()`: `showToast`, `pulseBrand`, `copyText` (с `WeakMap`-таймерами) + биндинг `[data-copy-snippet]` |
| `scripts/preferences.ts` | `createPreferencesController()`: тема, пакетный менеджер, валидация `binariescc-saved` по `validSlugs`, `#account-popover` |
| `scripts/carousel.ts` | `createCarouselController()`: peeking-трек, `maxOffset`-кламп, `[data-hero-open]` и `[data-hero-nav]` |
| `scripts/search.ts` | `createSearchController()`: живой дропдаун поверх бэкдропа, навигация `ArrowDown/Up/Enter/Escape`, `dismissedByEscape` |
| `scripts/modal.ts` | `createModalController()`: FLIP-морф карточки в диалог, пружинная пилюля табов, одометр команды, зеркала, копирование, возврат фокуса |
| `scripts/navigation.ts` | `createNavigationController()`: активный кружок rail со squash-and-stretch, фильтрация секций, каскад тайлов, клики карточек и `См. все` |
| `scripts/app.ts` | Тонкий оркестратор (`~114` строк): связывает контроллеры, глобальные хоткеи (`⌘K`, `⌘1`…`⌘6`, послойный `Escape`) и единый `resize` |

### Правила против деградации кода
- **Один файл — одна зона ответственности.** Не превращай `pages/index.astro` или `scripts/app.ts` обратно в god-файлы. Новая подсистема = новый сфокусированный компонент/контроллер.
- **Единый источник правды (никаких дублей):**
  - Поиск и в дропдауне (`search.ts`), и в фильтрации сетки (`navigation.ts`) обязан вызывать `matchesCatalogQuery()` из `lib/catalog.ts`.
  - Список иконок живёт только в `APP_ICON_KINDS` (`lib/icons.ts`), список пакетников — только в `PACKAGE_MANAGERS` (`data/repos.ts`), табы модалки — только в `INSTALL_TABS` (`lib/catalog.ts`).
  - Любая кнопка копирования использует `<CopyButton />` (не дублируй разметку `.copy-roll-*`).
  - Тип `CollectionEntry<'items'>` в `lib/catalog.ts` импортируется строго через `import type`, чтобы клиентский бандл не тянул серверный `astro:content`.
- **Чистый каскад Tailwind CSS 4:** все компонентные классы (`components.css`, `motion.css`) обязаны находиться внутри `@layer components`, чтобы утилиты Tailwind (`text-[var(--link-accent)]`, `bg-transparent`, `data-[active=true]:bg-[var(--primary)]`) переопределяли их без `!important`. Единственное допустимое `!important` — сброс `transform: none !important` в `@media (prefers-reduced-motion: reduce)`.
- **Никакого мёртвого кода:** не добавляй неиспользуемые CSS-переменные, поля JSON-схемы или неиспользуемые npm-зависимости.

---

## 4. Зафиксированный дизайн-контракт (`Restrained Apple × shadcn Pill`)

### Палитра токенов (`web/src/styles/tokens.css`)

Базовые системные переменные (`@theme`):
- `--font-sans`: `-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter Variable", system-ui, sans-serif`
- `--font-mono`: `"JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace`
- `--ease-out`: `cubic-bezier(0.23, 1, 0.32, 1)`

| Роль | Токен | Dark Mode (Default) | Light Mode |
| :--- | :--- | :--- | :--- |
| Канвас | `--background` | `#0d0e11` | `#f5f5f7` |
| Основной текст | `--foreground` | `#f5f5f7` | `#1d1d1f` |
| Матовая плитка | `--surface` / `--surface-hover` | `#17181c` / `#1f2127` | `#ffffff` / `#fbfbfd` |
| Поднятая поверхность | `--surface-raised` | `#25272e` | `#ebebef` |
| Плавающий лист | `--popover` | `#16171b` | `#ffffff` |
| Полоса кода | `--code-bg` | `#111216` | `#f2f2f5` |
| Primary-пилюля | `--primary` / `--primary-foreground` | `#f5f5f7` / `#0d0e11` | `#1d1d1f` / `#ffffff` |
| Secondary-пилюля | `--secondary` | `#23252b` | `#e8e8ed` |
| Вторичный текст | `--muted-foreground` / `--subtle-foreground` | `#9698a1` / `#686a73` | `#6e6e73` / `#8e8e93` |
| Акцент ссылок (`См. все`) | `--link-accent` | `#409cff` | `#0066cc` |
| Hairline-контур | `--hairline` / `--hairline-strong` | `rgba(255, 255, 255, 0.045)` / `0.09` | `rgba(0, 0, 0, 0.045)` / `0.09` |
| Фокус-кольцо поиска | `--ring` | `rgba(255, 255, 255, 0.24)` | `rgba(0, 0, 0, 0.18)` |
| Тултип-капсула | `--tooltip-bg` / `--tooltip-fg` / `--tooltip-muted` | `#22242a` / `#f5f5f7` / `#8e9099` | `#1d1d1f` / `#f5f5f7` / `#98989d` |
| Контур тултипа | `--tooltip-border` | `rgba(255, 255, 255, 0.08)` | `rgba(255, 255, 255, 0.08)` |
| Скрим бэкдропа | `--scrim` | `rgba(0, 0, 0, 0.62)` | `rgba(0, 0, 0, 0.28)` |
| Тень плавающих слоёв | `--shadow-float` | `0 18px 48px -12px rgba(0, 0, 0, 0.68)` | `0 16px 40px -10px rgba(0, 0, 0, 0.14)` |
| Тень карточек | `--shadow-card` | `none` | `0 1px 3px rgba(0, 0, 0, 0.03), 0 4px 16px -6px rgba(0, 0, 0, 0.04)` |

### Геометрия и ритм
- **Универсальные пилюли (`rounded-full`):** поле поиска (`h-12`), кнопки rail (`size-10`), переключатель темы (`size-11`), кнопка `Аккаунт` (`h-11 px-5`), CTA-кнопки, табы модалки, бейджи, стрелки карусели (`size-9`), тост.
- **Borderless-поверхности:** матовые тайлы `.surface-tile` со скруглением `22px`, плавающие листы `.surface-float` (`#search-dropdown`, `#account-popover`, `#detail-modal-sheet`) со скруглением `26px`, полосы кода `.code-strip` со скруглением `14px`. Глубина задаётся тональным шагом поверхностей и `inset 0 0 0 1px var(--hairline)`, а не резкими обводками.
- **Свободный левый rail:** фиксированная колонка `w-[76px]` (`lg:flex`) без вертикального разделителя `border-r`; основная колонка ограничена `max-w-[1200px]` с отступом `lg:pl-[92px]`.

### Жёсткие запреты (Never Do)
- **Zero glassmorphism:** никакого `backdrop-filter`, размытого стекла, свечений (`box-shadow` с цветным glow) или неоновых/каркасных рамок.
- **Zero visible scrollbars:** скроллбары подавлены глобально в `base.css` (`scrollbar-width: none`, `*::-webkit-scrollbar { display: none }`). Для горизонтально прокручиваемых команд использовать только `.code-scroll-fade` (оптический градиент справа `88% → 100%`).
- **Zero junk microcopy & fake visuals:**
  - Никаких футеров-подсказок внутри `#search-dropdown` («Популярные пакеты…», «Нажмите Enter…»).
  - Никаких фейковых редакционных бейджей на слайдах карусели («Выбор редакции», «Хит» и т.п.).
  - Никаких фейковых градиентных подложек вместо реальных локальных иконок приложений.
- **Дисциплина CSS-переходов:**
  - Все `:hover`-эффекты строго внутри `@media (hover: hover) and (pointer: fine)`.
  - Запрещён `transition: all` — всегда перечисляй точные свойства (`transform`, `opacity`, `background-color`, `color`, `box-shadow`).
  - Запрещён `ease-in` и вход из `scale(0)` — входы начинаются с `scale(0.92–0.98)` + `opacity: 0`.

---

## 5. Контракт 7 пружинных микро-анимаций (КРИТИЧЕСКИЙ РАЗДЕЛ)

### Общие законы физики
1. **Прерываемая пружинная физика (`web/src/scripts/spring.ts`):** все stateful-перемещения работают на `Spring1D` (3 подшага semi-implicit Euler, `dt <= 0.05s`). При прерывании посреди движения пружина продолжает с текущих `value` и `velocity` — никаких рывков и перезапусков с нуля.
2. **0% idle CPU:** каждый `requestAnimationFrame` запускается только через `createSpringLoop(onFrame)` и останавливается сразу, как все пружины прошли `isSettled()`. При `snap()` или `resize` цикл принудительно гасится через `loop.stop()`.
3. **Тактильный отклик `:active`:**
   - Все pill-кнопки (`.pill-btn-primary`, `.pill-btn-soft`, `.pill-btn-ghost`) — `transform: scale(0.96)` (`120ms var(--ease-out)`).
   - Кликабельные карточки каталога — `.surface-tile[role="button"]:active, .surface-tile-interactive:active` → `transform: scale(0.988)` (`140ms var(--ease-out)`). Неприжимаемые тайлы (карточки репозиториев, слайды карусели, `#empty-state`) **не должны** сжиматься при клике.
4. **Полная поддержка `prefers-reduced-motion: reduce`:**
   - В JS пружины мгновенно снепаются к цели без запуска `rAF`, каскад и пульс бренда отключаются.
   - В `motion.css` все перемещения сводятся к мягкому cross-fade (`150ms ease`), а `.copy-roll-track` ставит `transition-duration: 0ms` (мгновенно показывает галочку `Check`, не блокируя `transform: translate3d(0, -50%, 0)`).

### Сводная таблица и спецификация всех 7 анимаций

| # | Микро-анимация | Модуль / Стили | DOM ID / Классы | Пружины `(dampingRatio / response)` и тайминги |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Shared Morphing Rolling-Reel Tooltip** | `reel-tooltip.ts`, `motion.css` | `#rail-tooltip-anchor`, `#rail-tooltip-reel`, `#rail-hover-pill`; `#top-tooltip-anchor`, `#top-tooltip-reel`; `.reel-tooltip-*`, `.reel-viewport`, `.reel-row` | Позиция: `0.78 / 0.27`; ширина: `0.82 / 0.25`; текст-одометр: `0.76 / 0.29` (`rowHeight: 30`); hover-кружок: `0.84 / 0.21`; leave-grace `70ms` |
| 2 | **Active Rail Circle + Squash-and-Stretch** | `navigation.ts`, `motion.css` | `#rail-nav-list`, `#rail-active-pill`, `[data-nav-category]` | `SPRING_SNAPPY` (`0.84 / 0.22`); `stretchY = 1 + min(\|v\| / 2600, 0.14)`, `squashX = 1 / sqrt(stretchY)` |
| 3 | **Shared-Element FLIP Card-to-Dialog Morph** | `modal.ts`, `components.css` | `#detail-modal-scrim`, `#detail-modal-sheet`, `#detail-modal-inner`, `[data-item-card]`, `[data-carousel-slide]` | Открытие (`morphTx/Ty/Sx/Sy`): `0.84 / 0.32`; закрытие обратно в `sourceEl`: `0.94 / 0.24`; фейд `.detail-inner`: `180ms var(--ease-out)` |
| 4 | **Modal Sliding Tab Pill + Command Odometer Reel** | `modal.ts`, `motion.css` | `#modal-tabs-list`, `#modal-tab-pill`, `[data-modal-tab]`, `.cmd-reel-viewport`, `#modal-cmd-track`, `[data-cmd-slot]` | Таб-пилюля (`x` + `width`): `SPRING_SNAPPY` (`0.84 / 0.22`); вертикальный одометр: `0.76 / 0.28` (`rowHeight: 26px`) |
| 5 | **Peeking Spring Hero Carousel** | `carousel.ts`, `motion.css` | `#hero-carousel-section`, `#carousel-track`, `[data-carousel-slide]`, `#carousel-prev`, `#carousel-next` | `0.9 / 0.42`, `SLIDE_GAP_PX = 16`, кламп `maxOffset = max(totalW - viewportW, 0)` |
| 6 | **`Copy → Check` Icon Roll + Brand Pulse + Pill Toast** | `clipboard.ts`, `CopyButton.astro`, `motion.css`, `components.css` | `.copy-btn[data-copied]`, `.copy-roll-*`, `.brand-mark[data-pulse]`, `#pill-toast[data-visible]` | Сдвиг `-50%` за `260ms var(--ease-out)`, удержание `1400ms` (`WeakMap`); пульс `brandPulse` `360ms`; тост `240ms var(--ease-out)`, показ `2300ms` |
| 7 | **Origin-Aware Popovers, Live Combobox & Cascade** | `search.ts`, `preferences.ts`, `navigation.ts`, `components.css`, `motion.css` | `#account-popover`, `#search-dropdown`, `#search-backdrop`, `#catalog-search`, `.cascade-enter` | Поповер: `top right`, `175ms var(--ease-out)`; дропдаун: `top center`, `175ms`; каскад: `cardCascade` `220ms`, шаг `24ms` (потолок `180ms`) |

### Детальный разбор контракта каждой анимации

1. **Shared Morphing Rolling-Reel Tooltip (`reel-tooltip.ts`, `motion.css`):**
   - Одна общая капсула на группу контролов: левый rail (`axis: 'vertical'`, `offsetPx: 66`, с `#rail-hover-pill` только для кнопок внутри `#rail-nav-list`) и правый верхний блок (`axis: 'horizontal'`, `offsetPx: 46`, с клампом правого края контейнера).
   - Все подписи лежат вертикально в `#*-tooltip-reel` (`rowHeight: 30px`) внутри `.reel-viewport` с вертикальной маской `transparent 0%, #000 18%, #000 82%, transparent 100%`.
   - При первичном появлении пружины снепаются на место (без полёта из нуля); при переходе между соседними иконками одновременно пружинят позиция, точная измеренная ширина текста+шортката, одометр текста и hover-кружок.
   - Таймер `LEAVE_GRACE_MS = 70` предотвращает мерцание при пересечении промежутков между иконками. После `document.fonts.ready` ширины перемеряются автоматически; динамические подписи (`Светлая тема` / `Тёмная тема`, `Профиль · <distro>`) обновляются через `updateLabel()`.

2. **Active Rail Circle + Squash-and-Stretch (`navigation.ts`, `motion.css`):**
   - `#rail-active-pill` (`40×40px`, `rounded-full`) ездит по `offsetTop` активной кнопки `[data-nav-category]` на `SPRING_SNAPPY` (`0.84 / 0.22`).
   - Во время движения к `translate3d(0, y, 0)` добавляется сохраняющая площадь деформация от мгновенной скорости: `stretchY = 1 + Math.min(Math.abs(velocity) / 2600, 0.14)`, `squashX = 1 / Math.sqrt(stretchY)`. После `isSettled(0.08, 0.5)` чисто возвращается в `scale(1)`.

3. **Shared-Element FLIP Card-to-Dialog Morph (`modal.ts`, `components.css`, `app.ts`):**
   - Перед открытием `computeOriginDelta(sourceEl)` замеряет разницу центров и масштабов между `sourceEl` и центрированным `#detail-modal-sheet` (с временным `transform: none`, нижние пороги `sx >= 0.45`, `sy >= 0.36`; фолбэк без `sourceEl`: `{ dx: 0, dy: 14, sx: 0.95, sy: 0.95 }`).
   - Открытие запускает 4 пружины `(dx, dy, sx, sy) → (0, 0, 1, 1)` с `0.84 / 0.32` и плавным появлением `#detail-modal-inner` (`opacity: 0.25 → 1`); после остановки `sheet.style.transform = 'none'` для чёткого рендера текста.
   - Закрытие пересчитывает `computeOriginDelta(sourceEl)` заново, уводит `inner` в `opacity: 0`, сворачивает лист обратно в исходную карточку с `0.94 / 0.24` и возвращает фокус на `sourceEl?.focus({ preventScroll: true })`.
   - Клавиша `Escape` в `app.ts` отрабатывает строго послойно (`if (modal.isOpen()) ... else if (preferences.isAccountOpen()) ... else if (search.isOpen()) ...`).

4. **Modal Sliding Tab Pill + Vertical Odometer Command Reel (`modal.ts`, `motion.css`):**
   - Переключение вкладок `binary / apt / pacman / dnf / apk` одновременно двигает `#modal-tab-pill` (`tabSpringX` + `tabSpringW`, `SPRING_SNAPPY`) и вертикально прокручивает `#modal-cmd-track` на `-idx * 26px` (`0.76 / 0.28`).
   - Все 5 команд отрендерены в `[data-cmd-slot]` внутри `.cmd-reel-viewport` (`height: 26px`, вертикальная маска `16% / 84%`), а каждый `<code>` внутри имеет `.code-scroll-fade` для горизонтальной прокрутки без скроллбара.
   - При открытии модалки автоматически предвыбирается текущий пакетный менеджер из `preferences.getPackageManager()`.

5. **Peeking Spring Hero Carousel (`carousel.ts`, `motion.css`):**
   - Трек `#carousel-track` (`gap: 16px`, слайды `w-[86%] sm:w-[72%]`) сдвигается на `0.9 / 0.42`.
   - Сдвиг зажат по `maxOffset = Math.max(totalW - viewportW, 0)`, поэтому на последнем слайде справа никогда не появляется пустота. При `resize` позиция снепается без анимации.

6. **`Copy → Check` Icon Roll + Brand Pulse + Pill Toast (`clipboard.ts`, `CopyButton.astro`, `motion.css`):**
   - Внутри `.copy-roll-viewport` (`14×14px`) лежат 2 слота (`Copy` и `Check`). При `data-copied="true"` `.copy-roll-track` сдвигается на `translate3d(0, -50%, 0)` за `260ms var(--ease-out)` и удерживается `1400ms` (таймер на каждую кнопку хранится в `WeakMap`, чтобы быстрые повторные клики продлевали состояние чисто).
   - Копирование сопровождается микро-импульсом `.brand-mark[data-pulse="true"]` (`brandPulse` `360ms`) и появлением `#pill-toast` (`data-visible="true"`, `2300ms`, `translate3d(0, 120%, 0) scale(0.96) → 0 / 1`).

7. **Origin-Aware Popovers, Live Combobox Search & Staggered Cascade (`search.ts`, `preferences.ts`, `navigation.ts`, `BaseLayout.astro`):**
   - `#account-popover` раскрывается из `transform-origin: top right` (`scale(0.95) translateY(-6px) → 1`).
   - `#catalog-search` реализован как WAI-ARIA `type="text" inputmode="search" role="combobox"` (без нативного перехвата `Escape` у Chromium `type="search"`). Набор текста обновляет `#search-dropdown` поверх `#search-backdrop`, не перестраивая основную сетку; флаг `dismissedByEscape` защищает от повторного открытия дропдауна при focus-bounce после `input.blur()`.
   - Смена раздела или отправка поиска по `Enter` запускает каскад `.cascade-enter` (`cardCascade`: `translate3d(0, 8px, 0) scale(0.985) → 0 / 1`) с шагом `24ms` и потолком `180ms`.
   - Тема (`binariescc-theme`) синхронно восстанавливается inline-скриптом в `<head>` (`BaseLayout.astro`) до первого кадра; сохранённые slug (`binariescc-saved`) при чтении фильтруются по `validSlugs` в `preferences.ts`.

---

## 6. Как добавить новое приложение / пакет

1. **Иконка:** положи реальную официальную иконку (SVG или PNG высокого разрешения с прозрачностью) в `web/public/icons/<slug>.(svg|png)`.
2. **Регистрация иконки:** в `web/src/lib/icons.ts` добавь `<icon_kind>` в `APP_ICON_KINDS` и запись в `APP_ICON_META`:
   - Для квадратных иконок без скруглённой альфы (как `mindustry.png`) обязательно укажи `clipSquare: true` (применит squircle `rounded-[22%]`).
   - При необходимости визуального выравнивания размера добавь `opticalPad` (`p-[1px]`…`p-[4px]`).
3. **Манифест:** создай `web/src/content/items/<slug>.json`, строго соблюдая схему `web/src/content.config.ts`:
   - Обязательные поля: `name`, `slug`, `version`, `category` (`apps` | `games` | `dev` | `cli`), `short_label` (краткая русская категория для карточки и поиска), `tagline`, `description`, `license`, `arch` (`["x86_64"]` / `["x86_64", "aarch64"]`), `libc` (`static` | `musl` | `glibc` | `appimage`), `size`, `sha256` (ровно 64 hex-символа в нижнем регистре), `updated_at` (`YYYY-MM-DD`), `verified`, `featured`, `icon_kind`, `binary_url`, `mirrors` (минимум 1), `repos` (`apt`, `pacman`, `dnf`, `apk`).
   - Не добавляй мёртвых полей вроде `accent` / `accent_2`.
4. **Проверка:** прогони `pnpm check` и `pnpm build` — Zod-схема автоматически провалидирует JSON, а карточка сразу появится в соответствующей секции (`apps` → «Программы», `games` → «Игры», `dev`/`cli` → «CLI и разработка»), поиске и модалке.

---

## 7. Чек-лист перед каждым коммитом

Перед коммитом обязательно проверь все пункты:

1. **Типы и контент:** `pnpm check` → **0 errors / 0 warnings / 0 hints**.
2. **Production-сборка:** `pnpm build` проходит без ошибок; проверь размер клиентского JS-чанка в `web/dist/_astro/` (держи лёгким, ориентир **< 12 kB gzip**; текущий эталон `~8.66 kB gzip`).
3. **Кириллические шрифты:** в `web/dist/_astro/` присутствуют `inter-cyrillic-*.woff2` и `jetbrains-mono-cyrillic-*.woff2`.
4. **Запрещённые паттерны и мёртвый код:**
   ```bash
   ! grep -rnE "backdrop-filter|transition:\s*all|ease-in\b|scale\(0\)" web/src/styles/
   ```
   Проверь, что не осталось неиспользуемых CSS-переменных, мёртвых экспортов и `!important` в `.astro`/`.css` (кроме блока `prefers-reduced-motion`).
5. **Визуальная и интерактивная проверка в браузере:**
   - Обе темы (`dark` и `light`), 0 ошибок консоли, все локальные иконки `HTTP 200`, 0 горизонтального скролла на мобильном (`390×844`) и десктопе (`1440×900`).
   - Все 7 микро-анимаций: перекатывающийся тултип (rail + top-right), squash-and-stretch на rail, FLIP-модалка + возврат фокуса + послойный `Escape`, таб-пилюля + одометр команды, peeking-карусель, `Copy → Check` + тост, живой поиск (включая закрытие по `Escape` и совпадение результатов с фильтрацией по `Enter`).
