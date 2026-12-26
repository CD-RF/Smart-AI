export type AidNotice = {
  academicYear: string;
  kind: "application" | "result";
  title: string;
  url: string;
  publishedAt?: string;
  reviewedAt?: string;
  status?: "verified" | "withdrawn";
  checklist?: { material: string; section: string; nextStep: string };
};

export type AidSchool = {
  name: string;
  aliases: readonly string[];
  notices: readonly AidNotice[];
  noticeBoard: string;
  contact: string;
};

// 只记录官网标题、学年和链接；不复制公示中的学生名单或附件。
export const aidSchools: readonly AidSchool[] = [
  {
    name: "广州商学院",
    aliases: [],
    noticeBoard: "https://xsc.gcc.edu.cn/tzgg/index.htm",
    contact: "https://xsc.gcc.edu.cn/bmgk/lxfs/index.htm",
    notices: [
      {
        academicYear: "2026-2027",
        kind: "result",
        title: "2025-2026学年国家励志奖学金、2026-2027学年国家助学金推荐名单公示",
        url: "https://xsc.gcc.edu.cn/tzgg/988baf72b49d40c6ac99721cfd6fd0ea.htm",
        publishedAt: "2026-11-11",
        reviewedAt: "2026-12-15",
        status: "verified",
      },
      {
        academicYear: "2025-2026",
        kind: "result",
        title: "广州商学院2025-2026学年国家助学金拟资助名单公示",
        url: "https://xsc.gcc.edu.cn/tzgg/d7389c653e9d4d71a70cb261abba31b9.htm",
        publishedAt: "2025-11-13",
        reviewedAt: "2026-12-15",
        status: "verified",
      },
    ],
  },
  {
    name: "中国石油大学（北京）",
    aliases: ["中国石油大学(北京)"],
    noticeBoard: "https://www.cup.edu.cn/zizhu/",
    contact: "https://www.cup.edu.cn/zizhu/",
    notices: [{
      academicYear: "2026-2027",
      kind: "application",
      title: "关于开展2026—2027学年本科生国家助学金评选工作的通知",
      url: "https://www.cup.edu.cn/zizhu/bksjzbm/c0f00a03387d47f4968115e413b300b0.htm",
      publishedAt: "2026-09-18",
      reviewedAt: "2026-12-15",
      status: "verified",
      checklist: {
        material: "国家助学金申请表",
        section: "二、评审程序第 1 项",
        nextStep: "向所在学院确认本人的提交安排。按通知准备申请表，请学院核对是否需要补充材料。",
      },
    }],
  },
];
