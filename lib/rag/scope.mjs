/** Shared by the read-only MCP process and the application. Regional rules only flow downwards. */
export function regionMatches(policyRegion, region) {
  if (!policyRegion || !region?.trim() || policyRegion === '全国') return false;
  if (policyRegion === region) return true;
  const normalize = value => String(value).replace(/壮族自治区|回族自治区|维吾尔自治区|自治区|[省市区县旗盟]/g, '').trim();
  const scope = normalize(policyRegion);
  return scope.length >= 2 && normalize(region).startsWith(scope);
}

export function inDate(policy, asOf) {
  const annualTitle = policy.title.match(/(20\d{2})\s*年度/);
  if (annualTitle && Number(annualTitle[1]) !== asOf.getUTCFullYear()) return false;
  // 地方转载不能因缺少地区元数据就作为全国通行条款。
  if (policy.region === '全国' && /(?:市|县|区)人民政府|省人社厅/.test(policy.title)) return false;
  return (!policy.effectiveAt || new Date(policy.effectiveAt) <= asOf)
    && (!policy.expiredAt || new Date(policy.expiredAt) > asOf);
}
