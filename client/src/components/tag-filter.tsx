import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, Tag as TagIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { apiRequest, errorMessage } from "../api/client";
import { localize } from "../api/translations";
import type { Page, Tag } from "../api/types";
import { ErrorAlert } from "./error-alert";

const TAG_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;
const SCROLL_THRESHOLD_PX = 80;

interface TagFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  uncategorized?: boolean;
  onUncategorizedChange?: (value: boolean) => void;
}

export function TagFilter({ selected, onChange, uncategorized = false, onUncategorizedChange }: TagFilterProps) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  const query = useInfiniteQuery({
    queryKey: ["tags", "filter", { q: debouncedSearch }],
    initialPageParam: 1,
    enabled: open,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({
        page: String(pageParam),
        pageSize: String(TAG_PAGE_SIZE),
      });
      if (debouncedSearch) params.set("q", debouncedSearch);
      return apiRequest<Page<Tag>>("GET", `/tags?${params.toString()}`);
    },
    getNextPageParam: (lastPage) =>
      lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
  });

  const tags = useMemo(() => {
    const seen = new Set<string>();
    const items: Tag[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const tag of page.items) {
        if (!seen.has(tag.id)) {
          seen.add(tag.id);
          items.push(tag);
        }
      }
    }
    return items;
  }, [query.data]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [debouncedSearch]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  useEffect(() => {
    if (!open || !hasNextPage) return;
    const root = listRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { root, rootMargin: `${SCROLL_THRESHOLD_PX}px` },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [open, hasNextPage, isFetchingNextPage, fetchNextPage, tags.length]);

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    if (!hasNextPage || isFetchingNextPage) return;
    const el = event.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_THRESHOLD_PX) {
      void fetchNextPage();
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline">
          <TagIcon />
          Tags{selected.length ? ` (${selected.length})` : ""}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[90vw]">
        <p className="font-medium">Filter by tags</p>
        <Input
          aria-label="Search tags"
          placeholder="Search tags"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {query.isLoading ? <p role="status" className="mt-2 text-sm text-muted-foreground">Loading…</p> : null}
        {query.isError ? <ErrorAlert message={errorMessage(query.error)} /> : null}
        <div ref={listRef} onScroll={handleScroll} className="mt-3 max-h-64 space-y-1 overflow-auto">
          {!query.isLoading && !query.isError && tags.length === 0 ? (
            <p className="px-2 py-1 text-sm text-muted-foreground">No tags found.</p>
          ) : null}
          {tags.map((tag) => (
            <label key={tag.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm">
              <Checkbox
                checked={selected.includes(tag.id)}
                onCheckedChange={(checked) => {
                  onChange(checked === true
                    ? [...new Set([...selected, tag.id])]
                    : selected.filter((id) => id !== tag.id));
                }}
              />
              {localize(tag.name)}
            </label>
          ))}
          {hasNextPage ? <div ref={sentinelRef} aria-hidden="true" className="h-1" /> : null}
          {isFetchingNextPage ? (
            <p role="status" className="px-2 py-1 text-xs text-muted-foreground">Loading more…</p>
          ) : null}
        </div>
        {onUncategorizedChange ? (
          <label className="mt-3 flex items-center gap-2 text-sm">
            <Checkbox
              checked={uncategorized}
              onCheckedChange={(checked) => onUncategorizedChange(checked === true)}
            />
            Untagged
          </label>
        ) : null}
        <Button type="button" variant="ghost" onClick={() => {
          onChange([]);
          onUncategorizedChange?.(false);
        }}>
          Clear
        </Button>
      </PopoverContent>
    </Popover>
  );
}
