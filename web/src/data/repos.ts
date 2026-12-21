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
    note: 'Репозиторий в подготовке · в карточках уже доступны .deb и .tar.zst',
    snippet:
      'curl -fsSL https://repo.binaries.cc/gpg.asc | sudo tee /etc/apt/keyrings/binariescc.asc >/dev/null && echo "deb [signed-by=/etc/apt/keyrings/binariescc.asc] https://repo.binaries.cc/apt stable main" | sudo tee /etc/apt/sources.list.d/binariescc.list',
  },
  {
    id: 'pacman',
    title: 'Arch Linux',
    manager: 'pacman',
    note: 'Подписанный GPG-репозиторий · x86_64 и aarch64',
    snippet:
      "curl -fsSL https://binaries.cc/repo/arch/gpg.asc | sudo pacman-key --add - && sudo pacman-key --lsign-key 136B0843878398253D26B1426B90AF238501BB2E && printf '\\n[binariescc]\\nSigLevel = Required DatabaseOptional\\nServer = https://binaries.cc/repo/arch/$arch\\n' | sudo tee -a /etc/pacman.conf >/dev/null && sudo pacman -Sy",
  },
  {
    id: 'dnf',
    title: 'Fedora и RHEL',
    manager: 'dnf',
    note: 'Репозиторий в подготовке · в карточках уже доступны .rpm и .tar.zst',
    snippet:
      'sudo dnf config-manager addrepo --from-repofile=https://repo.binaries.cc/rpm/binariescc.repo && sudo dnf makecache',
  },
  {
    id: 'apk',
    title: 'Alpine Linux',
    manager: 'apk',
    note: 'Репозиторий в подготовке · сейчас доступны .tar.zst в карточках',
    snippet:
      'sudo wget -qO /etc/apk/keys/binariescc.rsa.pub https://repo.binaries.cc/apk/binariescc.rsa.pub && echo "https://repo.binaries.cc/apk/edge/main" | sudo tee -a /etc/apk/repositories',
  },
];
