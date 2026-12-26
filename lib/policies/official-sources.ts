export type OfficialSource = {
  label: string;
  url: string;
};

const OFFICIAL_SOURCES: Record<string, OfficialSource[]> = {
  medical_insurance: [
    { label: "国家医疗保障局官网", url: "https://www.nhsa.gov.cn/" },
    { label: "国家医保服务平台", url: "https://fuwu.nhsa.gov.cn/" },
  ],
  student_aid: [
    { label: "全国学生资助管理中心官网", url: "https://www.xszz.edu.cn/" },
    { label: "教育部学生资助政策查询", url: "https://zwfw.moe.gov.cn/zczx/" },
  ],
  elderly_disability_service: [
    { label: "民政部官网", url: "https://www.mca.gov.cn/" },
    { label: "中国残疾人联合会官网", url: "https://www.cdpf.org.cn/" },
    { label: "国家政务服务平台", url: "https://gjzwfw.www.gov.cn/" },
  ],
};

const DEFAULT_SOURCES: OfficialSource[] = [
  { label: "国家政务服务平台", url: "https://gjzwfw.www.gov.cn/" },
];

/** 三个事项查询页统一使用同一份官网入口；未知事项回退到国家政务服务平台。 */
export function officialSources(serviceType?: string | null): OfficialSource[] {
  return (serviceType && OFFICIAL_SOURCES[serviceType]) || DEFAULT_SOURCES;
}
