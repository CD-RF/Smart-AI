/**
 * 生成材料评测夹具：用画布渲染 12 张不同版式的凭证/证件样张 + 标注。
 *
 * 为什么不用网图：
 * - 真实证件涉及他人隐私，网上抓取无法确认是否脱敏；
 * - 版式集中、标注缺失，无法计算字段准确率。
 * 合成样张可复现、字段已知，能真实衡量「视觉抽取对不对」。
 *
 * 用法：node scripts/make-material-fixtures.mjs
 * 产物：tests/fixtures/materials/{id}.png 与 ground-truth.json
 */
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), "tests", "fixtures", "materials");
mkdirSync(OUT, { recursive: true });

const FONT = "C:/Windows/Fonts/msyh.ttc";
try {
  GlobalFonts.registerFromPath(FONT, "YaHei");
} catch {
  // 非 Windows 环境退回默认字体，仍能出图。
}

const CASES = [
  {
    id: "med-01", title: "城乡居民基本医疗保险缴费凭证", docType: "缴费凭证",
    name: "张建国", idNo: "411602199001011234", year: "2026", amount: "380元",
    issuer: "周口市川汇区税务局", date: "2026-09-15", seal: true, rotate: 0, noise: 0.3, scale: 1,
  },
  {
    id: "med-02", title: "2025 年度城乡居民医保缴费凭证", docType: "缴费凭证",
    name: "李秀兰", idNo: "410105197203181126", year: "2025", amount: "350元",
    issuer: "郑州市金水区医疗保障局", date: "2024-12-20", seal: true, rotate: -1.2, noise: 0.5, scale: 0.96,
  },
  {
    id: "med-03", title: "社会保险费缴费凭证（城乡居民基本医疗保险）", docType: "缴费凭证",
    name: "王德海", idNo: "510107196807092517", year: "2026", amount: "400元",
    issuer: "成都市武侯区税务局", date: "2026-10-08", seal: false, rotate: 0.8, noise: 0.4, scale: 1.02,
  },
  {
    id: "med-04", title: "城乡居民医保参保登记表", docType: "参保登记表",
    name: "陈桂芳", idNo: "370202195511230028", year: "2026", amount: "380元",
    issuer: "青岛市市南区医保经办中心", date: "2026-11-02", seal: true, rotate: 0, noise: 0.2, scale: 1,
  },
  {
    id: "stu-01", title: "国家开发银行生源地信用助学贷款合同", docType: "其他",
    name: "刘思远", idNo: "411521200309124416", year: "2026", amount: "12000元",
    issuer: "国家开发银行河南省分行", date: "2026-08-22", seal: true, rotate: 0, noise: 0.35, scale: 1,
  },
  {
    id: "stu-02", title: "高校学生资助申请受理回执", docType: "其他",
    name: "赵敏", idNo: "440305200411087742", year: "2026", amount: "3300元",
    issuer: "深圳职业技术大学学生资助中心", date: "2026-09-10", seal: true, rotate: -0.9, noise: 0.4, scale: 0.98,
  },
  {
    id: "stu-03", title: "家庭经济困难学生认定申请表", docType: "家庭经济困难认定表",
    name: "孙浩然", idNo: "130102200502116315", year: "2026", amount: "2000元",
    issuer: "石家庄市第一中学", date: "2026-07-05", seal: false, rotate: 0.6, noise: 0.45, scale: 1,
  },
  {
    id: "eld-01", title: "中华人民共和国残疾人证", docType: "残疾人证",
    name: "周阿妹", idNo: "350102195802154428", year: "2026", amount: "180元",
    issuer: "福州市残疾人联合会", date: "2020-05-18", seal: true, rotate: 0, noise: 0.25, scale: 1,
  },
  {
    id: "eld-02", title: "高龄老年人津贴发放确认单", docType: "其他",
    name: "吴守义", idNo: "320102194303077213", year: "2026", amount: "300元",
    issuer: "南京市玄武区民政局", date: "2026-03-12", seal: true, rotate: 1.1, noise: 0.5, scale: 0.97,
  },
  {
    id: "eld-03", title: "困难残疾人生活补贴审批表", docType: "其他",
    name: "郑小梅", idNo: "420106198711204523", year: "2025", amount: "220元",
    issuer: "武汉市武昌区民政局", date: "2025-06-30", seal: false, rotate: -0.7, noise: 0.4, scale: 1,
  },
  {
    id: "med-05", title: "居民医保缴费记录（电子回单）", docType: "缴费凭证",
    name: "何文斌", idNo: "610113199205064419", year: "2027", amount: "420元",
    issuer: "西安市雁塔区税务局", date: "2026-11-20", seal: false, rotate: 0, noise: 0.6, scale: 0.95,
  },
  {
    id: "stu-04", title: "普通高等学校录取通知书", docType: "录取通知书",
    name: "林小雨", idNo: "330106200607183327", year: "2026", amount: "5800元",
    issuer: "浙江理工大学招生办公室", date: "2026-07-28", seal: true, rotate: 0.5, noise: 0.3, scale: 1,
  },
];

