# binaries.cc

Zero-VPS Linux software catalog and signed multi-distro package repositories (**Arch `pacman`**, **Debian/Ubuntu `apt`**, **Fedora/RHEL/openSUSE `dnf`/`zypper`**, and **Alpine `apk`**) built with Astro 5, Tailwind CSS 4, TypeScript, Cloudflare Pages Functions, and Cloudflare D1.

Website: [https://binaries.cc](https://binaries.cc)

## Highlights

- **Static storefront with pure TypeScript interactivity:** zero React/Vue runtime overhead (`~11.6 kB gzip` for `/`), spring-physics micro-interactions, dark/light themes, keyboard shortcuts (`⌘K`, `⌘1`–`⌘6`), and full `prefers-reduced-motion` support.
- **Zero-VPS signed package repositories on Cloudflare Edge:**
  - **Arch Linux (`pacman`):** `/repo/arch/$arch/binariescc.db` + detached Ed25519 `.sig`
  - **Debian / Ubuntu (`apt`):** `/repo/apt` with native WebCrypto Ed25519 clearsigned `InRelease`, `Release.gpg`, `Packages.gz`, and `by-hash`
  - **Fedora / RHEL / openSUSE (`dnf`/`zypper`):** `/repo/rpm/binariescc.repo` with signed `repomd.xml.asc` and `primary.xml.gz`
  - **Alpine Linux (`apk`):** `/repo/apk` with RSA-4096 signed `APKINDEX.tar.gz` (`abuild-tar --cut`)
- **Automated builder pipeline:** [`binariescc/binariescc-builder`](https://github.com/binariescc/binariescc-builder) repacks releases into `.tar.zst`, `.pkg.tar.zst`, `.deb`, `.rpm`, and `.apk` via `nFPM`, preserving per-distro lifecycle hooks and cryptographic signatures.

## Local Development

```bash
pnpm install
pnpm dev      # Astro dev server
pnpm test     # Native node:test suite (OpenPGP, APT, DNF, APK, Arch, validation)
pnpm check    # Strict astro check + Cloudflare Functions tsc
pnpm build    # Static production build to web/dist/
```

## License

The `binaries.cc` website, Cloudflare Pages Functions API, and package repository generators are licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)**.

Distributed third-party packages retain their own respective original licenses. The `binaries.cc` name and brand marks remain the property of their respective owners.
