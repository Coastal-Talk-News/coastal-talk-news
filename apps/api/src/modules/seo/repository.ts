import type { Prisma, TransactionClient } from '@coastal-talk-news/db';

const published = { status: 'PUBLISHED' } as const;
const activeCategory = { isActive: true } as const;

// "Missing" means unset or blank: the CMS saves a cleared field as null, but
// rows written by older code may hold an empty string.
const articleIssues = [
  { seoTitle: null },
  { seoTitle: '' },
  { metaDescription: null },
  { metaDescription: '' },
  { slug: null },
  { mediaId: null },
] satisfies Prisma.ArticleWhereInput[];

const categoryIssues = [
  { seoTitle: null },
  { seoTitle: '' },
  { metaDescription: null },
  { metaDescription: '' },
  { slug: null },
] satisfies Prisma.CategoryWhereInput[];

export async function countArticleIssues(db: TransactionClient) {
  const count = (where: Prisma.ArticleWhereInput) =>
    db.article.count({ where: { ...published, ...where } });
  const [
    publishedCount,
    missingSeoTitle,
    missingMetaDescription,
    missingSlug,
    missingFeaturedImage,
  ] = await Promise.all([
    count({}),
    count({ OR: articleIssues.slice(0, 2) }),
    count({ OR: articleIssues.slice(2, 4) }),
    count({ slug: null }),
    count({ mediaId: null }),
  ]);
  return {
    published: publishedCount,
    missingSeoTitle,
    missingMetaDescription,
    missingSlug,
    missingFeaturedImage,
  };
}

export async function countCategoryIssues(db: TransactionClient) {
  const count = (where: Prisma.CategoryWhereInput) =>
    db.category.count({ where: { ...activeCategory, ...where } });
  const [active, missingSeoTitle, missingMetaDescription, missingSlug] =
    await Promise.all([
      count({}),
      count({ OR: categoryIssues.slice(0, 2) }),
      count({ OR: categoryIssues.slice(2, 4) }),
      count({ slug: null }),
    ]);
  return { active, missingSeoTitle, missingMetaDescription, missingSlug };
}

const withIssues = { ...published, OR: articleIssues };

export function countArticlesWithIssues(db: TransactionClient) {
  return db.article.count({ where: withIssues });
}

export function findArticlesWithIssues(
  db: TransactionClient,
  page: { skip: number; take: number },
) {
  return db.article.findMany({
    where: withIssues,
    orderBy: [{ publicationDate: 'desc' }, { id: 'asc' }],
    ...page,
    select: {
      id: true,
      headline: true,
      publicationDate: true,
      seoTitle: true,
      metaDescription: true,
      slug: true,
      mediaId: true,
    },
  });
}

export function findCategoriesWithIssues(db: TransactionClient) {
  return db.category.findMany({
    where: { ...activeCategory, OR: categoryIssues },
    orderBy: [{ parentId: 'asc' }, { displayOrder: 'asc' }],
    select: {
      id: true,
      name: true,
      seoTitle: true,
      metaDescription: true,
      slug: true,
      parent: { select: { name: true } },
    },
  });
}

export function findSiteSettings(db: TransactionClient) {
  return db.siteSettings.findFirst({
    select: {
      siteName: true,
      defaultSeoTitle: true,
      defaultMetaDescription: true,
      logoMediaId: true,
      faviconMediaId: true,
      defaultOgImageId: true,
      googleSiteVerification: true,
      facebookUrl: true,
      instagramUrl: true,
      youtubeUrl: true,
      xUrl: true,
    },
  });
}
