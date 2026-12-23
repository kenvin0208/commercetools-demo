import { useCallback, useEffect, useState } from "react";
import { ApplicationPageTitle } from "@commercetools-frontend/application-shell";
import { useApplicationContext } from "@commercetools-frontend/application-shell-connectors";
import { useShowNotification } from "@commercetools-frontend/actions-global";
import { DOMAINS } from "@commercetools-frontend/constants";
import Card from "@commercetools-uikit/card";
import CheckboxInput from "@commercetools-uikit/checkbox-input";
import FlatButton from "@commercetools-uikit/flat-button";
import Grid from "@commercetools-uikit/grid";
import { BackIcon } from "@commercetools-uikit/icons";
import LoadingSpinner from "@commercetools-uikit/loading-spinner";
import { ContentNotification } from "@commercetools-uikit/notifications";
import PrimaryButton from "@commercetools-uikit/primary-button";
import SecondaryButton from "@commercetools-uikit/secondary-button";
import SelectField from "@commercetools-uikit/select-field";
import Spacings from "@commercetools-uikit/spacings";
import Text from "@commercetools-uikit/text";
import TextField from "@commercetools-uikit/text-field";
import ToggleInput from "@commercetools-uikit/toggle-input";
import { Link as RouterLink } from "react-router-dom";
import {
  type TBackendConnection,
  useDaBusApi,
} from "../../hooks/use-dabus-api";
import type {
  TCategoryOption,
  TConnectionMode,
  TSyncEntity,
  TSyncMode,
} from "../../types";

const INTERVAL_OPTIONS = [
  { value: "15", label: "Every 15 minutes" },
  { value: "30", label: "Every 30 minutes" },
  { value: "60", label: "Every 1 hour" },
  { value: "360", label: "Every 6 hours" },
  { value: "1440", label: "Every 24 hours (daily)" },
];

const DABUS_MODE_OPTIONS = [
  {
    value: "local",
    label: "Built-in DaBus Server (pull directly from Magento)",
  },
  { value: "external", label: "External DaBus SaaS / UAT URL" },
];

const CONNECTION_MODE_OPTIONS = [
  { value: "proxy", label: "Merchant Center Proxy (Production HTTPS)" },
  { value: "direct", label: "Direct Browser Fetch (Localhost / CORS)" },
];

const ENTITY_OPTIONS: { value: TSyncEntity; label: string }[] = [
  { value: "categories", label: "Categories" },
  { value: "attributes", label: "Attributes" },
  { value: "products", label: "Products & Prices" },
  { value: "inventory", label: "Inventory / Stock" },
];

