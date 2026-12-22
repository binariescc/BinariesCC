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
    note: 'Подписанный GPG-репозиторий · amd64 и arm64',
    snippet:
      'sudo install -d -m 755 /etc/apt/keyrings && curl -fsSL https://binaries.cc/repo/gpg.asc | sudo tee /etc/apt/keyrings/binariescc.asc >/dev/null && echo "deb [signed-by=/etc/apt/keyrings/binariescc.asc] https://binaries.cc/repo/apt stable main" | sudo tee /etc/apt/sources.list.d/binariescc.list >/dev/null && sudo apt update',
  },
  {
    id: 'pacman',
    title: 'Arch Linux',
    manager: 'pacman',
    note: 'Подписанный GPG-репозиторий · x86_64 и aarch64',
    snippet:
      "curl -fsSL https://binaries.cc/repo/arch/gpg.asc | sudo pacman-key --add - && sudo pacman-key --lsign-key CC1A93A0F02512D65952E7F825BF97EF7CAEC6D6 && printf '\\n[binariescc]\\nSigLevel = Required DatabaseOptional\\nServer = https://binaries.cc/repo/arch/$arch\\n' | sudo tee -a /etc/pacman.conf >/dev/null && sudo pacman -Sy",
  },
  {
    id: 'dnf',
    title: 'Fedora и RHEL',
    manager: 'dnf',
    note: 'Подписанный GPG-репозиторий · x86_64 и aarch64',
    snippet:
      'sudo curl -fsSL https://binaries.cc/repo/rpm/binariescc.repo -o /etc/yum.repos.d/binariescc.repo && sudo dnf makecache',
  },
  {
    id: 'apk',
    title: 'Alpine Linux',
    manager: 'apk',
    note: 'Подписанный RSA-репозиторий · x86_64 и aarch64',
    snippet:
      'sudo wget -qO /etc/apk/keys/binariescc.rsa.pub https://binaries.cc/repo/apk/binariescc.rsa.pub && echo "https://binaries.cc/repo/apk" | sudo tee -a /etc/apk/repositories >/dev/null && sudo apk update',
  },
];
