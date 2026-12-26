import Link from "next/link";
import { TaskWorkspace } from "@/components/task-workspace";
import { aidSchools } from "@/lib/student-aid/catalog";

type Scenario = {
  serviceType: "medical_insurance" | "student_aid" | "elderly_disability_service";
  sample: string;
  placeholder: string;
};

// 三个模块各自的示例与提示语，避免所有入口都显示同一句医保文案。
const scenarios: Record<string, Scenario> = {
  medical: {
    serviceType: "medical_insurance",
    sample: "帮父亲了解今年居民医保怎么缴费，他行动不太方便。",
    placeholder: "例如：帮父亲了解今年居民医保怎么缴费，他行动不太方便。",
  },
  student: {
    serviceType: "student_aid",
    sample: "我想查 2026-2027 学年国家助学金怎么申请。",
    placeholder: "例如：某某大学 2026-2027 学年助学金。",
  },
  elderly: {
    serviceType: "elderly_disability_service",
    sample: "帮家里老人申请护理补贴，需要带哪些材料。",
    placeholder: "例如：帮家里老人申请护理补贴或高龄津贴，需要带什么材料。",
  },
};

export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<{ scenario?: string; sample?: string }>;
}) {
  const { scenario, sample } = await searchParams;
  const config = scenario ? scenarios[scenario] : undefined;
  // 本机验收用的通知样例：查询内容来自已核验目录，界面示例文案不写真实校名。
  const noticeSample = scenario === "student" && sample === "notice"
    ? aidSchools.find((school) => school.notices.some((notice) => notice.kind === "result"))
    : undefined;
  const checklistSample = scenario === "student" && sample === "checklist"
    ? aidSchools.find((school) => school.notices.some((notice) => notice.checklist))
    : undefined;
  const initialMessage = scenario === "student" && sample === "review"
    ? "我想知道 2026-2027 学年校级奖学金的评审流程。"
    : noticeSample
    ? `${noticeSample.name}助学金`
    : checklistSample
      ? `${checklistSample.name}2026-2027 学年国家助学金`
      : config && sample === "1" ? config.sample : "";
  return (
    <main className="main">
      <Link href="/">← 返回首页</Link>
      <TaskWorkspace
        initialMessage={initialMessage}
        placeholder={config?.placeholder}
        scenario={config?.serviceType}
      />
    </main>
  );
}
