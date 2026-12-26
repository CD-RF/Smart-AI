import { aidSchools } from "../lib/student-aid/catalog";

async function main() {
  const links = new Set(aidSchools.flatMap((school) => [
    school.contact, school.noticeBoard,
    ...school.notices.filter((notice) => notice.status === "verified").map((notice) => notice.url),
  ]));
  for (const url of links) {
    try {
      let response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(8000) });
      if (response.status === 405 || response.status === 501) {
        response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
        await response.body?.cancel();
      }
      console.log(`${response.ok ? "OK" : "REVIEW"} ${response.status} ${url}`);
      if (!response.ok) process.exitCode = 1;
    } catch {
      console.log(`REVIEW 网络失败 ${url}`);
      process.exitCode = 1;
    }
  }
}

void main();
