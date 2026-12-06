/**
 * 政策库里的条目有一部分是站点抓取来的，原文常带着门户网站的标题尾巴
 * （"…_云南省人民政府门户网站"）和"来源：xx 2026-01-01 【字体：大 中 小】"这类噪声。
 * 直接展示会显得页面没做完，所以统一在展示层清理，不动库里的原文。
 */

export function cleanPolicyTitle(title: string, max = 80): string {
  const head = title.split(/\s*[_|｜]\s*/)[0]?.trim();
  const text = (head || title).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

const NOISE_RULES: RegExp[] = [
  // 来源:云南网 2023-05-18 11:10:30
  /来源[:：][^【]{0,40}?\d{4}-\d{1,2}-\d{1,2}[^【]{0,20}/g,
  /【字体[:：][^】]*】/g,
  /打印本页|关闭窗口|分享到[:：]?|扫一扫在手机打开当前页/g,
  /[(（]责任编辑[:：][^)）]*[)）]/g,
];

export function cleanPolicyQuote(quote: string, max = 200, title?: string): string {
  let text = quote;

  // 政务站点的“索引号 / 主题分类 / 发布机构 / 发布日期 / 文号 / 关键字”前言块，读起来像乱码，整段去掉。
  const metaStart = text.search(/^(依申请公开\s*)?索引号[:：]/);
  const keyword = text.indexOf("关键字");
  if (metaStart === 0 && keyword > 0 && keyword < 200) {
    const matched = text.slice(keyword).match(/^关键字[:：]\s*\S*/);
    if (matched) text = text.slice(keyword + matched[0].length);
  }
  text = text.replace(/^依申请公开\s*/, "");

  // 摘要开头再抄一遍标题是抓取通病，去掉重复部分。
  const head = title ? cleanPolicyTitle(title) : "";
  if (head && text.trim().startsWith(head)) {
    text = text.trim().slice(head.length).replace(/^[\s”"’」』:：,，。]+/, "");
  }

  for (const rule of NOISE_RULES) text = text.replace(rule, " ");
  text = text.replace(/[ \t\u3000]+/g, " ").replace(/\s*([，。；：、])\s*/g, "$1").trim();
  if (!text) return "";

  if (text.length <= max) {
    // 抓来的原文常常在句中截断，补一个省略号，避免看起来像突然断了。
    return /[。！？…]$/.test(text) ? text : `${text}…`;
  }
  const cut = text.slice(0, max);
  const stop = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("；"), cut.lastIndexOf("，"));
  return `${(stop > max * 0.6 ? cut.slice(0, stop + 1) : cut).trim()}…`;
}