export default function SyncSettings() {
  const projectKey = useApplicationContext((ctx) => ctx.project?.key ?? "");
  const showNotification = useShowNotification();
  const api = useDaBusApi();

  const [backendUrl, setBackendUrl] = useState(api.connection.backendUrl);
  const [connectionMode, setConnectionMode] = useState<TConnectionMode>(
    api.connection.mode
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [sandbox, setSandbox] = useState("mitre10");
  const [systemCode, setSystemCode] = useState("au");
  const [dabusMode, setDabusMode] = useState<"local" | "external">("local");
  const [dabusBaseUrl, setDabusBaseUrl] = useState("");
  const [dabusOauthUrl, setDabusOauthUrl] = useState("");
  const [dabusClientId, setDabusClientId] = useState("");
  const [dabusClientSecret, setDabusClientSecret] = useState("");

  const [magentoBaseUrl, setMagentoBaseUrl] = useState("");
  const [magentoStoreCode, setMagentoStoreCode] = useState("default");
  const [magentoAllowInsecureTls, setMagentoAllowInsecureTls] = useState(false);
  const [magentoToken, setMagentoToken] = useState("");
  const [magentoConsumerKey, setMagentoConsumerKey] = useState("");
  const [magentoConsumerSecret, setMagentoConsumerSecret] = useState("");
  const [magentoTokenSecret, setMagentoTokenSecret] = useState("");
  const [tokenPreview, setTokenPreview] = useState("");

  const [ctApiUrl, setCtApiUrl] = useState("");
  const [ctAuthUrl, setCtAuthUrl] = useState("");
  const [ctClientId, setCtClientId] = useState("");
  const [ctClientSecret, setCtClientSecret] = useState("");
  const [ctClientSecretPreview, setCtClientSecretPreview] = useState("");
  const [currencyCode, setCurrencyCode] = useState("AUD");
  const [country, setCountry] = useState("AU");
  const [locale, setLocale] = useState("en-AU");
  const [productTypeKey, setProductTypeKey] = useState("mitre10-product");
  const [publishAutomatically, setPublishAutomatically] = useState(true);

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState("15");
  const [scheduleMode, setScheduleMode] = useState<TSyncMode>("delta");
  const [scheduleEntities, setScheduleEntities] = useState<TSyncEntity[]>([
    "categories",
    "attributes",
    "products",
    "inventory",
  ]);
  const [categories, setCategories] = useState<TCategoryOption[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [scheduleCategoryCodes, setScheduleCategoryCodes] = useState<string[]>(
    []
  );
  const [scheduleIncludeSubcategories, setScheduleIncludeSubcategories] =
    useState(true);

  const loadCategories = useCallback(
    async (refresh = false) => {
      setLoadingCategories(true);
      try {
        const res = await api.getCategories(refresh);
        setCategories(res.categories || []);
      } catch {
        // Ignore until backend connection is configured
      } finally {
        setLoadingCategories(false);
      }
    },
    [api]
  );

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const cfg = await api.getConfig();
      setSandbox(cfg.sandbox);
      setSystemCode(cfg.systemCode);
      setDabusMode(cfg.dabus.mode);
      setDabusBaseUrl(cfg.dabus.baseUrl);
      setDabusOauthUrl(cfg.dabus.oauthTokenUrl);
      setDabusClientId(cfg.dabus.clientId);
      setDabusClientSecret("");

      setMagentoBaseUrl(cfg.magento.baseUrl);
      setMagentoStoreCode(cfg.magento.storeCode);
      setMagentoAllowInsecureTls(cfg.magento.allowInsecureTls);
      setMagentoConsumerKey(cfg.magento.consumerKey);
      setTokenPreview(cfg.magento.tokenPreview);
      setMagentoToken("");
      setMagentoConsumerSecret("");
      setMagentoTokenSecret("");

      setCtApiUrl(cfg.commercetools.apiUrl);
      setCtAuthUrl(cfg.commercetools.authUrl);
      setCtClientId(cfg.commercetools.clientId);
      setCtClientSecretPreview(cfg.commercetools.clientSecretPreview);
      setCtClientSecret("");
      setCurrencyCode(cfg.commercetools.currencyCode);
      setCountry(cfg.commercetools.country);
      setLocale(cfg.commercetools.locale);
      setProductTypeKey(cfg.commercetools.productTypeKey);
      setPublishAutomatically(cfg.commercetools.publishAutomatically);

      setScheduleEnabled(cfg.schedule.enabled);
      setIntervalMinutes(String(cfg.schedule.intervalMinutes || 15));
      setScheduleMode(cfg.schedule.mode || "delta");
      setScheduleEntities(cfg.schedule.entities || ["categories", "products"]);
      setScheduleCategoryCodes(cfg.schedule.categoryCodes || []);
      setScheduleIncludeSubcategories(
        cfg.schedule.includeSubcategories ?? true
      );
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Unable to load tenant configuration."
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadConfig();
    void loadCategories(false);
  }, [loadConfig, loadCategories]);

  const handleSaveBackendConnection = () => {
    api.saveConnection({
      backendUrl: backendUrl.trim(),
      mode: connectionMode,
    });
    showNotification({
      domain: DOMAINS.SIDE,
      kind: "success",
      text: "Sync backend connection updated for this project.",
    });
    void loadConfig();
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const nextConnection: TBackendConnection = {
        backendUrl: backendUrl.trim(),
        mode: connectionMode,
      };
      api.saveConnection(nextConnection);
      await api.updateConfig(
        {
          sandbox,
          systemCode,
          dabus: {
            mode: dabusMode,
            baseUrl: dabusBaseUrl,
            oauthTokenUrl: dabusOauthUrl,
            clientId: dabusClientId,
            ...(dabusClientSecret ? { clientSecret: dabusClientSecret } : {}),
          },
          magento: {
            baseUrl: magentoBaseUrl,
            storeCode: magentoStoreCode,
            allowInsecureTls: magentoAllowInsecureTls,
            consumerKey: magentoConsumerKey,
            ...(magentoToken ? { token: magentoToken } : {}),
            ...(magentoConsumerSecret
              ? { consumerSecret: magentoConsumerSecret }
              : {}),
            ...(magentoTokenSecret
              ? { accessTokenSecret: magentoTokenSecret }
              : {}),
          },
          commercetools: {
            apiUrl: ctApiUrl,
            authUrl: ctAuthUrl,
            clientId: ctClientId,
            ...(ctClientSecret ? { clientSecret: ctClientSecret } : {}),
            currencyCode,
            country,
            locale,
            productTypeKey,
            publishAutomatically,
          },
          schedule: {
            enabled: scheduleEnabled,
            intervalMinutes: Number(intervalMinutes) || 15,
            mode: scheduleMode,
            maxPages: 0,
            entities: scheduleEntities,
            categoryCodes: scheduleCategoryCodes,
            includeSubcategories: scheduleIncludeSubcategories,
          },
        },
        nextConnection
      );
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "success",
        text: `Configuration and schedule saved for ${projectKey}.`,
      });
      await loadConfig();
    } catch (error) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text:
          error instanceof Error ? error.message : "Unable to save settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Spacings.Stack scale="l">
      <ApplicationPageTitle additionalParts={["Schedule & Settings"]} />

      <div>
        <FlatButton
          as={RouterLink}
          to={`/${projectKey}/dabus-sync/overview`}
          icon={<BackIcon />}
          label="Back to Sync Dashboard"
        />
      </div>

      <Spacings.Inline justifyContent="space-between" alignItems="center">
        <Spacings.Stack scale="xs">
          <Text.Headline as="h1">Schedule & Project Settings</Text.Headline>
          <Text.Body tone="secondary">
            Configure Magento source, DaBus instance, commercetools mapping, and
            automated sync frequency for <strong>{projectKey}</strong>.
          </Text.Body>
        </Spacings.Stack>
        <PrimaryButton
          label={saving ? "Saving..." : "Save Configuration"}
          isDisabled={saving || loading}
          onClick={() => void handleSaveAll()}
        />
      </Spacings.Inline>

      <Card type="raised">
        <Spacings.Stack scale="m">
          <Text.Subheadline as="h4">
            1. DaBus Sync Backend Connection
          </Text.Subheadline>
          <Grid
            gridGap="16px"
            gridTemplateColumns="repeat(auto-fit, minmax(280px, 1fr))"
          >
            <TextField
              title="Backend Server URL"
              hint="Production HTTPS URL (e.g. https://dabus-sync.example.com) or http://127.0.0.1:4000 locally."
              value={backendUrl}
              onChange={(event) => setBackendUrl(event.target.value)}
            />
            <SelectField
              title="Request Routing Mode"
              value={connectionMode}
              options={CONNECTION_MODE_OPTIONS}
              onChange={(event) =>
                setConnectionMode(event.target.value as TConnectionMode)
              }
            />
          </Grid>
          <div>
            <SecondaryButton
              label="Apply Backend URL & Reload"
              onClick={handleSaveBackendConnection}
            />
          </div>
        </Spacings.Stack>
      </Card>

      {loadError ? (
        <ContentNotification type="warning">
          <Spacings.Stack scale="xs">
            <Text.Body>{loadError}</Text.Body>
            <Text.Detail>
              <RouterLink to={`/${projectKey}/dabus-sync/logs`}>
                Open Sync &amp; Diagnostic Logs
              </RouterLink>{" "}
              to inspect exact network errors or timeouts.
            </Text.Detail>
          </Spacings.Stack>
        </ContentNotification>
      ) : null}

      {loading ? (
        <LoadingSpinner>Loading project settings...</LoadingSpinner>
      ) : (
        <>
          <Card type="raised">
            <Spacings.Stack scale="m">
              <Text.Subheadline as="h4">
                2. Automatic Sync Schedule
              </Text.Subheadline>
              <Spacings.Inline alignItems="center" scale="s">
                <ToggleInput
                  isChecked={scheduleEnabled}
                  onChange={() => setScheduleEnabled((prev) => !prev)}
                />
                <Text.Body isBold>
                  {scheduleEnabled
                    ? "Automatic background sync enabled"
                    : "Automatic sync paused (manual runs only)"}
                </Text.Body>
              </Spacings.Inline>

              <Grid
                gridGap="16px"
                gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))"
              >
                <SelectField
                  title="Sync Frequency"
                  value={intervalMinutes}
                  options={INTERVAL_OPTIONS}
                  onChange={(event) =>
                    setIntervalMinutes(String(event.target.value))
                  }
                />
                <SelectField
                  title="Scheduled Sync Mode"
                  value={scheduleMode}
                  options={[
                    {
                      value: "delta",
                      label: "Delta (Changed records since last run)",
                    },
                    { value: "full", label: "Full Catalog" },
                  ]}
                  onChange={(event) =>
                    setScheduleMode(event.target.value as TSyncMode)
                  }
                />
              </Grid>

              <Spacings.Inline scale="m">
                {ENTITY_OPTIONS.map((opt) => (
                  <CheckboxInput
                    key={opt.value}
                    isChecked={scheduleEntities.includes(opt.value)}
                    onChange={() =>
                      setScheduleEntities((prev) =>
                        prev.includes(opt.value)
                          ? prev.filter((item) => item !== opt.value)
                          : [...prev, opt.value]
                      )
                    }
                  >
                    {opt.label}
                  </CheckboxInput>
                ))}
              </Spacings.Inline>

              <Spacings.Stack scale="xs">
                <SelectField
                  title="Default / Scheduled Product Category Filter (optional)"
                  hint="Limit synced products & stock to selected categories. Leave blank to sync all categories."
                  placeholder="All categories (no filter)"
                  isMulti
                  isSearchable
                  isClearable
                  value={scheduleCategoryCodes}
                  options={categories.map((cat) => ({
                    value: cat.code,
                    label: `${cat.pathLabel} (${cat.code})`,
                  }))}
                  onChange={(event) =>
                    setScheduleCategoryCodes(
                      Array.isArray(event.target.value)
                        ? event.target.value
                        : []
                    )
                  }
                />
                <Spacings.Inline
                  justifyContent="space-between"
                  alignItems="center"
                >
                  <CheckboxInput
                    isChecked={scheduleIncludeSubcategories}
                    onChange={() =>
                      setScheduleIncludeSubcategories((prev) => !prev)
                    }
                  >
                    Include subcategories when filtering
                  </CheckboxInput>
                  <SecondaryButton
                    label={
                      loadingCategories
                        ? "Loading Categories..."
                        : "Refresh Categories from Magento"
                    }
                    isDisabled={loadingCategories}
                    onClick={() => void loadCategories(true)}
                  />
                </Spacings.Inline>
              </Spacings.Stack>
            </Spacings.Stack>
          </Card>

          <Card type="raised">
            <Spacings.Stack scale="m">
              <Text.Subheadline as="h4">
                3. DaBus & Magento Source
              </Text.Subheadline>
              <Grid
                gridGap="16px"
                gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))"
              >
                <SelectField
                  title="DaBus Mode"
                  value={dabusMode}
                  options={DABUS_MODE_OPTIONS}
                  onChange={(event) =>
                    setDabusMode(event.target.value as "local" | "external")
                  }
                />
                <TextField
                  title="DaBus Sandbox"
                  value={sandbox}
                  onChange={(event) => setSandbox(event.target.value)}
                />
                <TextField
                  title="DaBus System Code"
                  value={systemCode}
                  onChange={(event) => setSystemCode(event.target.value)}
                />
              </Grid>

              {dabusMode === "external" ? (
                <Grid
                  gridGap="16px"
                  gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))"
                >
                  <TextField
                    title="External DaBus Base URL"
                    value={dabusBaseUrl}
                    onChange={(event) => setDabusBaseUrl(event.target.value)}
                  />
                  <TextField
                    title="DaBus OAuth2 Token URL"
                    value={dabusOauthUrl}
                    onChange={(event) => setDabusOauthUrl(event.target.value)}
                  />
                  <TextField
                    title="DaBus Client ID"
                    value={dabusClientId}
                    onChange={(event) => setDabusClientId(event.target.value)}
                  />
                  <TextField
                    title="DaBus Client Secret (write-only)"
                    value={dabusClientSecret}
                    placeholder="Leave blank to keep existing"
                    onChange={(event) =>
                      setDabusClientSecret(event.target.value)
                    }
                  />
                </Grid>
              ) : (
                <>
                  <Grid
                    gridGap="16px"
                    gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))"
                  >
                    <TextField
                      title="Magento Base URL"
                      value={magentoBaseUrl}
                      placeholder="https://au.mit.test"
                      onChange={(event) =>
                        setMagentoBaseUrl(event.target.value)
                      }
                    />
                    <TextField
                      title="Magento Store View Code"
                      value={magentoStoreCode}
                      onChange={(event) =>
                        setMagentoStoreCode(event.target.value)
                      }
                    />
                    <TextField
                      title="Magento Consumer Key"
                      value={magentoConsumerKey}
                      onChange={(event) =>
                        setMagentoConsumerKey(event.target.value)
                      }
                    />
                  </Grid>
                  <Grid
                    gridGap="16px"
                    gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))"
                  >
                    <TextField
                      title="Magento Access Token (write-only)"
                      hint={tokenPreview ? `Saved: ${tokenPreview}` : "Not set"}
                      placeholder="Leave blank to keep existing"
                      value={magentoToken}
                      onChange={(event) => setMagentoToken(event.target.value)}
                    />
                    <TextField
                      title="Magento Consumer Secret (write-only)"
                      placeholder="Leave blank to keep existing"
                      value={magentoConsumerSecret}
                      onChange={(event) =>
                        setMagentoConsumerSecret(event.target.value)
                      }
                    />
                    <TextField
                      title="Magento Access Token Secret (write-only)"
                      placeholder="Leave blank to keep existing"
                      value={magentoTokenSecret}
                      onChange={(event) =>
                        setMagentoTokenSecret(event.target.value)
                      }
                    />
                  </Grid>
                  <CheckboxInput
                    isChecked={magentoAllowInsecureTls}
                    onChange={() => setMagentoAllowInsecureTls((prev) => !prev)}
                  >
                    Allow self-signed HTTPS certificate (local development only)
                  </CheckboxInput>
                </>
              )}
            </Spacings.Stack>
          </Card>

          <Card type="raised">
            <Spacings.Stack scale="m">
              <Text.Subheadline as="h4">
                4. commercetools Target Mapping ({projectKey})
              </Text.Subheadline>
              <Grid
                gridGap="16px"
                gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
              >
                <TextField
                  title="CT API URL"
                  value={ctApiUrl}
                  onChange={(event) => setCtApiUrl(event.target.value)}
                />
                <TextField
                  title="CT Auth URL"
                  value={ctAuthUrl}
                  onChange={(event) => setCtAuthUrl(event.target.value)}
                />
                <TextField
                  title="CT Client ID"
                  value={ctClientId}
                  onChange={(event) => setCtClientId(event.target.value)}
                />
                <TextField
                  title="CT Client Secret (write-only)"
                  hint={
                    ctClientSecretPreview
                      ? `Saved: ${ctClientSecretPreview}`
                      : "Not set"
                  }
                  placeholder="Leave blank to keep existing"
                  value={ctClientSecret}
                  onChange={(event) => setCtClientSecret(event.target.value)}
                />
                <TextField
                  title="Currency Code"
                  value={currencyCode}
                  onChange={(event) => setCurrencyCode(event.target.value)}
                />
                <TextField
                  title="Country Code"
                  value={country}
                  onChange={(event) => setCountry(event.target.value)}
                />
                <TextField
                  title="Primary Locale"
                  value={locale}
                  onChange={(event) => setLocale(event.target.value)}
                />
                <TextField
                  title="Product Type Key"
                  value={productTypeKey}
                  onChange={(event) => setProductTypeKey(event.target.value)}
                />
              </Grid>
              <CheckboxInput
                isChecked={publishAutomatically}
                onChange={() => setPublishAutomatically((prev) => !prev)}
              >
                Publish products immediately after sync
              </CheckboxInput>
            </Spacings.Stack>
          </Card>
        </>
      )}
    </Spacings.Stack>
  );
}
