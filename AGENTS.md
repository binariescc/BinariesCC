# AGENTS.md — Инженерный гайд `binaries.cc`

Практический контракт для AI-агентов и разработчиков, работающих с репозиторием `binaries.cc`.
Каждое правило ниже соответствует реальному состоянию кодовой базы — не нарушай зафиксированные контракты и не вноси «косметических» упрощений за счёт визуального качества или физики анимаций.

---

## 1. О проекте и стеке

- **Назначение:** Zero-VPS каталог нативных Linux-бинарников, игр и инструментов разработки (`binaries.cc`) с админ-панелью публикации (`/admin`), OAuth2-авторизацией (Google + GitHub), хранилищем артефактов на **Hugging Face Hub** (основной CDN `binariescc/binaries`, опциональное зеркало SourceForge FRS), сборкой `.tar.zst` / `.pkg.tar.zst` / `.deb` / `.rpm` / `.apk` и динамически генерируемыми подписанными репозиториями **Arch (`pacman`)**, **Debian/Ubuntu (`apt`)**, **Fedora/RHEL (`dnf`)** и **Alpine (`apk`)**.
- **Деплой:** статическая сборка (`output: 'static'` в `web/astro.config.mjs`) → `web/dist/` + серверные **Cloudflare Pages Functions** (`functions/`) и база **Cloudflare D1** (`binariescc-db`, миграции `migrations/`). Деплой идёт строго через git push в `main` (автодеплой Cloudflare Pages из GitHub — ручной `wrangler pages deploy` запрещён).
- **Жёсткий стек (менять запрещено):**
  - `astro` `^5.12.0` + `@astrojs/sitemap`
  - `tailwindcss` `^4.1.0` + `@tailwindcss/vite` `^4.1.0`
  - `typescript` `^5.8.0` (`astro/tsconfigs/strict`) + `@astrojs/check`
  - `@lucide/astro` `^0.511.0`
  - `@fontsource-variable/inter` `^5.3.2` (полный кириллический сабсет) + `@fontsource-variable/jetbrains-mono` `^5.2.5`
  - Cloudflare Pages Functions (`functions/` + `functions/tsconfig.json`) + Cloudflare D1 (`migrations/*.sql`)
  - `pnpm` workspace (`pnpm-workspace.yaml` → `packages: ['web']`)
  - **Zero React / Zero Vue / Zero клиентских фреймворков.** Весь интерактив — чистый TypeScript поверх статического HTML (`~11.6 kB gzip` для `/`, `~15.4 kB gzip` для `/admin`, общий `spring` `~1.0 kB gzip`).
- **Язык UI:** строго русский (`<html lang="ru">`). Технические метаданные пакетов (`tagline`, `description`, `license`, имена пакетов) и CLI-команды — на английском; подписи интерфейса, `short_label`, тосты, заголовки и `aria-label` — на русском.
- **Команды из корня репозитория:**
  - `pnpm dev` — локальный dev-сервер Astro
  - `pnpm test` — юнит-тесты `node --test tests/*.test.mjs` (`pacman-db.ts`, `validation.ts`, 0 внешних зависимостей)
  - `pnpm check` — строгий `astro check` (`web/`) + `tsc -p functions/tsconfig.json --noEmit` (`functions/`)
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

### Полная карта файлов (`web/src/`, `functions/`, `migrations/`)

