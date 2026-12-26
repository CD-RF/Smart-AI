import { expect, it } from "vitest";
import { guidanceExample } from "../../lib/ui/examples";

it("tailors supplement and follow-up examples to the matter", () => {
  const medical = guidanceExample("medical_insurance");
  const student = guidanceExample("student_aid");
  const elderly = guidanceExample("elderly_disability_service");
  const fallback = guidanceExample("unknown");

  expect(medical.supplement).toContain("住过院");
  expect(student.supplement).toContain("国家助学金");
  expect(student.supplement).not.toMatch(/住院|医保|护理补贴|低保/);
  expect(elderly.supplement).toContain("奶奶");
  expect(elderly.supplement).not.toMatch(/助学金|住院/);
  expect(fallback.supplement).not.toMatch(/父亲|助学金|奶奶/);
  expect(guidanceExample()).toEqual(fallback);

  expect(medical.followUp).toContain("补缴");
  expect(student.followUp).toContain("申请表");
  expect(elderly.followUp).toContain("上门评估");
});
