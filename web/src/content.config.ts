import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { APP_ICON_KINDS } from './lib/icons';

const mirrorSchema = z.object({
  label: z.string().min(1),
  region: z.string().min(1),
  url: z.string().url(),
});

const reposSchema = z.object({
  apt: z.string().min(1),
  pacman: z.string().min(1),
  dnf: z.string().min(1),
  apk: z.string().min(1),
});

const items = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/items' }),
  schema: z.object({
    name: z.string().min(1),
    slug: z.string().min(1),
    version: z.string().min(1),
    category: z.enum(['apps', 'games', 'dev', 'cli']),
    short_label: z.string().min(1),
    tagline: z.string().min(1),
    description: z.string().min(1),
    license: z.string().min(1),
    arch: z.array(z.enum(['x86_64', 'aarch64'])).min(1),
    libc: z.enum(['static', 'musl', 'glibc', 'appimage']),
    size: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    updated_at: z.coerce.date(),
    verified: z.boolean().default(true),
    featured: z.boolean().default(false),
    icon_kind: z.enum(APP_ICON_KINDS),
    binary_url: z.string().url(),
    mirrors: z.array(mirrorSchema).min(1),
    repos: reposSchema,
  }),
});

export const collections = { items };
