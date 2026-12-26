export function detectedForm(materials: string[]): "not-uploaded" | "unclear" | "detected" {
  if (!materials.length) return "not-uploaded";
  return materials.some((text) => /国家助学金申请表/.test(text.replace(/\s+/g, ""))) ? "detected" : "unclear";
}

export type MaterialDecision = "present" | "missing" | "unclear";

export const decisionLabels: Record<MaterialDecision, string> = {
  present: "已备 · 本人确认",
  missing: "待补 · 本人确认未备",
  unclear: "待核对 · 尚不能确认",
};