| Файл | Ответственность |
| :--- | :--- |
| **Данные и утилиты (`web/src/`)** | |
| `data/repos.ts` | Единый `PACKAGE_MANAGERS` (`['apt', 'pacman', 'dnf', 'apk']`) и 4 карточки `REPO_SETUP_CARDS` |
| `data/hero-slides.ts` | Типизированный `HERO_SLIDES` (`HeroSlideAction` / `HeroSlideVisual` discriminated unions) |
| `lib/icons.ts` | Единый `APP_ICON_KINDS` и `APP_ICON_META` (пресеты `/icons/*` для карусели и `/admin`, `clipSquare`, `opticalPad`) |
| `lib/catalog.ts` | Типы (`CatalogItem`, `CatalogArtifact`, `RailSection`, `InstallTab`), `INSTALL_TABS`, `RAIL_SECTION_TITLES`, `getArtifactForTab`, `getDownloadArtifact`, `getInstallCommand` (`sudo pacman -S binariescc/<slug>` / `curl -fsSL`), единый `matchesCatalogQuery` |
| **Модульные стили (5 слоёв)** | |
| `styles/main.css` | Точка входа: `tailwindcss`, `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono` и 4 слоя |
| `styles/tokens.css` | `@theme` (`--font-sans`, `--font-mono`, `--ease-out`, `--ease-spring-pill`, `--ease-spring-sheet`) + палитры dark (default) и light |
| `styles/base.css` | `@layer base`: глобальное скрытие скроллбаров, сглаживание шрифтов, переходы темы, блокировка скролла под модалкой (`[data-modal-open="true"]`), `:focus-visible`; `@layer utilities`: `.mono-num` |
| `styles/components.css` | `@layer components`: `.surface-tile`, `.surface-panel`, `.surface-float`, `.pill-search`, `.pill-btn-*`, `.pill-badge`, `.pill-radio-*`, `.field-input`, `.kbd-cap`, `.pill-tabs-list`, `.code-strip`, `.code-scroll-fade`, бэкдропы/дропдауны/поповер/модалка/тост |
| `styles/motion.css` | `@layer components`: `.rail-active-pill`, `.rail-hover-pill`, `.reel-tooltip-*`, `.carousel-track`, `.tab-active-pill`, `.cmd-reel-*`, `.copy-roll-*`, `.cascade-enter`, `.brand-mark[data-pulse]`, нативный пружинный вход `.catalog-sheet` / `.admin-sheet` поверх `root`, cross-document `@view-transition` для статических правовых страниц (`legal-sheet` с `height: auto`, `legal-active-pill`) и `@media (prefers-reduced-motion: reduce)` |
| **Лэйаут, страницы и Astro-компоненты** | |
| `layouts/BaseLayout.astro` | HTML-оболочка (`lang="ru" data-theme="dark"`), `noindex`-поддержка, импорт `main.css`, inline-скрипт синхронного восстановления темы из `localStorage` до первого рендера (0 FOUC) |
| `pages/index.astro` | Тонкая сборка витрины (`apps`, `games`, `devcli`, `repos`, `#empty-state`, футер правовых страниц) и запуск `initApp()` |
| `pages/admin.astro` | Админ-панель (`noindex`): 3 вкладки («Публикация» с live-превью, «Пакеты», «Пользователи»), вход Google/GitHub OAuth |
| `pages/privacy.astro`, `terms.astro`, `dmca.astro` | Правовые страницы на базе `<LegalShell />` с пружинным морфингом активной пилюли между страницами |
| `components/AppIcon.astro` | Рендер локальной иконки по `APP_ICON_META` (`sm`/`md`/`lg`/`xl`, `rounded-[22%]` для `clipSquare`) |
| `components/CopyButton.astro` | Единая переиспользуемая кнопка с 2-слотным перекатом `Copy → Check` (repo-карточки, команда и SHA256 в модалке) |
| `components/LeftRail.astro` | Свободный `76px` десктоп-rail (`lg:flex`, без `border-r`), `#brand-home-btn`, 6 разделов (`⌘1`…`⌘6`), `#rail-hover-pill`, `#rail-active-pill`, `#rail-tooltip-anchor` |
| `components/MobileNav.astro` | Горизонтальная pill-полоса разделов для `< lg` (`Главная`, `Программы`, `Игры`, `CLI`, `Репозитории`) |
| `components/TopBar.astro` | Мобильный бренд-кнопка, WAI-ARIA combobox-поиск (`#catalog-search`, `#search-dropdown`), `#top-tooltip-anchor`, `#btn-catalog-theme`, `#btn-account`, `<AccountPopover />` |
| `components/AccountPopover.astro` | Origin-aware поповер (`#account-popover`): вход Google/GitHub, профиль, выбор `PACKAGE_MANAGERS`, сохранённые пакеты, ссылка на `/admin` для админов, удаление аккаунта |
| `components/HeroCarousel.astro` | Peeking-карусель по `HERO_SLIDES` + круглые `#carousel-prev` / `#carousel-next` снизу справа |
| `components/LegalShell.astro` | Общая оболочка правовых страниц с перекатывающейся pill-навигацией и `view-transition-name` |
| `components/RepoCard.astro` | Карточка подключения репозитория (`title`, `manager`, `note`, `.code-strip` + `.code-scroll-fade` + `<CopyButton />`) |
| `components/DetailModal.astro` | Диалог `520px` (`#detail-modal-scrim`/`sheet`/`inner`), табы `INSTALL_TABS` + `#modal-tab-pill`, 5-слотный одометр `#modal-cmd-track`, SHA256, зеркала, `Сохранить` + `Скачать` |
| `components/Toast.astro` | Нижний правый pill-тост (`#pill-toast`, `#pill-toast-text`) |
| **Клиентские TypeScript-контроллеры (`web/src/scripts/`)** | |
| `scripts/spring.ts` | `Spring1D` (3 подшага semi-implicit Euler), пресеты `SPRING_SNAPPY`, `SPRING_PLAYFUL` и demand-driven драйвер `createSpringLoop()` |
| `scripts/reel-tooltip.ts` | `ReelTooltipController` + `mountReelTooltipGroup()` для левого rail и верхних кнопок |
| `scripts/clipboard.ts` | `createFeedbackController()`: `showToast`, `pulseBrand`, `copyText` (с `WeakMap`-таймерами) + биндинг `[data-copy-snippet]` |
| `scripts/preferences.ts` | `createPreferencesController()`: тема, пакетный менеджер, синхронизация профиля/сохранённых с `/api/auth/me` & `/api/auth/preferences`, `#account-popover` |
| `scripts/carousel.ts` | `createCarouselController()`: peeking-трек, `maxOffset`-кламп, `[data-hero-open]` и `[data-hero-nav]` |
| `scripts/catalog-sync.ts` | `syncLiveCatalog()`: гидратация каталога из `/api/catalog` и динамический рендер карточек (`buildAppTileCard` / `buildGameRowCard`) |
| `scripts/search.ts` | `createSearchController()`: живой дропдаун поверх бэкдропа, навигация `ArrowDown/Up/Enter/Escape`, `dismissedByEscape` |
| `scripts/modal.ts` | `createModalController()`: FLIP-морф карточки в диалог (открытие и возврат в `sourceEl`), пружинная пилюля табов, одометр команды, зеркала, копирование, возврат фокуса |
| `scripts/navigation.ts` | `createNavigationController()`: активный кружок rail со squash-and-stretch, пружинная смена разделов + title-reel, фильтрация секций, каскад тайлов и `См. все` |
| `scripts/app.ts` | Тонкий оркестратор (`~127` строк): связывает контроллеры витрины, глобальные хоткеи (`⌘K`, `⌘1`…`⌘6`, послойный `Escape`), `resize` и `syncLiveCatalog()` |
| `scripts/admin.ts` | Тонкий оркестратор `/admin` (`~465` строк): табы, форма публикации, общий хелпер `createSlidingPill()` и связка контроллеров |
| `scripts/admin-preview.ts` | Live-превью карточки пакета (`tile` / `game row`) с безопасным фолбэком иконки и `formatHumanBytes` |
| `scripts/admin-upload.ts` | Drag-n-drop, чанковая загрузка в буфер Google Drive и автоизвлечение метаданных из имени файла |
| `scripts/admin-jobs.ts` | Журнал сборок `build_jobs`, demand-driven поллинг и автопауза по `visibilitychange` |
| `scripts/admin-packages.ts`, `admin-users.ts`, `gdrive-upload.ts` | Управление пакетами (бейджи `SF`/`HF`/`VK`, мультиарх-пилюли и инлайн-редактирование), пользователями/ролями и Drive-клиент |
| **Backend: Cloudflare Pages Functions, D1 и тесты (`functions/`, `migrations/`, `tests/`)** | |
| `functions/_lib/env.ts`, `auth.ts`, `crypto.ts`, `vk.ts`, `validation.ts`, `tar-gzip.ts`, `openpgp.ts`, `repo-download.ts`, `pacman-db.ts`, `apt-repo.ts`, `rpm-repo.ts`, `apk-repo.ts` | Типы окружения `Env`, OAuth2 state/сессии (`bcc_session`), HMAC-SHA256 webhook, единые валидаторы и CSRF `assertSameOriginRequest`, нативный WebCrypto OpenPGP Ed25519 подписант, генераторы индексов `pacman` / `apt` / `dnf` / `apk` из D1 (0 зависимостей) |
| `functions/api/catalog.ts` | Публичный JSON каталога из D1 (`packages` + `artifacts`) |
| `functions/api/auth/*` | Google OAuth2, GitHub OAuth2, `me`, `preferences`, `logout`, `account` (удаление аккаунта; все мутации под `assertSameOriginRequest`) |
| `functions/api/admin/*` | `_middleware.ts` (проверка роли `admin` / `X-Admin-Secret` + CSRF `assertSameOriginRequest`), `publish.ts`, `upload/init.ts`, `jobs.ts`, `packages.ts`, `users.ts` |
| `functions/api/internal/webhook.ts` | HMAC-подписанный коллбэк от `binariescc-builder`: запись метаданных, артефактов (`mirror_url`, `repo_meta_json`), очистка устаревших артефактов при смене версии, PGP-подписи и статусы сборок в D1 |
| `functions/dl/[slug]/[format].ts` | Публичный редирект скачивания (`.tar.zst`, `.pkg.tar.zst`, `.deb`, `.rpm`, `.apk`): приоритет `mirror_url` (Hugging Face Hub CDN) + инкремент `downloads_count` |
| `functions/repo/arch/[arch]/[file].ts` | Динамический Arch `pacman` репозиторий: `binariescc.db`, `.files`, `.pkg.tar.zst` (302 → CDN) и `.sig` (detached Ed25519) |
| `functions/repo/apt/[[path]].ts` | Динамический Debian/Ubuntu APT репозиторий: подписанный `InRelease` / `Release.gpg`, `Packages[.gz]`, `by-hash`, `pool/main/<slug>/<file>.deb` |
| `functions/repo/rpm/[[path]].ts` | Динамический Fedora/RHEL DNF репозиторий: `binariescc.repo`, `repomd.xml` + `repomd.xml.asc`, `primary.xml.gz`, `packages/<file>.rpm` |
| `functions/repo/apk/[arch]/[file].ts` | Динамический Alpine APK репозиторий: RSA-4096 подписанный `APKINDEX.tar.gz` (2 gzip-потока `abuild-tar --cut`) и `<slug>-<ver>.apk` |
| `migrations/0001_init.sql`…`0004_multi_distro_repos.sql` | Схема D1: `packages`, `artifacts` (`tarball`/`arch`/`deb`/`rpm`/`apk`, `repo_meta_json`, `pgp_sig_b64`, `pkgrel`, `mirror_url`), `build_jobs`, `users`, `sessions` |
| `tests/pacman-db.test.mjs`, `tests/validation.test.mjs`, `tests/multi-distro-repos.test.mjs` | Встроенные `node:test` юнит-тесты генераторов Arch/APT/DNF/APK (с реальной проверкой `gpg --verify` и `openssl dgst`), валидаторов и CSRF-гарда |

