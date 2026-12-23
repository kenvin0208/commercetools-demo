/** Convert Magento timestamps ("YYYY-MM-DD HH:mm:ss" or ISO) into RFC 3339 UTC strings. */
export function toIsoTimestamp(value) {
  if (!value || typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

const ATTRIBUTE_TYPE_MAP = {
  text: "text",
  textarea: "text",
  date: "text",
  datetime: "text",
  price: "text",
  weight: "text",
  boolean: "boolean",
  select: "select",
  swatch_visual: "select",
  swatch_text: "select",
  multiselect: "multi",
};

export function mapMagentoAttribute(raw) {
  if (!raw?.attribute_code) return null;
  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  const options = rawOptions
    .filter((opt) => opt && String(opt.value ?? "").trim() !== "")
    .map((opt) => ({
      label: String(opt.label ?? opt.value),
      value: String(opt.value),
    }));

  return {
    type: ATTRIBUTE_TYPE_MAP[raw.frontend_input] || "text",
    code: String(raw.attribute_code),
    label: String(raw.default_frontend_label || raw.attribute_code),
    options,
  };
}

/** Flatten Magento's recursive /rest/V1/categories tree into DaBus Category records. */
export function flattenMagentoCategories(node, parentCode = null, result = []) {
  if (!node || typeof node !== "object") return result;

  // Skip Magento's virtual root node (level 0 / id 1) as a standalone category,
  // while keeping its children top-level (parent_code = null).
  const isRootNode = Number(node.level) === 0 || Number(node.id) === 1;
  const code = String(node.id ?? "");

  if (!isRootNode && code) {
    result.push({
      code,
      parent_code: parentCode,
      name: String(node.name || code),
      position: Number.isFinite(Number(node.position)) ? Number(node.position) : 0,
      ...(toIsoTimestamp(node.created_at) ? { created_at: toIsoTimestamp(node.created_at) } : {}),
      ...(toIsoTimestamp(node.updated_at) ? { updated_at: toIsoTimestamp(node.updated_at) } : {}),
    });
  }

  const children = Array.isArray(node.children_data) ? node.children_data : [];
  const nextParentCode = isRootNode ? null : code;
  for (const child of children) {
    flattenMagentoCategories(child, nextParentCode, result);
  }

  return result;
}

function customAttributeMap(rawProduct) {
  const values = {};
  const entries = Array.isArray(rawProduct?.custom_attributes) ? rawProduct.custom_attributes : [];
  for (const entry of entries) {
    if (!entry?.attribute_code) continue;
    values[entry.attribute_code] = Array.isArray(entry.value)
      ? entry.value.join(",")
      : entry.value !== undefined && entry.value !== null
        ? String(entry.value)
        : "";
  }
  return values;
}

function mapMediaEntries(rawProduct, baseUrl) {
  const baseUri = `${baseUrl.replace(/\/+$/, "")}/media/catalog/product`;
  const entries = Array.isArray(rawProduct?.media_gallery_entries) ? rawProduct.media_gallery_entries : [];
  return entries
    .filter((entry) => entry && !entry.disabled && entry.file)
    .map((entry) => ({
      type: String(entry.media_type || "image"),
      path: String(entry.file),
      base_uri: baseUri,
      label: entry.label ? String(entry.label) : String(rawProduct.name || rawProduct.sku || ""),
      display_types: Array.isArray(entry.types) && entry.types.length > 0 ? entry.types.map(String) : ["image"],
    }));
}

function mapTierPrices(rawProduct) {
  const entries = Array.isArray(rawProduct?.tier_prices) ? rawProduct.tier_prices : [];
  return entries
    .filter((entry) => entry && Number.isFinite(Number(entry.value)) && Number.isFinite(Number(entry.qty)))
    .map((entry) => ({
      price: Number(entry.value),
      qty: Math.round(Number(entry.qty)),
      group_code: String(entry.customer_group_id ?? "all"),
    }));
}

export function mapMagentoProduct(raw, baseUrl) {
  if (!raw?.sku) return null;
  const values = customAttributeMap(raw);
  const stockQty = raw.extension_attributes?.stock_item?.qty;
  const specialPrice = values.special_price !== undefined && values.special_price !== "" ? Number(values.special_price) : undefined;
  const specialFrom = toIsoTimestamp(values.special_from_date);
  const specialTo = toIsoTimestamp(values.special_to_date);

  const categoryLinks = Array.isArray(raw.extension_attributes?.category_links)
    ? raw.extension_attributes.category_links.map((link) => String(link.category_id)).filter(Boolean)
    : [];
  if (categoryLinks.length > 0 && !values.category_ids) {
    values.category_ids = categoryLinks.join(",");
  }
  values.type_id = String(raw.type_id || "simple");
  values.status = String(raw.status ?? 1);
  values.visibility = String(raw.visibility ?? 4);

  const product = {
    sku: String(raw.sku),
    name: String(raw.name || raw.sku),
    price: Number.isFinite(Number(raw.price)) ? Number(raw.price) : 0,
    ...(Number.isFinite(specialPrice) ? { special_price: specialPrice } : {}),
    ...(specialFrom ? { special_from: specialFrom } : {}),
    ...(specialTo ? { special_to: specialTo } : {}),
    ...(Number.isFinite(Number(stockQty)) ? { qty: Math.round(Number(stockQty)) } : {}),
    values,
    tier_prices: mapTierPrices(raw),
    medias: mapMediaEntries(raw, baseUrl),
    ...(toIsoTimestamp(raw.created_at) ? { created_at: toIsoTimestamp(raw.created_at) } : {}),
    ...(toIsoTimestamp(raw.updated_at) ? { updated_at: toIsoTimestamp(raw.updated_at) } : {}),
  };

  return product;
}

export function mapMagentoConfigurableProduct(raw, children, options, attributeLookup, baseUrl) {
  if (!raw?.sku) return null;
  const values = customAttributeMap(raw);
  const axisAttributes = [];

  for (const option of Array.isArray(options) ? options : []) {
    const code = option?.attribute_id ? attributeLookup.get(String(option.attribute_id))?.code : null;
    const resolved = code ? attributeLookup.get(code) : null;
    if (resolved) {
      axisAttributes.push(resolved);
    } else if (option?.label) {
      axisAttributes.push({
        type: "select",
        code: String(option.attribute_id || option.label).toLowerCase(),
        label: String(option.label),
        options: [],
      });
    }
  }

  return {
    sku: String(raw.sku),
    name: String(raw.name || raw.sku),
    description: values.description || values.short_description || String(raw.name || raw.sku),
    axis_attributes: axisAttributes,
    products: (Array.isArray(children) ? children : [])
      .map((child) => mapMagentoProduct(child, baseUrl))
      .filter(Boolean),
    medias: mapMediaEntries(raw, baseUrl),
    values,
    ...(toIsoTimestamp(raw.created_at) ? { created_at: toIsoTimestamp(raw.created_at) } : {}),
    ...(toIsoTimestamp(raw.updated_at) ? { updated_at: toIsoTimestamp(raw.updated_at) } : {}),
  };
}

export function mapMagentoInventorySource(raw) {
  if (!raw?.source_code) return null;
  return {
    code: String(raw.source_code),
    name: String(raw.name || raw.source_code),
    email: String(raw.email || ""),
    contact_name: String(raw.contact_name || ""),
    enabled: Boolean(raw.enabled),
    description: String(raw.description || ""),
    latitude: Number(raw.latitude || 0),
    longitude: Number(raw.longitude || 0),
    country_id: String(raw.country_id || "AU"),
    region_code: String(raw.region || raw.region_id || ""),
    city: String(raw.city || ""),
    street: String(raw.street || ""),
    postcode: String(raw.postcode || ""),
    phone: String(raw.phone || ""),
    fax: String(raw.fax || ""),
  };
}

export function mapMagentoInventorySourceItem(raw) {
  if (!raw?.sku || !raw?.source_code) return null;
  return {
    sku: String(raw.sku),
    source_code: String(raw.source_code),
    quantity: Number(raw.quantity || 0),
    status: Number.isFinite(Number(raw.status)) ? Number(raw.status) : 1,
  };
}
