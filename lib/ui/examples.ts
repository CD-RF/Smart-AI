/** 补充说明与追问的示例必须落在当前事项上，不能拿医保的例子问学生资助或老年服务。 */
const scenarioExamples: Record<string, { supplement: string; followUp: string }> = {
  medical_insurance: {
    supplement: "例如：父亲是低保户、去年住过院；我在外地，只能周末回来办。",
    followUp: "接着问，例如：家人代办要带什么？错过集中缴费期还能补缴吗？",
  },
  student_aid: {
    supplement: "例如：我在外地读大学，家里已做过困难认定；想申请国家助学金，不知道找谁交材料。",
    followUp: "接着问，例如：申请表在哪里下载？错过学校截止日期还能补交吗？",
  },
  elderly_disability_service: {
    supplement: "例如：奶奶行动不便，我在外地工作；只有周末能回来陪她准备材料。",
    followUp: "接着问，例如：家人代办要带什么？需要提前预约或上门评估吗？",
  },
};

const fallbackExample = {
  supplement: "例如：说说办理人是谁、现在是什么情况，以及时间或材料上的难处。",
  followUp: "接着问，例如：还需要准备什么？可以请家人代办吗？",
};

export function guidanceExample(serviceType?: string) {
  return scenarioExamples[serviceType ?? ""] ?? fallbackExample;
}
