import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { ErrorAlert } from "../../components/error-alert";
import { apiRequest, apiUpload, errorMessage } from "../../api/client";
import { localize } from "../../api/translations";
import type { ProductImageMetadata } from "../../api/types";

interface ProductImageGalleryProps {
  productId: string;
  productName: { en: string; fr: string };
  images: ProductImageMetadata[];
  isAdmin: boolean;
}

export function ProductImageGallery({ productId, productName, images, isAdmin }: ProductImageGalleryProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [replaceImageId, setReplaceImageId] = useState<string | null>(null);
  const [removingImageId, setRemovingImageId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function chooseFile(imageId: string | null) {
    setReplaceImageId(imageId);
    fileInput.current?.click();
  }

  async function uploadSelectedFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const suffix = replaceImageId ? `/${replaceImageId}` : "";
      await apiUpload(
        `/products/${productId}/images${suffix}`,
        form,
        replaceImageId ? "PUT" : "POST",
      );
      await queryClient.invalidateQueries({ queryKey: ["product", productId] });
    } catch (uploadError) {
      setError(errorMessage(uploadError));
    } finally {
      setBusy(false);
      setReplaceImageId(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function removeImage() {
    if (!removingImageId) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest("DELETE", `/products/${productId}/images/${removingImageId}`);
      setRemovingImageId(null);
      await queryClient.invalidateQueries({ queryKey: ["product", productId] });
    } catch (removeError) {
      setError(errorMessage(removeError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">{t("products.imageGallery")}</h3>
        {isAdmin ? (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => chooseFile(null)}>
            <ImagePlus />
            {t("products.addImage")}
          </Button>
        ) : null}
      </div>
      {error ? <ErrorAlert message={error} /> : null}
      {images.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {images.map((image, index) => (
            <li key={image.id} className="min-w-0 overflow-hidden rounded-lg border bg-muted/30">
              <img
                src={`/api/v1/products/${productId}/images/${image.id}`}
                alt={t("products.imageAlt", { name: localize(productName), index: index + 1 })}
                className="aspect-square w-full object-contain"
                loading="lazy"
              />
              {isAdmin ? (
                <div className="flex items-center justify-between gap-2 border-t p-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => chooseFile(image.id)}
                  >
                    <RefreshCw />
                    {t("products.replaceImage")}
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={busy}
                    aria-label={t("products.removeImage")}
                    onClick={() => setRemovingImageId(image.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("products.noImages")}</p>
      )}
      {busy ? <p role="status" className="text-sm text-muted-foreground">{t("products.savingImage")}</p> : null}
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-label={t("products.imageFile")}
        onChange={(event) => void uploadSelectedFile(event.currentTarget.files?.[0])}
      />
      <ConfirmDialog
        open={removingImageId !== null}
        title={t("products.removeImageTitle")}
        description={t("products.removeImageDescription")}
        confirmLabel={t("products.removeImage")}
        busy={busy}
        onConfirm={() => void removeImage()}
        onCancel={() => !busy && setRemovingImageId(null)}
      />
    </section>
  );
}