function drawSeal(ctx, x, y, radius, text) {
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = "#c0392b";
  ctx.fillStyle = "#c0392b";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius - 8, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = `${Math.round(radius / 3.2)}px YaHei`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const chars = text.slice(0, 10).split("");
  chars.forEach((char, index) => {
    const angle = -Math.PI / 2 + (index - (chars.length - 1) / 2) * 0.28;
    ctx.fillText(char, x + Math.cos(angle) * (radius - 20), y + Math.sin(angle) * (radius - 20));
  });
  ctx.restore();
}

function drawNoise(ctx, width, height, density) {
  ctx.save();
  const count = Math.round((width * height) / 900 * density);
  for (let index = 0; index < count; index += 1) {
    ctx.globalAlpha = 0.05 + Math.random() * 0.08;
    ctx.fillStyle = Math.random() > 0.5 ? "#666" : "#999";
    ctx.fillRect(Math.random() * width, Math.random() * height, 1.4, 1.4);
  }
  ctx.restore();
}

function render(item) {
  const width = 900;
  const height = 600;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#fbfaf6";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((item.rotate * Math.PI) / 180);
  ctx.scale(item.scale, item.scale);
  ctx.translate(-width / 2, -height / 2);

  ctx.strokeStyle = "#8a8378";
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 30, width - 80, height - 60);

  ctx.fillStyle = "#1f1f1f";
  ctx.textAlign = "center";
  ctx.font = "30px YaHei";
  ctx.fillText(item.title.slice(0, 22), width / 2, 100);

  ctx.font = "15px YaHei";
  ctx.textAlign = "left";
  ctx.fillStyle = "#555";
  ctx.fillText(`编号：${item.id.toUpperCase().replace("-", "")}${item.year}0001`, 70, 135);
  ctx.textAlign = "right";
  ctx.fillText(`开具日期：${item.date}`, width - 70, 135);

  const rows = [
    ["姓名", item.name],
    ["身份证号", `${item.idNo.slice(0, 6)}********${item.idNo.slice(-4)}`],
    ["所属年度", `${item.year} 年度`],
    ["金额", item.amount],
    ["经办单位", item.issuer],
  ];
  ctx.textAlign = "left";
  rows.forEach(([label, value], index) => {
    const y = 190 + index * 52;
    ctx.fillStyle = "#333";
    ctx.font = "18px YaHei";
    ctx.fillText(`${label}：`, 80, y);
    ctx.fillStyle = "#111";
    ctx.font = "20px YaHei";
    ctx.fillText(value, 210, y);
    ctx.strokeStyle = "#ddd";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(80, y + 14);
    ctx.lineTo(width - 80, y + 14);
    ctx.stroke();
  });

  ctx.fillStyle = "#555";
  ctx.font = "15px YaHei";
  ctx.fillText("备注：本凭证仅用于办理医保相关业务，具体待遇以经办机构核定为准。", 80, 500);

  if (item.seal) drawSeal(ctx, width - 210, 480, 58, item.issuer);
  ctx.restore();

  drawNoise(ctx, width, height, item.noise);
  return canvas.toBuffer("image/png");
}

const groundTruth = [];
for (const item of CASES) {
  const buffer = render(item);
  writeFileSync(path.join(OUT, `${item.id}.png`), buffer);
  groundTruth.push({
    id: item.id,
    file: `${item.id}.png`,
    documentType: item.docType,
    year: item.year,
    amount: item.amount,
    issuer: item.issuer,
    hasSeal: item.seal,
    idTail: item.idNo.slice(-4),
  });
  console.log(`生成 ${item.id}.png (${(buffer.length / 1024).toFixed(0)} KB)`);
}

writeFileSync(path.join(OUT, "ground-truth.json"), JSON.stringify(groundTruth, null, 2));
console.log(`完成：${groundTruth.length} 张样张 + ground-truth.json`);
