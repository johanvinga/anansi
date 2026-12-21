import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";

interface PdfWorkspaceViewerProps {
  url: string;
  name: string;
  page: number;
}

export function PdfWorkspaceViewer({ url, name, page }: PdfWorkspaceViewerProps) {
  const { t } = useTranslation();
  return (
    <iframe
      className="min-h-[65dvh] w-full flex-1 bg-muted"
      src={`${url}#page=${page}`}
      title={t("catalogs.pdfViewerTitle", { name })}
    />
  );
}

interface PdfWorkspacePageControlProps {
  page: number;
  onChange: (page: number) => void;
}

export function PdfWorkspacePageControl({ page, onChange }: PdfWorkspacePageControlProps) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="whitespace-nowrap">{t("catalogs.sourcePage")}</span>
      <Input
        className="w-20"
        type="number"
        min={1}
        max={100000}
        value={page}
        onChange={(event) => onChange(Math.max(1, Number.parseInt(event.target.value, 10) || 1))}
      />
    </label>
  );
}