### Правила против деградации кода
- **Один файл — одна зона ответственности.** Не превращай `pages/index.astro`, `pages/admin.astro`, `scripts/app.ts` или `scripts/admin.ts` в god-файлы. Новая подсистема = новый сфокусированный компонент/контроллер.
- **Единый источник правды (никаких дублей):**
  - Поиск и в дропдауне (`search.ts`), и в фильтрации сетки (`navigation.ts`) обязан вызывать `matchesCatalogQuery()` из `lib/catalog.ts`.
  - Валидация метаданных пакетов и CSRF-проверка cookie-мутаций живут только в `functions/_lib/validation.ts`.
  - Пресеты локальных иконок живут только в `APP_ICON_KINDS` / `APP_ICON_META` (`lib/icons.ts`), список пакетников — только в `PACKAGE_MANAGERS` (`data/repos.ts`), табы модалки — только в `INSTALL_TABS` (`lib/catalog.ts`).
  - Любая кнопка копирования использует `<CopyButton />` (не дублируй разметку `.copy-roll-*`).
- **Чистый каскад Tailwind CSS 4:** все компонентные классы (`components.css`, `motion.css`) обязаны находиться внутри `@layer components`, чтобы утилиты Tailwind (`text-[var(--link-accent)]`, `bg-transparent`, `data-[active=true]:bg-[var(--primary)]`) переопределяли их без `!important`. Единственное допустимое `!important` — сброс `transform: none !important` в `@media (prefers-reduced-motion: reduce)`.
- **Никакого мёртвого кода:** не добавляй неиспользуемые CSS-переменные, поля схемы или неиспользуемые npm-зависимости.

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
| Вторичный текст | `--muted-foreground` / `--subtle-foreground` | `#a1a4ae` / `#828590` | `#55555a` / `#6c6c72` |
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

