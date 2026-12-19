import type { CollectionEntry } from 'astro:content';
import { PACKAGE_MANAGERS, type PackageManager } from '../data/repos';
import { APP_ICON_META } from './icons';

export type CatalogEntry = CollectionEntry<'items'>;
export type CatalogCategory = CatalogEntry['data']['category'];
export type CatalogArch = CatalogEntry['data']['arch'][number];
export type CatalogLibc = CatalogEntry['data']['libc'];
export type RailSection = 'all' | 'apps' | 'games' | 'devcli' | 'repos' | 'saved';
export type InstallTab = 'binary' | PackageManager;
export type ArtifactFormat = 'tarball' | 'arch' | 'deb' | 'rpm';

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

export interface GroupedCatalog {
  readonly all: readonly CatalogEntry[];
  readonly apps: readonly CatalogEntry[];
  readonly games: readonly CatalogEntry[];
  readonly devCli: readonly CatalogEntry[];
  readonly serialized: readonly CatalogItem[];
}

export function sortCatalogEntries(entries: readonly CatalogEntry[]): CatalogEntry[] {
  return [...entries].sort(
    (a, b) => b.data.updated_at.getTime() - a.data.updated_at.getTime()
  );
}

export function serializeCatalogItem({ data }: CatalogEntry): CatalogItem {
  const icon = APP_ICON_META[data.icon_kind];

  return {
    name: data.name,
    slug: data.slug,
    version: data.version,
    category: data.category,
    shortLabel: data.short_label,
    tagline: data.tagline,
    description: data.description,
    license: data.license,
    arch: data.arch,
    libc: data.libc,
    size: data.size,
    sha256: data.sha256,
    updatedAt: data.updated_at.toISOString().slice(0, 10),
    verified: data.verified,
    featured: data.featured,
    iconSrc: icon.src,
    clipSquare: Boolean(icon.clipSquare),
    binaryUrl: data.binary_url,
    mirrors: data.mirrors,
    repos: data.repos,
  };
}

export function groupCatalogEntries(entries: readonly CatalogEntry[]): GroupedCatalog {
  const all = sortCatalogEntries(entries);

  return {
    all,
    apps: all.filter((entry) => entry.data.category === 'apps'),
    games: all.filter((entry) => entry.data.category === 'games'),
    devCli: all.filter(
      (entry) => entry.data.category === 'dev' || entry.data.category === 'cli'
    ),
    serialized: all.map(serializeCatalogItem),
  };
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
    null
  );
}

export function getInstallCommand(
  item: Pick<CatalogItem, 'binaryUrl' | 'repos' | 'artifacts'>,
  tab: InstallTab
): string {
  const artifact = getArtifactForTab(item, tab);
  if (artifact) {
    const absUrl = artifact.url.startsWith('http')
      ? artifact.url
      : `https://binaries.cc${artifact.url}`;
    if (tab === 'binary') return `curl -fsSL ${absUrl} -o ${artifact.filename}`;
    if (tab === 'pacman') return `curl -fsSL ${absUrl} -o ${artifact.filename} && sudo pacman -U ./${artifact.filename}`;
    if (tab === 'apt') return `curl -fsSL ${absUrl} -o ${artifact.filename} && sudo apt install ./${artifact.filename}`;
    if (tab === 'dnf') return `curl -fsSL ${absUrl} -o ${artifact.filename} && sudo dnf install ./${artifact.filename}`;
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
