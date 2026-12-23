export function normalizeCategoryCodes(codes) {
  if (!Array.isArray(codes)) return [];
  return [...new Set(codes.map((c) => String(c).trim()).filter(Boolean))];
}

/**
 * Expand selected category codes to include all descendant category codes
 * when `includeSubcategories` is true.
 */
export function expandCategoryCodes(selectedCodes, allCategories = [], includeSubcategories = true) {
  const initial = normalizeCategoryCodes(selectedCodes);
  if (initial.length === 0 || !includeSubcategories) {
    return initial;
  }

  const childrenByParent = new Map();
  for (const cat of allCategories) {
    if (!cat?.parent_code) continue;
    const parent = String(cat.parent_code);
    if (!childrenByParent.has(parent)) {
      childrenByParent.set(parent, []);
    }
    childrenByParent.get(parent).push(String(cat.code));
  }

  const visited = new Set(initial);
  const queue = [...initial];
  while (queue.length > 0) {
    const code = queue.shift();
    for (const childCode of childrenByParent.get(code) || []) {
      if (!visited.has(childCode)) {
        visited.add(childCode);
        queue.push(childCode);
      }
    }
  }
  return [...visited];
}

export function productMatchesCategories(product, targetCategorySet) {
  if (!targetCategorySet || targetCategorySet.size === 0) return true;
  const ids = String(product?.values?.category_ids || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.some((id) => targetCategorySet.has(id));
}

/** Build flat UI category list sorted by full hierarchy path. */
export function buildCategoryOptions(allCategories = []) {
  const byCode = new Map();
  for (const cat of allCategories) {
    if (cat?.code) {
      byCode.set(String(cat.code), cat);
    }
  }

  const resolvePath = (code) => {
    const parts = [];
    const seen = new Set();
    let currentCode = String(code);
    while (currentCode && byCode.has(currentCode) && !seen.has(currentCode)) {
      seen.add(currentCode);
      const item = byCode.get(currentCode);
      parts.unshift(String(item.name || item.code));
      currentCode = item.parent_code ? String(item.parent_code) : "";
    }
    return {
      pathLabel: parts.join(" > "),
      level: Math.max(0, parts.length - 1),
    };
  };

  return [...byCode.values()]
    .map((cat) => {
      const { pathLabel, level } = resolvePath(cat.code);
      return {
        code: String(cat.code),
        parent_code: cat.parent_code ? String(cat.parent_code) : null,
        name: String(cat.name || cat.code),
        pathLabel: pathLabel || String(cat.name || cat.code),
        level,
        position: Number(cat.position) || 0,
      };
    })
    .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel));
}
