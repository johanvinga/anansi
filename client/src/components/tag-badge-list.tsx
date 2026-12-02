import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { localize } from "../api/translations";
import type { Translated } from "../api/types";

const DEFAULT_MAX_VISIBLE_TAGS = 5;

interface TagBadgeListProps {
  tags: Array<{ id: string; name: Translated }>;
  maxVisible?: number;
}

export function TagBadgeList({ tags, maxVisible = DEFAULT_MAX_VISIBLE_TAGS }: TagBadgeListProps) {
  if (tags.length === 0) return "—";

  const visible = tags.slice(0, maxVisible);
  const hidden = tags.slice(maxVisible);

  return (
    <div className="flex flex-wrap gap-1">
      {visible.map((tag) => (
        <Badge key={tag.id} variant="secondary">
          {localize(tag.name)}
        </Badge>
      ))}
      {hidden.length > 0 ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="outline" tabIndex={0}>
              +{hidden.length}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            {hidden.map((tag) => localize(tag.name)).join(", ")}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}
