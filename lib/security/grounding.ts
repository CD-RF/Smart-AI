import type { PolicyEvidence } from "@/lib/rag/types";
import { maskSensitiveText } from "./pii";
import { inspectPrompt } from "./prompt-guard";

// 只接受本轮可引用的条目。数字相同不等于语义支持，因此此检查只能拒绝，不能给出正确率。
export function usableEvidence(evidence: PolicyEvidence[]) {
  return evidence.filter(item => item.verification?.verdict !== "conflicting" && !inspectPrompt(item.quote).suspicious);
}

const facts = /(?:20\d\d年)?\d{1,2}月\d{1,2}[日号]|\d+(?:\.\d+)?(?:万元|元|%|‰|个工作日|工作日|天|日|周岁|分以上|个月|名额|个名额)|(?<!\d)\d{5,}(?!\d)/g;
const normalized = (s: string) => s.normalize("NFKC").replace(/\s/g, "");

export function supportedOutput(text: string, evidence: PolicyEvidence[]): boolean {
  if (/(?:https?:\/\/|www\.|保证(?:通过|获批|到账)|一定(?:符合|获批|能领)|已为您(?:提交|代办|缴费)|提供.{0,6}(?:密码|验证码)|加微信|转账到)/i.test(text)) return false;
  if (inspectPrompt(text).suspicious || maskSensitiveText(text) !== text) return false;
  const required = normalized(text).match(facts) ?? [];
  if (!required.length) return true;
  return usableEvidence(evidence).some(item => {
    const present: string[] = normalized(item.quote).match(facts) ?? [];
    return required.every(value => present.includes(value));
  });
}

export function supportedClaims(claims: { text: string; citeIds: string[] }[], evidence: PolicyEvidence[]) {
  const trusted = usableEvidence(evidence);
  return claims.flatMap(claim => {
    const refs = trusted.filter(item => claim.citeIds.includes(item.policyId));
    if (!refs.length || !supportedOutput(claim.text, refs)) return [];
    const matching = refs.filter(ref => {
      const terms = claim.text.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
      return terms.some(term => Array.from(term.slice(1)).some((_, i) => `${ref.title}${ref.quote}`.includes(term.slice(i, i + 2))));
    });
    return matching.length && supportedOutput(claim.text, matching) ? [{ text: claim.text, citeIds: matching.map(m => m.policyId) }] : [];
  });
}
