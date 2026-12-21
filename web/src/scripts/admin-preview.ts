export interface AdminPreviewState {
  readonly category: string;
  readonly name: string;
  readonly version: string;
  readonly shortLabel: string;
  readonly arch: string;
  readonly iconUrl: string;
  readonly fileSizeBytes: number | null;
}

export interface AdminPreviewController {
  update(): void;
}

export function formatHumanBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const digits = idx === 0 ? 0 : val >= 100 ? 1 : 2;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

function syncPreviewIcon(
  img: HTMLImageElement | null,
  fallback: HTMLElement | null,
  url: string
): void {
  if (!img || !fallback) return;
  const valid = url.startsWith('/icons/') || url.startsWith('https://');
  if (!valid) {
    img.removeAttribute('src');
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
    return;
  }
  if (img.getAttribute('src') !== url) {
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
    img.src = url;
  }
  if (img.complete && img.naturalWidth > 0) {
    img.classList.remove('hidden');
    fallback.classList.add('hidden');
  } else {
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
  }
}

function bindPreviewIconEvents(
  img: HTMLImageElement | null,
  fallback: HTMLElement | null
): void {
  if (!img) return;
  img.addEventListener('load', () => {
    if (img.getAttribute('src') && img.naturalWidth > 0) {
      img.classList.remove('hidden');
      fallback?.classList.add('hidden');
    }
  });
  img.addEventListener('error', () => {
    img.classList.add('hidden');
    fallback?.classList.remove('hidden');
  });
}

/**
 * Live catalog card preview (tile vs game row) in `/admin` publish panel.
 */
export function createAdminPreviewController(
  getState: () => AdminPreviewState
): AdminPreviewController {
  const previewModePill = document.getElementById('preview-mode-pill');
  const previewTileWrap = document.getElementById('preview-tile-wrap');
  const previewGameWrap = document.getElementById('preview-game-wrap');
  const previewTileIcon = document.getElementById('preview-tile-icon') as HTMLImageElement | null;
  const previewTileFallback = document.getElementById('preview-tile-fallback');
  const previewTileName = document.getElementById('preview-tile-name');
  const previewTileVersion = document.getElementById('preview-tile-version');
  const previewTileLabel = document.getElementById('preview-tile-label');
  const previewGameIcon = document.getElementById('preview-game-icon') as HTMLImageElement | null;
  const previewGameFallback = document.getElementById('preview-game-fallback');
  const previewGameName = document.getElementById('preview-game-name');
  const previewGameVersion = document.getElementById('preview-game-version');
  const previewGameLabel = document.getElementById('preview-game-label');
  const previewGameMeta = document.getElementById('preview-game-meta');

  bindPreviewIconEvents(previewTileIcon, previewTileFallback);
  bindPreviewIconEvents(previewGameIcon, previewGameFallback);

  const update = () => {
    const state = getState();
    const isGame = state.category === 'games';
    const name = state.name || (isGame ? 'Veloren' : 'Ghostty');
    const version = state.version || (isGame ? '0.17.0' : '1.1.3');
    const shortLabel = state.shortLabel || (isGame ? 'Voxel RPG' : 'GPU-терминал');
    const arch = state.arch || 'x86_64';
    const sizeText = state.fileSizeBytes !== null ? formatHumanBytes(state.fileSizeBytes) : '—';

    if (previewModePill) previewModePill.textContent = isGame ? 'game row' : 'tile';
    previewTileWrap?.classList.toggle('hidden', isGame);
    previewGameWrap?.classList.toggle('hidden', !isGame);

    if (previewTileName) previewTileName.textContent = name;
    if (previewTileVersion) previewTileVersion.textContent = version;
    if (previewTileLabel) previewTileLabel.textContent = shortLabel;
    syncPreviewIcon(previewTileIcon, previewTileFallback, state.iconUrl);

    if (previewGameName) previewGameName.textContent = name;
    if (previewGameVersion) previewGameVersion.textContent = version;
    if (previewGameLabel) previewGameLabel.textContent = shortLabel;
    if (previewGameMeta) previewGameMeta.textContent = `${sizeText} · ${arch}`;
    syncPreviewIcon(previewGameIcon, previewGameFallback, state.iconUrl);
  };

  return { update };
}
