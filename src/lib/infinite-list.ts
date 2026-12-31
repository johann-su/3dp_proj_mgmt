// Pure core of how an endless-scroll list (useInfiniteScroll) keeps its client-side pages in step with the server. The hook seeds its state from the server-rendered first page once, so without this a router.refresh() (the header import indicator fires one when a background import lands) would hand the list a fresh first page that it ignores: the new model only shows up after a full reload.

export type ListState<T> = { items: T[]; cursor: string | null };

// Folds a refreshed server first page into the list the user is looking at. `previousFirstCursor` is the cursor the previous first page came with, which tells whether the user has loaded pages past it since.
export function mergeRefreshedFirstPage<T>(
  current: ListState<T>,
  previousFirstCursor: string | null,
  fresh: ListState<T>,
  key: (item: T) => string,
): ListState<T> {
  // Nothing loaded past the first page: take the fresh one whole. Its cursor follows its own last item, so an item a new arrival pushed off the first page comes back with the next page.
  if (current.cursor === previousFirstCursor) return fresh;
  // Pages loaded past the first: put the fresh first page on top and keep the loaded tail and its cursor, so the pages the user scrolled through stay. An item the fresh page now holds leaves the tail, so one that moved up isn't listed twice.
  const onFirstPage = new Set(fresh.items.map(key));
  return {
    items: [...fresh.items, ...current.items.filter((item) => !onFirstPage.has(key(item)))],
    cursor: current.cursor,
  };
}

// Appends a loaded page, skipping items the list already shows: a refresh that landed while the page was loading may already have moved one of them into the first page.
export function appendPage<T>(items: T[], page: T[], key: (item: T) => string): T[] {
  const shown = new Set(items.map(key));
  return [...items, ...page.filter((item) => !shown.has(key(item)))];
}
