import { useId, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { BrandProfile } from "../../api/types";
import { apiRequest, apiUpload, errorMessage } from "../../api/client";
import { CheckboxField } from "../../components/checkbox-field";
import { ErrorAlert } from "../../components/error-alert";
import { FormField } from "../../components/form-field";
import { PageHeader } from "../../components/page-header";
import { useAuth } from "../../auth/auth-state";

interface BrandProfileFormData {
  companyName: string;
  legalName: string;
  email: string;
  phone: string;
  website: string;
  street: string;
  city: string;
  stateRegion: string;
  postalCode: string;
  country: string;
  primary: string;
  secondary: string;
  accent: string;
  brandFont: string;
  taxIdentifier: string;
  businessRegistrationId: string;
  showRegistrationIds: boolean;
}

const EMPTY_FORM: BrandProfileFormData = {
  companyName: "",
  legalName: "",
  email: "",
  phone: "",
  website: "",
  street: "",
  city: "",
  stateRegion: "",
  postalCode: "",
  country: "",
  primary: "",
  secondary: "",
  accent: "",
  brandFont: "",
  taxIdentifier: "",
  businessRegistrationId: "",
  showRegistrationIds: false,
};

function toFormData(profile: BrandProfile | null): BrandProfileFormData {
  if (!profile) return EMPTY_FORM;
  return {
    companyName: profile.companyName,
    legalName: profile.legalName ?? "",
    email: profile.email ?? "",
    phone: profile.phone ?? "",
    website: profile.website ?? "",
    street: profile.street ?? "",
    city: profile.city ?? "",
    stateRegion: profile.stateRegion ?? "",
    postalCode: profile.postalCode ?? "",
    country: profile.country ?? "",
    primary: profile.brandColors.primary,
    secondary: profile.brandColors.secondary,
    accent: profile.brandColors.accent,
    brandFont: profile.brandFont ?? "",
    taxIdentifier: profile.taxIdentifier ?? "",
    businessRegistrationId: profile.businessRegistrationId ?? "",
    showRegistrationIds: profile.showRegistrationIds,
  };
}

function optionalValue(value: string): string | null {
  return value.trim() || null;
}

export function BrandProfilePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [editedForm, setEditedForm] = useState<{ profileKey: string; value: BrandProfileFormData } | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const profileQuery = useQuery({
    queryKey: ["brand-profile"],
    queryFn: () => apiRequest<{ profile: BrandProfile | null }>("GET", "/brand-profile"),
  });
  const profile = profileQuery.data?.profile ?? null;
  const profileKey = profile?.updatedAt ?? "new";
  const form = editedForm?.profileKey === profileKey ? editedForm.value : toFormData(profile);

  function update<K extends keyof BrandProfileFormData>(key: K, value: BrandProfileFormData[K]) {
    setEditedForm((current) => {
      const currentForm = current?.profileKey === profileKey ? current.value : toFormData(profile);
      return { profileKey, value: { ...currentForm, [key]: value } };
    });
    setSaveSuccess(false);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveError(null);
    setSaveSuccess(false);
    setSaving(true);
    try {
      const result = await apiRequest<{ profile: BrandProfile }>("PUT", "/brand-profile", {
        companyName: form.companyName,
        legalName: optionalValue(form.legalName),
        email: optionalValue(form.email),
        phone: optionalValue(form.phone),
        website: optionalValue(form.website),
        street: optionalValue(form.street),
        city: optionalValue(form.city),
        stateRegion: optionalValue(form.stateRegion),
        postalCode: optionalValue(form.postalCode),
        country: optionalValue(form.country),
        brandColors: {
          primary: form.primary,
          secondary: form.secondary,
          accent: form.accent,
        },
        brandFont: optionalValue(form.brandFont),
        taxIdentifier: optionalValue(form.taxIdentifier),
        businessRegistrationId: optionalValue(form.businessRegistrationId),
        showRegistrationIds: form.showRegistrationIds,
      });
      queryClient.setQueryData(["brand-profile"], result);
      setSaveSuccess(true);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function uploadLogo() {
    if (!logoFile) return;
    setLogoError(null);
    setUploading(true);
    try {
      const data = new FormData();
      data.append("file", logoFile);
      const result = await apiUpload<{ profile: BrandProfile }>("/brand-profile/logo", data, "PUT");
      queryClient.setQueryData(["brand-profile"], result);
      setLogoFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (error) {
      setLogoError(errorMessage(error));
    } finally {
      setUploading(false);
    }
  }

  const canEdit = user?.role === "admin";
  const loading = profileQuery.isPending;

  return (
    <>
      <PageHeader title={t("brandProfile.title")} breadcrumbs={[{ label: t("brandProfile.title") }]} />
      {profileQuery.error ? <ErrorAlert message={errorMessage(profileQuery.error)} /> : null}
      {saveError ? <ErrorAlert message={saveError} /> : null}
      {saveSuccess ? <p role="status" className="text-sm text-muted-foreground">{t("brandProfile.saved")}</p> : null}

      <form onSubmit={(event) => void saveProfile(event)} className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
        <Card className="gap-0 py-0">
          <CardHeader className="border-b px-6 py-5">
            <CardTitle>{t("brandProfile.identityTitle")}</CardTitle>
            <CardDescription>{t("brandProfile.identityDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="px-6 py-6">
            <FieldGroup>
              <FormField
                label={t("brandProfile.companyName")}
                value={form.companyName}
                onChange={(value) => update("companyName", value)}
                required
                maxLength={200}
                disabled={!canEdit || loading || saving}
              />
              <FormField
                label={t("brandProfile.legalName")}
                value={form.legalName}
                onChange={(value) => update("legalName", value)}
                maxLength={200}
                disabled={!canEdit || loading || saving}
              />
              <div className="grid gap-5 md:grid-cols-2">
                <FormField
                  label={t("brandProfile.email")}
                  type="email"
                  value={form.email}
                  onChange={(value) => update("email", value)}
                  maxLength={254}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.phone")}
                  value={form.phone}
                  onChange={(value) => update("phone", value)}
                  maxLength={50}
                  disabled={!canEdit || loading || saving}
                />
              </div>
              <FormField
                label={t("brandProfile.website")}
                value={form.website}
                onChange={(value) => update("website", value)}
                maxLength={500}
                disabled={!canEdit || loading || saving}
              />
              <div className="grid gap-5 md:grid-cols-2">
                <FormField
                  label={t("brandProfile.street")}
                  value={form.street}
                  onChange={(value) => update("street", value)}
                  maxLength={200}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.city")}
                  value={form.city}
                  onChange={(value) => update("city", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.stateRegion")}
                  value={form.stateRegion}
                  onChange={(value) => update("stateRegion", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.postalCode")}
                  value={form.postalCode}
                  onChange={(value) => update("postalCode", value)}
                  maxLength={20}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.country")}
                  value={form.country}
                  onChange={(value) => update("country", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
              </div>
            </FieldGroup>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card className="gap-0 py-0">
            <CardHeader className="border-b px-6 py-5">
              <CardTitle>{t("brandProfile.appearanceTitle")}</CardTitle>
              <CardDescription>{t("brandProfile.appearanceDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="px-6 py-6">
              <FieldGroup>
                <FormField
                  label={t("brandProfile.primaryColor")}
                  value={form.primary}
                  onChange={(value) => update("primary", value)}
                  placeholder="#123456"
                  helperText={t("brandProfile.colorHelp")}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.secondaryColor")}
                  value={form.secondary}
                  onChange={(value) => update("secondary", value)}
                  placeholder="#123456"
                  helperText={t("brandProfile.colorHelp")}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.accentColor")}
                  value={form.accent}
                  onChange={(value) => update("accent", value)}
                  placeholder="#123456"
                  helperText={t("brandProfile.colorHelp")}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.brandFont")}
                  value={form.brandFont}
                  onChange={(value) => update("brandFont", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
              </FieldGroup>
            </CardContent>
          </Card>

          <Card className="gap-0 py-0">
            <CardHeader className="border-b px-6 py-5">
              <CardTitle>{t("brandProfile.registrationTitle")}</CardTitle>
              <CardDescription>{t("brandProfile.registrationDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="px-6 py-6">
              <FieldGroup>
                <FormField
                  label={t("brandProfile.taxIdentifier")}
                  value={form.taxIdentifier}
                  onChange={(value) => update("taxIdentifier", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
                <FormField
                  label={t("brandProfile.businessRegistrationId")}
                  value={form.businessRegistrationId}
                  onChange={(value) => update("businessRegistrationId", value)}
                  maxLength={100}
                  disabled={!canEdit || loading || saving}
                />
                <CheckboxField
                  label={t("brandProfile.showRegistrationIds")}
                  checked={form.showRegistrationIds}
                  onChange={(checked) => update("showRegistrationIds", checked)}
                  disabled={!canEdit || loading || saving}
                />
              </FieldGroup>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap justify-end gap-3 xl:col-span-2">
          <Button type="submit" disabled={!canEdit || loading || saving || Boolean(profileQuery.error)}>
            {saving ? t("common.saving") : t("common.saveChanges")}
          </Button>
        </div>
      </form>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b px-6 py-5">
          <CardTitle>{t("brandProfile.logoTitle")}</CardTitle>
          <CardDescription>{t("brandProfile.logoDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5 px-6 py-6 md:flex-row md:items-center md:justify-between">
          <div className="flex min-h-24 items-center justify-center rounded-lg border bg-muted/30 p-4 md:min-w-64">
            {profile?.hasLogo ? (
              <img
                src={`/api/v1/brand-profile/logo?updated=${encodeURIComponent(profile.updatedAt)}`}
                alt={t("brandProfile.logoAlt")}
                className="max-h-20 max-w-56 object-contain"
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t("brandProfile.noLogo")}</p>
            )}
          </div>
          <div className="flex flex-1 flex-col gap-4 md:max-w-xl">
            <Field>
              <FieldLabel htmlFor={fileInputId}>{t("brandProfile.logoFile")}</FieldLabel>
              <Input
                id={fileInputId}
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={!canEdit || !profile || uploading}
                onChange={(event) => setLogoFile(event.target.files?.[0] ?? null)}
              />
              <FieldDescription>{t("brandProfile.logoFileHelp")}</FieldDescription>
            </Field>
            {logoError ? <ErrorAlert message={logoError} /> : null}
            <div className="flex justify-end">
              <Button type="button" onClick={() => void uploadLogo()} disabled={!canEdit || !profile || !logoFile || uploading}>
                {uploading ? t("brandProfile.uploadingLogo") : t("brandProfile.uploadLogo")}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
