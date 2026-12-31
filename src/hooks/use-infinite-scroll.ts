"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { Page } from "@/lib/pagination";
import { useListRestore } from "@/hooks/use-list-restore";
import { appendPage, mergeRefreshedFirstPage } from "@/lib/infinite-list";

// Drives endless (cursor-based) scrolling for a list. `loadMore` is a closure over a server action; it takes the current cursor and resolves the next page. Attach `sentinelRef` to an element below the list — when it scrolls into view the next page is fetched and appended.
//
// `itemKey` identifies an item across pages, so a refreshed first page can be merged in without listing anything twice. Pass `restoreKey` (unique per query) to have Back/Forward return to the pages and scroll offset the user left — see useListRestore.
export function useInfiniteScroll<T>(
  initialItems: T[],
  initialCursor: string | null,
  loadMore: (cursor: string) => Promise<Page<T>>,
  { itemKey, restoreKey }: { itemKey: (item: T) => string; restoreKey?: string },
) {
  // Callers give this component a `key` tied to the query (search/filter), so a new query remounts it and these initial values seed a clean slate, and any in-flight load from the previous query is torn down with the old instance.
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  // The same query re-rendered by the server (router.refresh(), e.g. once a background import lands) keeps this instance and its state, so the fresh first page arrives only as new props. Fold it in during render, React's "adjust state when a prop changes" pattern, rather than ignoring it until a full reload.
  const [firstPage, setFirstPage] = useState({ items: initialItems, cursor: initialCursor });
  if (initialItems !== firstPage.items) {
    const fresh = { items: initialItems, cursor: initialCursor };
    const merged = mergeRefreshedFirstPage({ items, cursor }, firstPage.cursor, fresh, itemKey);
    setFirstPage(fresh);
    setItems(merged.items);
    setCursor(merged.cursor);
  }
  const [error, setError] = useState(false);
  const [isPending, startTransition] = useTransition();
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // Guards against overlapping loads: the observer can fire again before the transition flips isPending, which would fetch the same cursor twice.
  const loadingRef = useRef(false);

  useListRestore({
    restoreKey,
    items,
    cursor,
    initialCount: initialItems.length,
    restore: (savedItems, savedCursor) => {
      setItems(savedItems);
      setCursor(savedCursor);
    },
  });

  const load = useCallback(() => {
    if (loadingRef.current || cursor === null) return;
    loadingRef.current = true;
    setError(false);
    startTransition(async () => {
      try {
        const page = await loadMore(cursor);
        setItems((prev) => appendPage(prev, page.items, itemKey));
        setCursor(page.nextCursor);
      } catch {
        setError(true);
      } finally {
        loadingRef.current = false;
      }
    });
  }, [cursor, loadMore, itemKey]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || cursor === null) return;
    // Preload before the sentinel is actually visible so scrolling stays smooth.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) load();
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [load, cursor]);

  return {
    items,
    hasMore: cursor !== null,
    isPending,
    error,
    sentinelRef,
    loadMore: load,
  };
}