## 6. Как опубликовать новое приложение / пакет

Публикация идёт динамически через `/admin` → `binariescc-builder` (GitHub Actions) → Hugging Face Hub CDN (`binariescc/binaries`, опционально SourceForge FRS) → HMAC webhook → D1:

1. **Иконка (опционально локальный пресет):** официальный SVG/PNG в `web/public/icons/<slug>.(svg|png)` с записью в `web/src/lib/icons.ts` — либо прямая HTTPS-ссылка в поле `icon_url` при публикации. Для квадратных иконок включай `clip_square`.
2. **Публикация в `/admin`:** загрузи архив (`.tar.zst`, `.tar.gz`, `.tar.xz`, `.zip`, `.AppImage` — чанками в буфер Google Drive) или укажи прямую HTTPS-ссылку релиза, заполни метаданные (`slug`, `name`, `version`, `category`, `short_label`, `tagline`, `description`, `license`, `arch`, `libc`). Опциональные хуки `.binariescc/{postinstall,postremove}.sh` внутри архива автоматически оборачиваются под жизненный цикл каждого дистрибутива.
3. **Автосборка и подпись:** `binariescc-builder` перепаковывает исходник в `.tar.zst`, Arch `.pkg.tar.zst` (Ed25519 `.sig`), Debian `.deb`, Fedora `.rpm` (Ed25519 подпись) и Alpine `.apk` (RSA-4096 подпись + `Q1...` control checksum), одним атомарным коммитом заливает на Hugging Face Hub (`binariescc/binaries`) и обновляет D1 через `/api/internal/webhook`.
4. **Мгновенная доступность:** пакет сразу появляется на витрине (`/`), по прямым ссылкам `/dl/<slug>/<format>` и во всех 4 подписанных репозиториях (`/repo/arch/$arch`, `/repo/apt`, `/repo/rpm/$basearch`, `/repo/apk`).

