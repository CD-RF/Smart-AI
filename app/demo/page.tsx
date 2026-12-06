import Link from "next/link";

const scenes = [
  {
    key: "medical",
    title: "居民医保缴费咨询",
    note: "父母年纪大、行动不便，子女代为打听",
  },
  {
    key: "student",
    title: "高校学生资助申请",
    note: "刚拿到录取通知，想确认能申请哪些资助",
  },
  {
    key: "elderly",
    title: "老年服务材料办理",
    note: "老人不便出门，家属先帮忙准备材料",
  },
];

export default function DemoPage() {
  return (
    <main className="main">
      <Link href="/">← 返回首页</Link>
      <section className="compose" style={{ marginTop: 28 }}>
        <span className="eyebrow">常见情况</span>
        <h1 style={{ fontSize: 30 }}>先看看别人常问的三种情况</h1>
        <p className="intro-copy">
          这三种是窗口和热线里最常被问到的事。点进去会帮您写好第一句话，把人物、地区和自己的情况改一改，就能接着往下问。
        </p>
        <div className="service-grid" style={{ marginTop: 20 }}>
          {scenes.map((scene) => (
            <Link className="service" href={`/task/new?scenario=${scene.key}&sample=1`} key={scene.key}>
              <h3>{scene.title}</h3>
              <p>{scene.note}</p>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
