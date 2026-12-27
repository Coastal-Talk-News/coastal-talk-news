import {
  type Prisma,
  type ArticlePriority,
  type ArticleStatus,
  type Language,
  type TransactionClient,
} from '@coastal-talk-news/db';
import { cardSelect, type ArticleCardRow } from '../public/repository.js';

const mediaSelect = {
  select: { id: true, storageKey: true, width: true, height: true },
} as const;

const withRelations = {
  category: { select: { id: true, name: true } },
  media: mediaSelect,
  ogImage: mediaSelect,
} as const;

export type ArticleRow = Awaited<ReturnType<typeof findById>>;

export interface ListFilters {
  categoryId?: string;
  language?: Language;
  status?: ArticleStatus;
  priority?: ArticlePriority;
  /** Match each search word in the headline, summary or body. */
  search?: string;
  sort?: 'newest' | 'oldest';
}

export interface StatusCount {
  status: ArticleStatus;
  count: number;
}

function whereFromFilters(filters: Omit<ListFilters, 'search' | 'sort'>) {
  const { categoryId, language, status, priority } = filters;
  return {
    ...(categoryId ? { categoryId } : {}),
    ...(language ? { language } : {}),
    ...(status ? { status } : {}),
    ...(priority ? { priority } : {}),
  };
}

function searchWords(search = ''): Prisma.ArticleWhereInput[] {
  return (search.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).map((contains) => {
    const filter = { contains, mode: 'insensitive' } as const;
    return {
      OR: [{ headline: filter }, { summary: filter }, { contentText: filter }],
    };
  });
}

export function findById(db: TransactionClient, id: string) {
  return db.article.findUnique({ where: { id }, include: withRelations });
}

export async function list(
  db: TransactionClient,
  filters: ListFilters,
  page: { skip: number; take: number },
) {
  const where = {
    ...whereFromFilters(filters),
    AND: searchWords(filters.search),
  };
  const [rows, total] = await Promise.all([
    db.article.findMany({
      where,
      include: withRelations,
      ...page,
      orderBy: [
        { updatedAt: filters.sort === 'oldest' ? 'asc' : 'desc' },
        { id: 'asc' },
      ],
    }),
    db.article.count({ where }),
  ]);
  return { rows, total };
}

export async function countByStatus(
  db: TransactionClient,
  filters: Omit<ListFilters, 'status'>,
): Promise<StatusCount[]> {
  const grouped = await db.article.groupBy({
    by: ['status'],
    where: { ...whereFromFilters(filters), AND: searchWords(filters.search) },
    _count: { _all: true },
  });
  return grouped.map((row) => ({ status: row.status, count: row._count._all }));
}

export interface ArticleWriteData {
  /** Library pictures placed in the body, tracked in the same write. */
  imageIds?: string[];
  categoryId: string;
  language: Language;
  headline: string;
  summary: string;
  content: object;
  /** Sparse: only what differs from the default frame. */
  featuredImageLayout: object;
  contentText: string;
  youtubeUrl: string | null;
  tags: string[];
  priority: ArticlePriority;
  status: ArticleStatus;
  publicationDate: Date | null;
  endAt: Date | null;
  mediaId: string | null;
  ogImageId: string | null;
  seoTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
}

export function create(
  db: TransactionClient,
  { imageIds = [], ...data }: ArticleWriteData,
) {
  return db.article.create({
    data: {
      ...data,
      images: { create: imageIds.map((mediaId) => ({ mediaId })) },
    },
    include: withRelations,
  });
}

export function update(
  db: TransactionClient,
  id: string,
  data: Partial<ArticleWriteData>,
) {
  return db.article.update({ where: { id }, data, include: withRelations });
}

/** Keeps a published article's previous slug pointing at it, and drops the
 * new one from its own history if the editor is taking an old slug back. */
export async function recordSlugChange(
  db: TransactionClient,
  articleId: string,
  previous: string,
  next: string,
) {
  await db.articleSlugRedirect.deleteMany({ where: { slug: next, articleId } });
  await db.articleSlugRedirect.create({ data: { slug: previous, articleId } });
}

export function remove(db: TransactionClient, id: string) {
  return db.article.delete({ where: { id }, select: { id: true } });
}

export interface PublicSearchFilters {
  search: string;
  language?: Language;
}

export async function searchPublished(
  db: TransactionClient,
  filters: PublicSearchFilters,
  page: { skip: number; take: number },
): Promise<{ rows: ArticleCardRow[]; total: number }> {
  const AND = searchWords(filters.search);
  if (!AND.length) return { rows: [], total: 0 };
  const where: Prisma.ArticleWhereInput = {
    status: 'PUBLISHED',
    AND,
    ...(filters.language ? { language: filters.language } : {}),
    OR: [
      { endAt: null },
      { endAt: { isSet: false } },
      { endAt: { gt: new Date() } },
    ],
  };
  const [rows, total] = await Promise.all([
    db.article.findMany({
      where,
      select: cardSelect,
      ...page,
      orderBy: [{ publicationDate: 'desc' }, { id: 'asc' }],
    }),
    db.article.count({ where }),
  ]);
  return { rows, total };
}

/** Also returns whether the category has subcategories — a parent category
 * groups its children and can't take an article directly. */
export function findCategoryForAssignment(
  db: TransactionClient,
  categoryId: string,
) {
  return db.category.findUnique({
    where: { id: categoryId },
    select: { id: true, _count: { select: { children: true } } },
  });
}

export function mediaExists(db: TransactionClient, mediaId: string) {
  return db.mediaAsset.findUnique({
    where: { id: mediaId },
    select: { id: true },
  });
}
