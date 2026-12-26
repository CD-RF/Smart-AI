/** Schools with a known official domain. Other institutions need an exact directory match in the page title. */
export const campusDomains = new Map([
  ['广州大学', 'gzhu.edu.cn'], ['广州商学院', 'gcc.edu.cn'], ['中国石油大学（北京）', 'cup.edu.cn'],
  ['清华大学', 'tsinghua.edu.cn'], ['北京大学', 'pku.edu.cn'], ['浙江大学', 'zju.edu.cn'],
]);

export function matchesSchoolHost(url, school, titleMatches = false) {
  try {
    const {protocol, username, password, port, hostname} = new URL(url);
    if (!/^https?:$/.test(protocol) || username || password || port) return false;
    const domain = campusDomains.get(school);
    return domain ? hostname === domain || hostname.endsWith(`.${domain}`) : titleMatches && hostname.endsWith('.edu.cn');
  } catch { return false; }
}
