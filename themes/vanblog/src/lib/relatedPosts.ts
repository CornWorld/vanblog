export interface RelatedPostCandidate {
  id: string;
  title: string;
  pathname?: string;
  created?: string;
  category?: string;
  tags?: string[];
  private?: boolean;
  hasPassword?: boolean;
  password?: string;
  deleted?: boolean;
  status?: string;
  categoryName?: string;
}

export interface ScoredRelatedPost {
  id: string;
  title: string;
  pathname?: string;
  created?: string;
  categoryName?: string;
  score: number;
}

const TAG_WEIGHT = 3;
const CATEGORY_WEIGHT = 2;

/**
 * Select related public articles ordered by tag/category overlap and recency.
 * Strictly excludes current, private, password-protected, deleted, and non-published posts.
 */
export function selectRelatedPosts(
  current: Pick<RelatedPostCandidate, 'id' | 'category' | 'tags'>,
  candidates: ReadonlyArray<RelatedPostCandidate>,
  limit = 4,
): ScoredRelatedPost[] {
  if (limit <= 0 || candidates.length === 0) return [];
  const currentTags = new Set((current.tags ?? []).filter(Boolean));
  const currentCategory = current.category || '';
  if (currentTags.size === 0 && !currentCategory) return [];

  const scored: ScoredRelatedPost[] = [];
  for (const item of candidates) {
    if (!item || !item.id || item.id === current.id) continue;
    if (item.deleted || item.private || item.hasPassword || item.password) continue;
    if (item.status && item.status !== 'published') continue;

    let score = 0;
    if (currentCategory && item.category === currentCategory) {
      score += CATEGORY_WEIGHT;
    }
    if (currentTags.size > 0 && Array.isArray(item.tags)) {
      const seen = new Set<string>();
      for (const tag of item.tags) {
        if (tag && currentTags.has(tag) && !seen.has(tag)) {
          seen.add(tag);
          score += TAG_WEIGHT;
        }
      }
    }
    if (score > 0) {
      scored.push({
        id: item.id,
        title: item.title,
        pathname: item.pathname,
        created: item.created,
        categoryName: item.categoryName,
        score,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ta = a.created ? Date.parse(a.created) : 0;
    const tb = b.created ? Date.parse(b.created) : 0;
    if (tb !== ta) return tb - ta;
    return a.id.localeCompare(b.id);
  });

  return scored.slice(0, limit);
}
