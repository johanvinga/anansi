import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CATEGORIES_QUERY_KEY } from "../api/categories";
import { apiRequest, errorMessage } from "../api/client";
import { localize } from "../api/translations";
import type { Tag } from "../api/types";
import { ErrorAlert } from "./error-alert";
import { FormField } from "./form-field";
import { MultiSelect } from "./multi-select";

interface TagSelectorProps {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  onCreatingChange: (creating: boolean) => void;
}

export function TagSelector({ label, value, onChange, disabled, onCreatingChange }: TagSelectorProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [nameEn, setNameEn] = useState("");
  const [nameFr, setNameFr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const tags = useQuery({
    queryKey: ["tags"],
    queryFn: async () => (await apiRequest<{ items: Tag[] }>("GET", "/tags")).items,
  });

  async function createTag() {
    if (!nameEn.trim() || value.length >= 50) return;
    setError(null);
    onCreatingChange(true);
    try {
      const { tag } = await apiRequest<{ tag: Tag }>("POST", "/tags", {
        name: { en: nameEn.trim(), fr: nameFr.trim() || nameEn.trim() },
      });
      queryClient.setQueryData<Tag[]>(["tags"], (current) => [...(current ?? []).filter((item) => item.id !== tag.id), tag]);
      onChange([...value, tag.id]);
      setNameEn("");
      setNameFr("");
      setCreating(false);
      void queryClient.invalidateQueries({ queryKey: ["tags"] });
      void queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      onCreatingChange(false);
    }
  }

  function preventSubmit(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") event.preventDefault();
  }

  return (
    <div className="flex flex-col gap-3">
      {tags.isError ? (
        <>
          <ErrorAlert message={errorMessage(tags.error)} />
          <Button type="button" variant="outline" onClick={() => void tags.refetch()}>{t("catalogs.retryTags")}</Button>
        </>
      ) : null}
      <MultiSelect
        label={label}
        placeholder={t("catalogs.selectTags")}
        searchPlaceholder={t("catalogs.searchTags")}
        emptyMessage={t("catalogs.noTags")}
        removeLabel={(name) => t("catalogs.removeTag", { name })}
        options={(tags.data ?? []).map((tag) => ({ value: tag.id, label: localize(tag.name) }))}
        value={value}
        onChange={(next) => {
          if (next.length > 50) {
            setError(t("catalogs.tagLimit"));
            return;
          }
          setError(null);
          onChange(next);
        }}
        disabled={disabled || !tags.data}
      />
      {error ? <ErrorAlert message={error} /> : null}
      {!creating ? (
        <Button type="button" variant="outline" className="self-start" disabled={disabled || !tags.data || value.length >= 50} onClick={() => setCreating(true)}>
          <Plus />{t("catalogs.newTag")}
        </Button>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <FormField label={t("common.nameEnglish")} value={nameEn} onChange={setNameEn} maxLength={100} disabled={disabled} onKeyDown={preventSubmit} />
          <FormField label={t("common.nameFrench")} value={nameFr} onChange={setNameFr} maxLength={100} disabled={disabled} onKeyDown={preventSubmit} />
          <p className="text-sm text-muted-foreground">{t("catalogs.tagCreatedImmediately")}</p>
          <div className="flex gap-2">
            <Button type="button" disabled={disabled || !nameEn.trim()} onClick={() => void createTag()}>{t("catalogs.createTag")}</Button>
            <Button type="button" variant="outline" disabled={disabled} onClick={() => { setCreating(false); setError(null); }}>{t("common.cancel")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
