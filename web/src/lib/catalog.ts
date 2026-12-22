import { PACKAGE_MANAGERS, type PackageManager } from '../data/repos';

export type CatalogCategory = 'apps' | 'games' | 'dev' | 'cli';
export type CatalogArch = 'x86_64' | 'aarch64';
export type CatalogLibc = 'static' | 'musl' | 'glibc' | 'appimage';
export type RailSection = 'all' | 'apps' | 'games' | 'devcli' | 'repos' | 'saved';
export type InstallTab = 'binary' | PackageManager;
export type ArtifactFormat = 'tarball' | 'arch' | 'deb' | 'rpm' | 'apk';

export const INSTALL_TABS: readonly InstallTab[] = ['binary', ...PACKAGE_MANAGERS];

export interface CatalogArtifact {
  readonly format: ArtifactFormat;
  readonly filename: string;
  readonly sizeBytes: number;
  readonly size: string;
  readonly sha256: string;
  readonly url: string;
}

export const RAIL_SECTION_TITLES: Record<RailSection, string> = {
  all: 'Главная',
  apps: 'Программы',
  games: 'Игры',
  devcli: 'CLI и разработка',
  repos: 'Репозитории',
  saved: 'Сохранённые',
};

export interface CatalogMirror {
  readonly label: string;
  readonly region: string;
  readonly url: string;
}

export type CatalogRepos = Record<PackageManager, string>;

export interface CatalogItem {
  readonly name: string;
  readonly slug: string;
  readonly version: string;
  readonly category: CatalogCategory;
  readonly shortLabel: string;
  readonly tagline: string;
  readonly description: string;
  readonly license: string;
  readonly arch: readonly CatalogArch[];
  readonly libc: CatalogLibc;
  readonly size: string;
  readonly sha256: string;
  readonly updatedAt: string;
  readonly verified: boolean;
  readonly featured: boolean;
  readonly iconSrc: string;
  readonly clipSquare: boolean;
  readonly binaryUrl: string;
  readonly mirrors: readonly CatalogMirror[];
  readonly repos: CatalogRepos;
  readonly artifacts?: Partial<Record<ArtifactFormat, CatalogArtifact>>;
  readonly downloadsCount?: number;
}

export function getArtifactForTab(
  item: Pick<CatalogItem, 'artifacts'>,
  tab: InstallTab
): CatalogArtifact | null {
  const artifacts = item.artifacts;
  if (!artifacts) return null;
  if (tab === 'binary') return artifacts.tarball ?? null;
  if (tab === 'pacman') return artifacts.arch ?? null;
  if (tab === 'apt') return artifacts.deb ?? null;
  if (tab === 'dnf') return artifacts.rpm ?? null;
  if (tab === 'apk') return artifacts.apk ?? null;
  return null;
}

export function getDownloadArtifact(
  item: Pick<CatalogItem, 'artifacts'>,
  tab: InstallTab
): CatalogArtifact | null {
  return (
    getArtifactForTab(item, tab) ??
    item.artifacts?.tarball ??
    item.artifacts?.arch ??
    item.artifacts?.deb ??
    item.artifacts?.rpm ??
    item.artifacts?.apk ??
    null
  );
}

export function getInstallCommand(
  item: Pick<CatalogItem, 'slug' | 'binaryUrl' | 'repos' | 'artifacts'>,
  tab: InstallTab
): string {
  const artifact = getArtifactForTab(item, tab);
  if (artifact) {
    const absUrl = artifact.url.startsWith('http')
      ? artifact.url
      : `https://binaries.cc${artifact.url}`;
    if (tab === 'binary') return `curl -fsSL ${absUrl} -o ${artifact.filename}`;
    if (tab === 'pacman') return `sudo pacman -S binariescc/${item.slug}`;
    if (tab === 'apt') return `sudo apt install ${item.slug}`;
    if (tab === 'dnf') return `sudo dnf install ${item.slug}`;
    if (tab === 'apk') return `sudo apk add ${item.slug}`;
  }
  return tab === 'binary' ? `curl -fsSLO ${item.binaryUrl}` : item.repos[tab];
}

export function matchesCatalogQuery(
  item: Pick<CatalogItem, 'name' | 'shortLabel' | 'tagline' | 'category' | 'libc'>,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  return (
    item.name.toLowerCase().includes(q) ||
    item.shortLabel.toLowerCase().includes(q) ||
    item.tagline.toLowerCase().includes(q) ||
    item.category.toLowerCase().includes(q) ||
    item.libc.toLowerCase().includes(q)
  );
}
