export const PACKAGE_MANAGERS = ['apt', 'pacman', 'dnf', 'apk'] as const;

export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

export interface RepoSetupCard {
  readonly id: PackageManager;
  readonly title: string;
  readonly manager: PackageManager;
  readonly note: string;
  readonly snippet: string;
}

export const REPO_SETUP_CARDS: readonly RepoSetupCard[] = [
  {
    id: 'apt',
    title: 'Debian и Ubuntu',
    manager: 'apt',
    note: 'Подписанный InRelease-репозиторий на Cloudflare R2.',
    snippet:
      'curl -fsSL https://repo.binaries.cc/gpg.asc | sudo tee /etc/apt/keyrings/binariescc.asc >/dev/null && echo "deb [signed-by=/etc/apt/keyrings/binariescc.asc] https://repo.binaries.cc/apt stable main" | sudo tee /etc/apt/sources.list.d/binariescc.list',
  },
  {
    id: 'pacman',
    title: 'Arch Linux',
    manager: 'pacman',
    note: 'zstd-база пакетов с GPG-подписями.',
    snippet:
      'printf "\\n[binariescc]\\nSigLevel = Required DatabaseOptional\\nServer = https://repo.binaries.cc/arch/$arch\\n" | sudo tee -a /etc/pacman.conf && sudo pacman -Sy',
  },
  {
    id: 'dnf',
    title: 'Fedora и RHEL',
    manager: 'dnf',
    note: 'Метаданные createrepo_c с подписью repomd.xml.',
    snippet:
      'sudo dnf config-manager addrepo --from-repofile=https://repo.binaries.cc/rpm/binariescc.repo && sudo dnf makecache',
  },
  {
    id: 'apk',
    title: 'Alpine Linux',
    manager: 'apk',
    note: 'Статические musl-сборки с RSA-подписью APKINDEX.',
    snippet:
      'sudo wget -qO /etc/apk/keys/binariescc.rsa.pub https://repo.binaries.cc/apk/binariescc.rsa.pub && echo "https://repo.binaries.cc/apk/edge/main" | sudo tee -a /etc/apk/repositories',
  },
];