---

## 7. Чек-лист перед каждым коммитом

Перед коммитом обязательно проверь все пункты:

1. **Тесты, типы и функции:** `pnpm test` (`node --test tests/*.test.mjs` → 0 failed) и `pnpm check` (`astro check` + `tsc -p functions/tsconfig.json --noEmit` → **0 errors / 0 warnings / 0 hints**).
2. **Production-сборка:** `pnpm build` проходит без ошибок и предупреждений; проверь размер клиентского JS-чанка `/` в `web/dist/_astro/` (держи лёгким, ориентир **< 12 kB gzip**; текущий эталон `~11.6 kB gzip`).
3. **Кириллические шрифты:** в `web/dist/_astro/` присутствуют `inter-cyrillic-*.woff2` и `jetbrains-mono-cyrillic-*.woff2`.
4. **Запрещённые паттерны и мёртвый код:**
   ```bash
   ! grep -rnE "backdrop-filter|transition:\s*all|ease-in\b|scale\(0\)" web/src/styles/
   ```
   Проверь, что не осталось неиспользуемых CSS-переменных, мёртвых экспортов и `!important` в `.astro`/`.css` (кроме блока `prefers-reduced-motion`).
5. **Деплой:** коммить только целевые файлы (никогда не коммить `.dev.vars`, приватные ключи или временные файлы), пуш в `origin/main` → проверь зелёный автодеплой Cloudflare Pages через `gh api`.
6. **Визуальная и интерактивная проверка в браузере:**
   - Обе темы (`dark` и `light`), 0 ошибок консоли, все локальные иконки `HTTP 200`, 0 горизонтального скролла на мобильном (`390×844`) и десктопе (`1440×900`).
   - Все 7 микро-анимаций: перекатывающийся тултип (rail + top-right), squash-and-stretch на rail, FLIP-модалка + возврат фокуса + послойный `Escape`, таб-пилюля + одометр команды, peeking-карусель, `Copy → Check` + тост, живой поиск (включая закрытие по `Escape` и совпадение результатов с фильтрацией по `Enter`), плюс переходы `/` ↔ `/admin` ↔ `/privacy` без сжатия пропорций.
